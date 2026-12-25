import { describe, expect, test } from 'vitest'
import { COLS, type World } from '../../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld, ring } from '../../src/core/fixture.ts'
import { MAX_TEETH } from '../../src/core/pitch.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { Lane, WHOLE, feel, fitComb } from '../../src/audio/score.ts'
import { type EngineMessage, Scribe, mirror } from '../../src/audio/messages.ts'

const world = { ...fixtureWorld(), vessels: [], links: [] } as World
const never = (): boolean => true

function lanesOf(draw: (field: Float32Array, v: Float32Array) => void): Map<number, Lane> {
  const vessel = bareVessel(1, '試', 0, 0, 0)
  const fitting = fitComb(vessel, world)
  draw(vessel.field, fitting.teeth.v)
  const patch = feel(vessel.field, fitting, WHOLE, never)
  const lanes = new Map<number, Lane>()
  patch?.lanes.forEach((id, i) => {
    const lane = new Lane()
    lane.write(patch.col0, patch.cols, patch.data, i * patch.cols)
    lane.settle()
    lanes.set(id, lane)
  })
  return lanes
}
const fronts = (lane: Lane): [number, number][] =>
  [...lane.fronts].flatMap((f, c) => (f > 0 ? [[c, Math.round(f * 100) / 100] as [number, number]] : []))

describe('the comb', () => {
  test('a thin line sounds one tooth, not its neighbours', () => {
    const lanes = lanesOf((f, v) => dab(f, 0, 0.25, v[12]!, 0.9, 0.05))
    expect([...lanes.keys()]).toEqual([12])
    expect(lanes.get(12)!.peak).toBeGreaterThan(0.8)
  })

  test('a mark between two teeth is not lost', () => {
    const lanes = lanesOf((f, v) => dab(f, 0, 0.25, (v[12]! * 0.55 + v[13]! * 0.45), 0.9, 0.05))
    expect(Math.max(...[...lanes.values()].map((l) => l.peak))).toBeGreaterThan(0.8)
  })

  test('a broad smear sounds as a cluster', () => {
    const lanes = lanesOf((f, v) => ring(f, 1, v[12]!, 0.9, 9))
    expect(lanes.size).toBeGreaterThan(4)
  })

  test('clays keep to their own lanes', () => {
    const lanes = lanesOf((f, v) => {
      dab(f, 0, 0, v[5]!, 0.9, 0.05)
      dab(f, 3, 0, v[5]!, 0.9, 0.05)
    })
    expect([...lanes.keys()]).toEqual([5, 3 * MAX_TEETH + 5])
  })
})

describe('a track', () => {
  test('finds each attack at the column where the ridge is reached', () => {
    const lanes = lanesOf((f, v) => [0, 0.25, 0.4].forEach((u) => dab(f, 0, u, v[12]!, 0.9, 0.05)))
    expect(fronts(lanes.get(12)!).map(([c]) => c)).toEqual([0, 256, Math.round(0.4 * COLS)])
  })

  test('two marks that run into each other are still two attacks', () => {
    const lanes = lanesOf((f, v) => [0.2, 0.22].forEach((u) => dab(f, 0, u, v[12]!, 0.9, 0.06)))
    expect(fronts(lanes.get(12)!)).toHaveLength(2)
  })

  test('a drone has no attacks and a long tail means a long mark', () => {
    expect(fronts(lanesOf((f, v) => ring(f, 0, v[12]!, 0.7)).get(12)!).reduce((a, [, f]) => a + f, 0)).toBeLessThan(0.05)
    const [short, long] = [0.01, 0.1].map((w) => lanesOf((f, v) => dab(f, 0, 0.5, v[12]!, 0.9, w)).get(12)!.tails[512]!)
    expect(long! / short!).toBeGreaterThan(5)
  })

  test('its area function gives the average over any stretch, across any number of turns', () => {
    const lane = lanesOf((f, v) => dab(f, 0, 0.3, v[12]!, 0.9, 0.2)).get(12)!
    expect((lane.area(5 * COLS) - lane.area(0)) / (5 * COLS)).toBeCloseTo(lane.mean, 9)
    let sum = 0
    for (let i = 0; i < 1000; i++) sum += lane.at(-700 + (i + 0.5) * 0.9)
    expect((lane.area(200) - lane.area(-700)) / 900).toBeCloseTo(sum / 1000, 4)
  })
})

describe('the scribe', () => {
  const collect = (): { messages: EngineMessage[]; shop: ReturnType<typeof createWorkshop>; scribe: Scribe } => {
    const messages: EngineMessage[] = []
    const shop = createWorkshop(emptyWorld(3))
    const scribe = new Scribe((m) => messages.push(m))
    scribe.begin(shop.world)
    shop.subscribe((c) => scribe.note(c, shop))
    messages.length = 0
    return { messages, shop, scribe }
  }

  test('sends a stroke as a small patch, however many moves it was made of', () => {
    const { messages, shop, scribe } = collect()
    const v = shop.raise(0, 0, 0)!
    scribe.flush()
    messages.length = 0
    for (let i = 0; i < 30; i++) shop.lay(v.id, 0, { u: 0.5 + i / 1000, v: 0.5 }, { u: 0.5 + (i + 1) / 1000, v: 0.5 })
    scribe.flush()
    expect(messages.map((m) => m.kind)).toEqual(['lanes'])
    expect(messages[0]!.kind === 'lanes' && messages[0]!.patch.data.length).toBeLessThan(1500)
  })

  test('ends up with the same lanes as copying the finished world', () => {
    const lanesFrom = (messages: EngineMessage[]): Map<number, Float32Array> => {
      const lanes = new Map<number, Float32Array>()
      for (const m of messages) {
        if (m.kind === 'comb') lanes.clear()
        const patch = m.kind === 'comb' ? m.whole : m.kind === 'lanes' ? m.patch : null
        patch?.lanes.forEach((id, i) => {
          const lane = lanes.get(id) ?? new Float32Array(COLS)
          for (let c = 0; c < patch.cols; c++) lane[(patch.col0 + c) % COLS] = patch.data[i * patch.cols + c]!
          lanes.set(id, lane)
        })
      }
      for (const [id, lane] of lanes) if (lane.every((x) => x === 0)) lanes.delete(id)
      return lanes
    }
    const { messages, shop, scribe } = collect()
    const v = shop.raise(0, 0, 0)!
    scribe.flush()
    for (let i = 0; i < 40; i++) {
      shop.lay(v.id, (i % 3) as 0, { u: (i * 0.37) % 1, v: 0.2 + (i % 7) * 0.09 }, { u: (i * 0.37 + 0.05) % 1, v: 0.25 + (i % 5) * 0.11 })
      if (i % 6 === 0) shop.push(v.id, { u: 0.9, v: 0.5 }, 0.06, 0.1, 0.2)
      if (i % 9 === 0) shop.scrape(v.id, { u: 0.3, v: 0.4 }, 0.1, 1)
      if (i % 4 === 0) scribe.flush()
      if (i === 25) shop.setHeight(v.id, 2.4)
    }
    scribe.flush()
    const live = lanesFrom(messages)
    const fresh = lanesFrom(mirror(shop.world))
    expect([...live.keys()].sort((a, b) => a - b)).toEqual([...fresh.keys()].sort((a, b) => a - b))
    for (const [id, lane] of fresh) lane.forEach((x, c) => expect(Math.abs(x - live.get(id)![c]!)).toBeLessThan(1e-6))
  })
})
