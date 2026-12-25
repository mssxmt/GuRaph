import { describe, expect, test } from 'vitest'
import { type Change, MAX_VESSELS, type World } from '../../src/core/contract.ts'
import { fixtureWorld } from '../../src/core/fixture.ts'
import { UNITS_PER_BEAT, angleOf, columnAt, lurch, steady, wheelRadius } from '../../src/core/geometry.ts'
import { NAME_COUNT } from '../../src/core/names.ts'
import { packWorld, unpackWorld } from '../../src/core/pack.ts'
import { nearestTooth, scaleSpec, teethOf } from '../../src/core/pitch.ts'
import { snapU, snapV } from '../../src/core/snap.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'

const picture = (world: World): string =>
  JSON.stringify(world, (key, value: unknown) =>
    value instanceof Float32Array ? (key === 'field' ? hash(value) : Array.from(value)) : value)
function hash(f: Float32Array): number {
  const bits = new Uint32Array(f.buffer, f.byteOffset, f.length)
  let h = 2166136261
  for (const b of bits) h = Math.imul(h ^ b, 16777619) >>> 0
  return h
}

describe('a copy', () => {
  test('is the same vessel under a name and in a place of its own, tied to nobody', () => {
    const shop = createWorkshop(fixtureWorld())
    const source = shop.vessel(1)!
    const before = picture(shop.world)
    const twin = shop.copy(1, 2, 5)!
    expect({ ...twin, id: 0, name: '', x: 0, z: 0 }).toEqual({ ...source, id: 0, name: '', x: 0, z: 0 })
    expect([twin.x, twin.z]).toEqual([2, 5])
    expect(new Set(shop.world.vessels.map((v) => v.name)).size).toBe(shop.world.vessels.length)
    expect(shop.world.links.some((l) => l.from === twin.id || l.to === twin.id)).toBe(false)

    const wall = hash(source.field)
    shop.lay(twin.id, 5, { u: 0.1, v: 0.5 }, { u: 0.3, v: 0.6 })
    shop.shape(twin.id, 0.5, 0.2, 0.1)
    expect(hash(source.field)).toBe(wall)
    while (shop.undo());
    expect(picture(shop.world)).toBe(before)
  })

  test('needs room on the floor', () => {
    const shop = createWorkshop(emptyWorld(1))
    for (let i = 0; i < MAX_VESSELS; i++) shop.raise(i, 0, 0)
    expect(shop.copy(1, 0, 3)).toBeNull()
    expect(shop.copy(99, 0, 3)).toBeNull()
  })
})

