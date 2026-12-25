import { describe, expect, test } from 'vitest'
import { COLS, MAX_VESSELS, ROWS, type Workshop } from '../../src/core/contract.ts'
import { wheelRadius } from '../../src/core/geometry.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import type { Hit } from '../../src/hands/pick.ts'
import { type Relief, isBare, nameOf, press, vesselAt, wallOf } from '../../src/kiln/engrave.ts'

const FLOOR: Hit = { kind: 'ground', x: 1, z: -0.5 }
const relief = (over: Partial<Relief> = {}): Relief => {
  const data = new Float32Array(ROWS * COLS)
  data.fill(0.8, 40 * COLS + 100, 40 * COLS + 300)
  return { planes: [{ clay: 1, data }], body: 1, beats: 8, profile: [0.5, 0.7, 0.6], tuning: { scale: 'dorian', root: 4 }, tempo: 132, ...over }
}
const markAt = (shop: Workshop, id: number, row = 40, col = 200, clay = 1): number => shop.vessel(id)!.field[(clay * ROWS + row) * COLS + col]!

describe('something from outside, dropped into the room', () => {
  test('on the floor it becomes a new vessel that stands there and carries it', () => {
    const shop = createWorkshop(emptyWorld(1))
    const pot = press(shop, vesselAt(shop.world, FLOOR), FLOOR, relief(), '雨音')!
    expect(shop.world.vessels).toHaveLength(1)
    expect([pot.x, pot.z]).toEqual([1, -0.5])
    expect(pot.name).toBe('雨音')
    expect(pot.body).toBe(1)
    expect(pot.beats).toBe(8)
    expect(markAt(shop, pot.id)).toBeCloseTo(0.8)
  })
  test('it goes away again in one step, and comes back in one', () => {
    const shop = createWorkshop(emptyWorld(1))
    press(shop, null, FLOOR, relief())
    shop.undo()
    expect(shop.world.vessels).toHaveLength(0)
    expect(shop.world.scale).toBe('ritsu')
    shop.redo()
    expect(markAt(shop, shop.world.vessels[0]!.id)).toBeCloseTo(0.8)
    expect(shop.world.scale).toBe('dorian')
  })
  test('on a bare vessel it is that vessel that takes on its length', () => {
    const shop = createWorkshop(emptyWorld(1))
    const pot = shop.raise(0, 0, 0)!
    const at: Hit = { kind: 'wheel', id: pot.id, angle: 0, radius: 1 }
    expect(press(shop, vesselAt(shop.world, at), at, relief(), '雨音')).toBe(pot)
    expect(shop.world.vessels).toHaveLength(1)
    expect(pot.beats).toBe(8)
    expect(pot.name).not.toBe('雨音')
    expect(markAt(shop, pot.id)).toBeCloseTo(0.8)
  })
  test('a vessel that carries marks keeps them, its length and its silhouette', () => {
    const shop = createWorkshop(emptyWorld(1))
    const pot = shop.raise(0, 0, 0)!
    shop.lay(pot.id, 0, { u: 0.5, v: 0.3 }, { u: 0.6, v: 0.3 })
    const before = { field: pot.field.slice(), profile: pot.profile.slice(), beats: pot.beats }
    expect(wallOf(shop.world, pot)).toMatchObject({ vessel: { beats: pot.beats, bare: false }, open: false })
    press(shop, pot, { kind: 'comb', id: pot.id, v: 0.5 }, relief())
    expect(pot.beats).toBe(before.beats)
    expect(pot.profile).toEqual(before.profile)
    expect(before.field.every((x, i) => pot.field[i]! >= x)).toBe(true)
    expect(markAt(shop, pot.id)).toBeCloseTo(0.8)
  })
  test('the first one brings its scale and its tempo, those after it live with what there is', () => {
    const shop = createWorkshop(emptyWorld(1))
    expect(wallOf(shop.world, null).open).toBe(true)
    press(shop, null, FLOOR, relief())
    expect(shop.world).toMatchObject({ scale: 'dorian', root: 4, bpm: 132 })
    expect(wallOf(shop.world, null).open).toBe(false)
    press(shop, null, { kind: 'sky' }, relief({ tuning: { scale: 'whole', root: 1 }, tempo: 90 }))
    expect(shop.world).toMatchObject({ scale: 'dorian', root: 4, bpm: 132 })
  })
  test('nothing stands inside something else', () => {
    const shop = createWorkshop(emptyWorld(1))
    for (const at of [FLOOR, { ...FLOOR, x: 1.9 }, { kind: 'sky' }] as Hit[]) press(shop, vesselAt(shop.world, at), at, relief())
    const pots = shop.world.vessels
    expect(pots).toHaveLength(3)
    for (const a of pots) for (const b of pots) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2 * wheelRadius(8))
  })
  test('at the foot of a vessel it means that vessel', () => {
    const shop = createWorkshop(emptyWorld(1))
    const pot = shop.raise(1, -0.5, 0)!
    expect(vesselAt(shop.world, { kind: 'ground', x: 1.2, z: -0.4 })).toBe(pot)
    expect(vesselAt(shop.world, { kind: 'ground', x: 4, z: 3 })).toBeNull()
  })
  test('a full floor stays as it is', () => {
    const shop = createWorkshop(emptyWorld(1))
    for (let i = 0; i < MAX_VESSELS; i++) shop.raise(i, 0, 0)
    expect(press(shop, null, FLOOR, relief())).toBeNull()
    expect(shop.world.vessels).toHaveLength(MAX_VESSELS)
    expect(shop.world.vessels.every(isBare)).toBe(true)
  })
})

test('a file gives its name without what belongs to files', () => {
  expect(nameOf('雨音.wav')).toBe('雨音')
  expect(nameOf('DrumLoop_24_48_Mono.wav')).toBe('DrumLoop 24')
  expect(nameOf('my.old-tape - 03.aif')).toBe('my.old tape')
  expect(nameOf('.wav')).toBe('')
})
