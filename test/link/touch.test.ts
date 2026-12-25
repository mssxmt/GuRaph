import { describe, expect, test } from 'vitest'
import { CLAYS, ROWS } from '../../src/core/contract.ts'
import { UNITS_PER_BEAT } from '../../src/core/geometry.ts'
import { fixtureWorld } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { TOOLS, check } from '../../src/link/catalog.ts'
import { readWall } from '../../src/link/notation.ts'
import { freeSpot, grooveOf } from '../../src/link/paths.ts'
import { bench } from './bench.ts'

function hash(field: Float32Array): number {
  let h = 1
  for (let i = 0; i < field.length; i += 3) h = Math.imul(h ^ Math.round(field[i]! * 1e6), 16777619) >>> 0
  return h
}

describe('one instruction', () => {
  test('is one step of undo, whatever it took to carry out', async () => {
    const { call, world, workshop } = bench(fixtureWorld())
    const look = (): string => JSON.stringify({
      ...world, vessels: world.vessels.map((v) => ({ ...v, profile: Array.from(v.profile), field: hash(v.field) })),
    })
    const asks: [string, object][] = [
      ['lay', { vessel: '薄氷', clay: 'glass', lines: { E5: '9...5...', A4: '..7...3.' } }],
      ['lay', { vessel: 1, clay: 'jade', notes: [{ at: 1, pitch: 'D3', beats: 3, to: 'A3' }] }],
      ['rope', { vessel: 2, clay: 'obsidian', pitch: 'E2', pulses: 5, steps: 16 }],
      ['chatter', { vessel: 3, clay: 'volt', pitch: 'E4', at: 1, count: 12, beats: 1, climb: 12 }],
      ['draw', { vessel: 1, clay: 'smoke', rows: ['..9..', '.9.9.', '9...9'], low: 'E4', high: 'E6' }],
      ['shape', { vessel: 1, twist: 0.4, heat: 0.7, profile: [0.4, 0.9, 0.4], beats: 5, speed: 2 }],
      ['grow', { vessel: 3, mood: 0.4, seed: 12 }],
      ['knead', { vessel: 1, how: 'push', at: 2, pitch: 'D3', by_beats: 0.5, by_semitones: 5 }],
      ['knead', { vessel: 2, how: 'shatter', amount: 0.8 }],
      ['knead', { vessel: 2, how: 'scrape', at: 1, beats: 1 }],
      ['fire', { vessel: 3, lit: false, burn: 4 }],
      ['connect', { kind: 'fire', from: 2, to: 3, beats: 12, amount: 0.5 }],
      ['world', { bpm: 70, scale: 'miyako', space: 0.9, dusk: 1, title: '夜半' }],
      ['move', { vessel: 3, x: 4, z: 2 }],
      ['tear', { vessel: 1, at: 2, pitch: 'E5' }],
      ['copy', { vessel: 1, name: '写し' }],
      ['merge', { into: 1, other: 2 }],
      ['sink', { vessel: 3 }],
    ]
    for (const [tool, args] of asks) {
      const before = look()
      await call(tool, args)
      expect(look(), tool).not.toBe(before)
      expect(workshop.undo(), tool).toBe(true)
      expect(look(), tool).toBe(before)
      workshop.redo()
    }
  })

  test('sounds while it is carried out, like any other hand, and is silent afterwards', async () => {
    const { call, ghost, touched, world } = bench(fixtureWorld())
    const vessel = world.vessels.find((v) => v.name === '薄氷')!
    const teeth = teethOf(vessel, world)
    await call('knead', { vessel: vessel.id, how: 'scrape' })
    touched.length = 0
    await call('lay', { vessel: vessel.id, clay: 'jade', notes: [{ at: 0, pitch: 'D5', beats: 1 }, { at: 2, pitch: 'A5', beats: 1 }] })
    for (let i = 0; i < 30; i++) ghost.step(1 / 60)
    const heard = touched.filter((t) => t !== null)
    expect(new Set(heard.map((t) => t.clay))).toEqual(new Set([1]))
    expect([...new Set(heard.map((t) => Math.round(teeth.hz[teeth.v.indexOf(t.v)]!)))]).toEqual([587, 880])
    expect(touched.at(-1)).toBeNull()
  })

  test('can fill the whole room with a piece out of nothing, and the player\'s own is not reached by undo', async () => {
    const { call, world } = bench(fixtureWorld())
    const first = await call('grow', { mood: 0.7, seed: 5 })
    expect(first).toContain(`「${world.title}」`)
    expect(world.vessels.length).toBeGreaterThan(4)
    await call('grow', { mood: 0.1 })
    expect(await call('grow', { mood: 0.7, seed: 5 })).toBe(first)
    await expect(call('undo')).rejects.toThrow('戻せる手がありません')
  })

  test('takes a moment, during which its finger can be seen where the clay changes', async () => {
    const { ghost, touch, workshop, runtime } = bench(fixtureWorld())
    runtime.vessels.set(1, { phase: 0.3, rate: 0, burning: true, glow: 1, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0, gust: { heat: 0, twist: 0, girth: 0, speed: 0 } })
    let changes = 0
    workshop.subscribe((c) => void (c.kind === 'field' && changes++))
    let done = false
    void touch.call('lay', { vessel: 1, clay: 'glass', lines: { E5: '9.5.7.3.' } }).then(() => (done = true))
    await Promise.resolve()
    let seen = 0
    let frames = 0
    while (!done && frames < 400) {
      ghost.step(1 / 60)
      const c = ghost.contact(runtime)
      if (c) {
        seen++
        expect(c.vessel).toBe(1)
        expect(c.angle).toBeGreaterThanOrEqual(0)
        expect(c.angle).toBeLessThan(1)
      }
      frames++
      await Promise.resolve()
    }
    expect(changes).toBe(5)
    expect(frames).toBeGreaterThan(18)
    expect(frames).toBeLessThan(150)
    expect(seen).toBeGreaterThan(frames * 0.8)
    for (let i = 0; i < 60; i++) ghost.step(1 / 60)
    expect(ghost.contact(runtime)).toBeNull()
  })

  test('gives way: it is finished at once when the player reaches in, and the next one waits', async () => {
    const { ghost, touch, workshop, world } = bench(fixtureWorld())
    const first = touch.call('lay', { vessel: 1, clay: 'glass', lines: { E5: '99999999' } })
    const second = touch.call('lay', { vessel: 1, clay: 'glass', lines: { E5: '........' } })
    await Promise.resolve()
    ghost.step(0.3)
    ghost.yield()
    await first
    const e5 = (): string | undefined => readWall(world.vessels[0]!, world, 8).find((l) => l.clay === 0 && Math.abs(l.hz - 659) < 5)?.text
    expect(e5()).toMatch(/^[1-9]{8}$/)
    // The player's own stroke is a step of its own.
    workshop.lay(2, 0, { u: 0.1, v: 0.5 }, { u: 0.1, v: 0.5 })
    workshop.undo()
    expect(e5()).toMatch(/^[1-9]{8}$/)
    for (let i = 0; i < 100; i++) ghost.step(0.1)
    expect(e5()).toBeDefined()
    ghost.resume()
    for (let i = 0; i < 100; i++) ghost.step(0.1)
    await second
    expect(e5()).toBeUndefined()
  })
})