describe('undo', () => {
  test('walks back through every kind of change to the exact start, and forward to the exact end', () => {
    const shop = createWorkshop(fixtureWorld())
    const acts: (() => void)[] = [
      () => shop.lay(1, 0, { u: 0.1, v: 0.5 }, { u: 0.3, v: 0.6 }),
      () => shop.push(1, { u: 0.2, v: 0.5 }, 0.05, 0.05, 0.1),
      () => shop.smooth(1, { u: 0.2, v: 0.5 }, 0.1, 0.5),
      () => shop.shape(2, 0.5, 0.2, 0.1),
      () => void shop.raise(4, 0, 1),
      () => shop.fold(2, 3),
      () => void shop.shatter(3, 0.8),
      () => void shop.trail(1, 3),
      () => shop.move(1, 1, 1),
      () => shop.merge(1, 3),
      () => void shop.tear(1, { u: 0.4, v: 0.5 }, 0.1, 5, 5),
      () => void shop.copy(2, -3, 4),
      () => shop.sink(2),
      () => shop.setTempo(133),
      () => shop.tune('miyako', 5),
    ]
    const states = [picture(shop.world)]
    for (const act of acts) {
      act()
      states.push(picture(shop.world))
    }
    for (let i = acts.length - 1; i >= 0; i--) {
      expect(shop.undo()).toBe(true)
      expect(picture(shop.world), `undo ${i}`).toBe(states[i])
    }
    expect(shop.undo()).toBe(false)
    for (let i = 1; i <= acts.length; i++) {
      expect(shop.redo()).toBe(true)
      expect(picture(shop.world), `redo ${i}`).toBe(states[i])
    }
    expect(shop.redo()).toBe(false)
  })

  test('everything between begin and commit comes back in one step', () => {
    const shop = createWorkshop(emptyWorld(1))
    const v = shop.raise(0, 0, 0)!
    const before = picture(shop.world)
    shop.begin()
    for (let i = 0; i < 20; i++) shop.lay(v.id, 0, { u: i / 20, v: 0.5 }, { u: i / 20, v: 0.5 })
    shop.setTempo(70)
    shop.commit()
    shop.undo()
    expect(picture(shop.world)).toBe(before)
  })

  test('a gesture that changes nothing leaves no step behind', () => {
    const shop = createWorkshop(emptyWorld(1))
    shop.raise(0, 0, 0)
    shop.begin()
    shop.commit()
    shop.undo()
    expect(shop.world.vessels).toHaveLength(0)
  })

  test('tells listeners what to redraw', () => {
    const shop = createWorkshop(emptyWorld(1))
    const v = shop.raise(0, 0, 0)!
    shop.lay(v.id, 0, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 })
    const seen: Change['kind'][] = []
    shop.subscribe((c) => seen.push(c.kind))
    shop.undo()
    shop.undo()
    expect(seen).toEqual(['field', 'vessel-removed'])
  })
})

describe('links', () => {
  test('there is one edge of a kind between two vessels; drawing it again redraws it', () => {
    const shop = createWorkshop(emptyWorld(1))
    const a = shop.raise(0, 0, 0)!
    const b = shop.raise(5, 0, 0)!
    const first = shop.pour(a.id, b.id)!
    const again = shop.pour(a.id, b.id, 0.9)!
    expect(again.id).toBe(first.id)
    expect(shop.world.links).toHaveLength(1)
    expect(shop.world.links[0]!.amount).toBe(0.9)
    shop.pour(b.id, a.id)
    expect(shop.world.links).toHaveLength(2)
  })

  test('the length of a trail is its duration, also after a vessel has moved', () => {
    const shop = createWorkshop(emptyWorld(1))
    const a = shop.raise(0, 0, 0)!
    const b = shop.raise(6, 0, 0)!
    const link = shop.trail(a.id, b.id, [0, 0, 3, 0, 6, 0])!
    const gap = (x: number): number => Math.round((x - wheelRadius(4) * 2) / UNITS_PER_BEAT)
    expect(link.beats).toBe(gap(6))
    shop.move(b.id, 10, 0)
    expect(shop.link(link.id)!.beats).toBe(gap(10))
    expect(a.burn).toBeGreaterThan(0)
  })

  test('a fire that would burn for ever is given about sixteen beats once it has somewhere to go', () => {
    const shop = createWorkshop(emptyWorld(1))
    const next = shop.raise(6, 0, 0)!
    for (const [beats, turns] of [[4, 4], [8, 2], [16, 1], [3, 5], [32, 1]] as const) {
      const from = shop.raise(0, 0, 0)!
      shop.setBeats(from.id, beats)
      shop.trail(from.id, next.id)
      expect(shop.vessel(from.id)!.burn, `${beats} beats`).toBe(turns)
      shop.sink(from.id)
    }
    const own = shop.raise(0, 0, 0)!
    shop.setBurn(own.id, 7)
    shop.trail(own.id, next.id)
    expect(own.burn).toBe(7)
  })

  test('only fire may return to where it came from', () => {
    const shop = createWorkshop(emptyWorld(1))
    const a = shop.raise(0, 0, 0)!
    expect(shop.pour(a.id, a.id)).toBeNull()
    expect(shop.blow(a.id, a.id, 'rim')).toBeNull()
    expect(shop.trail(a.id, a.id)!.beats).toBeGreaterThan(0)
  })

  test('sinking a vessel takes its edges along, merging hands them over', () => {
    const shop = createWorkshop(emptyWorld(1))
    const [a, b, c] = [0, 4, 8].map((x) => shop.raise(x, 0, 0)!)
    shop.pour(a!.id, b!.id)
    shop.blow(b!.id, c!.id, 'rim', 0.3)
    shop.merge(a!.id, b!.id)
    expect(shop.world.links.map((l) => [l.kind, l.from, l.to, l.zone])).toEqual([['wind', a!.id, c!.id, 'rim']])
    shop.sink(c!.id)
    expect(shop.world.links).toHaveLength(0)
  })
})

describe('the world refuses nonsense', () => {
  test('values stay in range whatever is asked for', () => {
    const shop = createWorkshop(emptyWorld(1))
    const v = shop.raise(0, 0, 0)!
    shop.setTempo(1e9)
    shop.setTempo(NaN)
    shop.setBeats(v.id, 7.4)
    shop.setHeight(v.id, -3)
    shop.heat(v.id, 9)
    shop.lay(v.id, 0, { u: NaN, v: 7 }, { u: Infinity, v: -7 })
    expect(shop.world.bpm).toBe(300)
    expect(v.beats).toBe(7)
    expect(v.height).toBe(0.6)
    expect(v.heat).toBe(1)
    expect(v.field.every((x) => x >= 0 && x <= 1)).toBe(true)
  })

  test('nothing leaves the round floor, whoever puts it there', async () => {
    const shop = createWorkshop(emptyWorld(1))
    const near = shop.raise(1, 1, 0)!
    const far = shop.raise(900, -900, 0)!
    const from = (v: { x: number; z: number }): number => Math.hypot(v.x, v.z)
    expect(from(far)).toBeLessThan(12)
    expect(far.x).toBeCloseTo(-far.z)
    shop.move(near.id, 0, 5000)
    expect([near.x, from(near) < 12]).toEqual([0, true])
    shop.move(near.id, NaN, 3)
    expect(near.x).toBe(0)
    shop.trail(near.id, far.id, [0, 4, 700, 700, 8, -8])
    const file = JSON.parse(await packWorld(shop.world)) as { world: World }
    Object.assign(file.world.vessels[0]!, { x: -1e6, z: 'x' })
    file.world.links[0]!.path = [1e7, 0, 0, 1e7]
    const back = await unpackWorld(JSON.stringify(file))
    for (const w of [shop.world, back]) {
      for (const v of w.vessels) expect(from(v)).toBeLessThan(12)
      for (const { path } of w.links) for (let i = 0; i < path.length; i += 2) expect(Math.hypot(path[i]!, path[i + 1]!)).toBeLessThan(14)
    }
  })

  test('holds twelve vessels, each with a title of its own', () => {
    const shop = createWorkshop(emptyWorld(1))
    for (let i = 0; i < 12; i++) expect(shop.raise(i, 0, 0)).not.toBeNull()
    expect(shop.raise(0, 0, 0)).toBeNull()
    expect(new Set(shop.world.vessels.map((v) => v.name)).size).toBe(12)
    expect(NAME_COUNT).toBeGreaterThanOrEqual(80)
  })
})