describe('while it is being carried out', () => {
  const four = { clay: 'glass', lines: { E5: '9.5.7.3.' } }

  test('another piece may be opened: what is left of it is called off, and the new piece stays as it is', async () => {
    const { ghost, touch, workshop, world } = bench(fixtureWorld())
    const answers = Promise.allSettled([1, 2, 3].map((vessel) => touch.call('lay', { vessel, ...four })))
    for (let i = 0; i < 40; i++) ghost.step(1 / 60)
    expect(ghost.working).toBe(true)

    workshop.load(fixtureWorld())
    const walls = world.vessels.map((v) => hash(v.field))
    for (let i = 0; i < 400; i++) ghost.step(1 / 60)
    for (const answer of await answers) expect(answer).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('別の作品') } })
    expect(world.vessels.map((v) => hash(v.field))).toEqual(walls)
    expect(workshop.undo()).toBe(false)
  })

  test('the page may be out of sight: nobody watches the finger, and it is done at once', async () => {
    let hidden = true
    const { ghost, touch, world } = bench(fixtureWorld(), () => hidden)
    const wall = (): number => hash(world.vessels[0]!.field)
    const before = wall()
    // Not one step: the clocks of a hidden page hardly go.
    await touch.call('lay', { vessel: 1, ...four })
    const after = wall()
    expect(after).not.toBe(before)
    hidden = false
    void touch.call('lay', { vessel: 1, clay: 'glass', lines: { A4: '9.5.7.3.' } })
    await Promise.resolve()
    expect(ghost.working).toBe(true)
    expect(wall()).toBe(after)
  })
})