describe('saving', () => {
  test('a world survives being packed and unpacked', async () => {
    const world = fixtureWorld()
    const text = await packWorld(world)
    const back = await unpackWorld(text)
    expect(text.length).toBeLessThan(400_000)
    expect(back.links).toEqual(world.links)
    world.vessels.forEach((v, i) => {
      const b = back.vessels[i]!
      expect({ ...b, field: 0, profile: 0 }).toEqual({ ...v, field: 0, profile: 0 })
      let worst = 0
      v.field.forEach((x, k) => void (worst = Math.max(worst, Math.abs(x - b.field[k]!))))
      expect(worst).toBeLessThanOrEqual(0.5 / 255 + 1e-6)
    })
  })

  test('says in plain words why a file cannot be opened', async () => {
    await expect(unpackWorld('{')).rejects.toThrow('読めない')
    await expect(unpackWorld('{"format":"other"}')).rejects.toThrow('GuRaph のファイルではありません')
    await expect(unpackWorld('{"format":"guraph","world":{"version":9}}')).rejects.toThrow('version 9')
    const good = JSON.parse(await packWorld(fixtureWorld())) as { world: { vessels: { layers: Record<string, string> }[] } }
    good.world.vessels[0]!.layers['0'] = 'AAAA'
    await expect(unpackWorld(JSON.stringify(good))).rejects.toThrow('器の面')
  })
})

describe('tuning and geometry', () => {
  test('every tooth of every scale belongs to the scale, whatever the shift', () => {
    for (const shift of [-7, 0, 5, 30])
      for (const id of ['ritsu', 'dorian', 'bohlen'] as const) {
        const spec = scaleSpec(id)
        const teeth = teethOf({ height: 2, shift }, { scale: id, root: 2 })
        expect(teeth.n).toBeGreaterThan(20)
        teeth.hz.forEach((hz) => {
          const cents = 1200 * Math.log2(hz / 32.70319566257483) - 200
          const rest = ((cents % spec.period) + spec.period) % spec.period
          const off = Math.min(...spec.cents.concat(spec.period).map((c) => Math.abs(c - rest)))
          expect(off).toBeLessThan(0.1)
        })
      }
  })

  test('snapping finds the nearest tooth and the nearest beat line', () => {
    const vessel = { height: 2, shift: 0 }
    const teeth = teethOf(vessel, { scale: 'ritsu', root: 2 })
    expect(snapV(vessel, { scale: 'ritsu', root: 2 } as World, teeth.v[9]! + 0.004)).toBe(teeth.v[9])
    expect(nearestTooth(teeth, 2)).toBe(teeth.n - 1)
    expect(snapU(0.26, 4, 4)).toBe(0.25)
    expect(snapU(0.99, 3, 4)).toBe(0)
  })

  test('the comb reads column p at phase p, and columns come back from their angle', () => {
    expect(columnAt(0.75, 0.5, 0, 0.123)).toBeCloseTo(0.123, 10)
    for (const [u, v, twist, phase] of [[0.1, 0.2, 0.5, 3.3], [0.9, 0.95, -1.2, 0.01]] as const)
      expect(columnAt(angleOf(u, v, twist, phase), v, twist, phase)).toBeCloseTo(u, 9)
  })

  test('a lurching wheel never runs backwards and is on time once a turn', () => {
    for (let t = 0; t < 2; t += 0.001) expect(lurch(t + 0.001, 1)).toBeGreaterThan(lurch(t, 1))
    expect(lurch(3, 0.7)).toBeCloseTo(3, 9)
    for (let t = 0; t < 2; t += 0.037) expect(steady(lurch(t, 0.9), 0.9)).toBeCloseTo(t, 6)
  })
})

test('a silhouette given by a few radii passes through all of them and can be undone', () => {
  const shop = createWorkshop(emptyWorld(1))
  const v = shop.raise(0, 0, 0)!
  const before = Array.from(v.profile)
  shop.setProfile(v.id, [0.4, 0.9, 0.3])
  expect(v.profile[0]).toBeCloseTo(0.4)
  expect(v.profile[63]).toBeCloseTo(0.3)
  expect((v.profile[31]! + v.profile[32]!) / 2).toBeCloseTo(0.9, 2)
  shop.setProfile(v.id, [NaN, 1])
  shop.setProfile(v.id, [9, 0])
  expect([v.profile[0], v.profile[63]]).toEqual([expect.closeTo(1.6), expect.closeTo(0.08)])
  shop.undo()
  shop.undo()
  expect(Array.from(v.profile)).toEqual(before)
})