describe('undo by the machine', () => {
  test('goes back over its own steps but never over the player\'s', async () => {
    const { call, workshop, world } = bench()
    const v = workshop.raise(0, 0, 0)!
    workshop.rename(v.id, '人の')
    await call('raise', { clay: 'jade', name: '手の' })
    await call('world', { bpm: 60 })
    expect(await call('undo', { steps: 5 })).toMatch(/2 手戻しました/)
    expect(world.vessels.map((v) => v.name)).toEqual(['人の'])
    await expect(call('undo')).rejects.toThrow(/人の手/)
  })

  test('does not count an instruction that changed nothing, or it would take back what the player did', async () => {
    const { call, workshop, world } = bench()
    await call('raise', { clay: 'jade', name: '手の' })
    workshop.rename(1, '人の名')
    await call('world', { bpm: world.bpm })
    await expect(call('undo')).rejects.toThrow(/人の手/)
    expect(world.vessels[0]!.name).toBe('人の名')
  })

  test('is not stopped by a camera, which writes all the time and leaves no step, but by the player\'s hand on the same wall', async () => {
    const { call, workshop, world } = bench()
    const { id } = workshop.raise(0, 0, 0)!
    const look = (): void => workshop.expose(id, 0, 2, new Float32Array(CLAYS * ROWS * 2).fill(0.5))
    await call('world', { bpm: 60 })
    look()
    await call('world', { bpm: 40 })
    look()
    expect(await call('undo')).toMatch(/1 手戻しました/)
    expect(world.bpm).toBeCloseTo(60)

    look()
    workshop.lay(id, 0, { u: 0.5, v: 0.5 }, { u: 0.6, v: 0.5 })
    look()
    await expect(call('undo')).rejects.toThrow(/人の手/)
    expect(world.bpm).toBeCloseTo(60)
  })
})

describe('arguments', () => {
  test('that make no sense are refused in words that say what to do instead', async () => {
    const { call } = bench()
    await call('raise', { clay: 'glass', name: '薄氷' })
    await expect(call('lay', { vessel: '遠雷', clay: 'glass', lines: { E4: '9' } })).rejects.toThrow(/#1 薄氷/)
    await expect(call('lay', { vessel: 1, clay: 'wood', lines: { E4: '9' } })).rejects.toThrow(/glass、jade/)
    await expect(call('lay', { vessel: 1, clay: 'glass' })).rejects.toThrow(/lines か notes/)
    await expect(call('raise', { clay: 'glass', beats: 400 })).rejects.toThrow(/0.25〜32/)
    await expect(call('raise', { clay: 'glass', colour: 'red' })).rejects.toThrow(/colour/)
    await expect(call('__proto__')).rejects.toThrow(/ありません/)
    await expect(call('constructor')).rejects.toThrow(/ありません/)
  })
  test('are checked for every kind of field', () => {
    const lay = TOOLS.find((t) => t.name === 'lay')!
    for (const bad of [null, [], 'x', { vessel: {}, clay: 'glass' }, { vessel: 1, clay: 'glass', notes: 'x' }, { vessel: 1, clay: 'glass', notes: [{ at: NaN, pitch: 'E4' }] }, { vessel: 1, clay: 'glass', lines: { E4: 5 } }, { vessel: 1, clay: 'glass', notes: [] }])
      expect(() => check(lay, bad), JSON.stringify(bad)).toThrow()
  })
})

describe('the floor', () => {
  test('new vessels find a place of their own', async () => {
    const { call, world } = bench()
    for (let i = 0; i < 12; i++) await call('raise', { clay: 'glass', beats: [8, 3, 5, 16][i % 4] })
    for (const a of world.vessels)
      for (const b of world.vessels) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1.7)
    expect(Math.max(...world.vessels.map((v) => Math.hypot(v.x, v.z)))).toBeLessThan(9)
    await expect(call('raise', { clay: 'glass' })).rejects.toThrow(/これ以上は置けません/)
    expect(freeSpot(world, 4)).toEqual(freeSpot(world, 4))
  })
  test('a trail winds until it is as long as it was asked to be', async () => {
    const { call, world } = bench()
    await call('raise', { clay: 'glass', x: -2, z: 0 })
    await call('raise', { clay: 'jade', x: 2, z: 0 })
    for (const beats of [4, 8, 16, 32]) {
      const path = grooveOf(world.vessels[0]!, world.vessels[1]!, beats)
      let length = 0
      for (let i = 2; i < path.length; i += 2) length += Math.hypot(path[i]! - path[i - 2]!, path[i + 1]! - path[i - 1]!)
      expect(length / UNITS_PER_BEAT).toBeCloseTo(beats, 0)
      expect(Math.max(...path.map(Math.abs))).toBeLessThan(5)
      await call('connect', { kind: 'fire', from: 1, to: 2, beats })
      expect(world.links[0]!.beats).toBe(beats)
    }
  })
})
