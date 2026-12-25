import { describe, expect, test } from 'vitest'
import { CLAYS, CLAY_SPECS, MAX_LINKS, MAX_VESSELS, type ClayId } from '../../src/core/contract.ts'
import { UNITS_PER_BEAT, wheelRadius } from '../../src/core/geometry.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { grow, sow } from '../../src/grow/grow.ts'
import { worldInWords } from '../../src/link/words.ts'

const MOODS = [0, 0.2, 0.4, 0.55, 0.7, 0.85, 1]
const some = MOODS.flatMap((mood) => Array.from({ length: 9 }, (_, seed) => ({ mood, seed: seed * 101, world: grow(seed * 101, mood) })))

describe('a piece out of nothing', () => {
  test('is the same for the same seed and another one for another seed', () => {
    const [a, again, b] = [grow(7, 0.6), grow(7, 0.6), grow(8, 0.6)]
    expect(worldInWords(again)).toBe(worldInWords(a))
    expect(again.vessels.map((v) => v.field)).toEqual(a.vessels.map((v) => v.field))
    expect(worldInWords(b)).not.toBe(worldInWords(a))
  })

  test('fits into the room, wheel beside wheel, with space left to go on', () => {
    for (const { world, mood, seed } of some) {
      const where = `${mood} / ${seed} ${world.title}`
      expect(world.vessels.length, where).toBeLessThan(MAX_VESSELS)
      expect(world.vessels.length, where).toBeGreaterThan(4)
      expect(world.links.length, where).toBeLessThan(MAX_LINKS - 6)
      for (const [i, a] of world.vessels.entries()) {
        expect(Math.hypot(a.x, a.z), where).toBeLessThan(9)
        for (const b of world.vessels.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z), where).toBeGreaterThan(wheelRadius(a.beats) + wheelRadius(b.beats))
      }
    }
  })

  test('begins with fire, and whatever is cold at first is reached by fire or water', () => {
    for (const { world, mood, seed } of some) {
      expect(world.vessels.some((v) => v.kindled && v.burn === 0), `${mood} / ${seed}`).toBe(true)
      for (const v of world.vessels) {
        if (!v.kindled) expect(world.links.some((l) => l.to === v.id && l.kind !== 'wind'), `${mood} / ${seed} ${v.name}`).toBe(true)
        expect(v.field.some((x) => x > 0.1), `${mood} / ${seed} ${v.name}`).toBe(true)
      }
    }
  })

  test('the drums of the middle moods come in on a bar line', () => {
    for (const { world, mood } of some.filter((s) => s.mood > 0.3 && s.mood < 0.8))
      for (const link of world.links) {
        const from = world.vessels.find((v) => v.id === link.from)!
        const to = world.vessels.find((v) => v.id === link.to)!
        if (link.kind !== 'fire' || !from.kindled || CLAY_SPECS[to.body]!.key !== 'obsidian') continue
        expect((from.beats * from.burn + link.beats) % 4, `${mood} ${world.title}`).toBe(0)
      }
  })

  test('every trail is as long on the floor as it says it burns', () => {
    for (const { world } of some)
      for (const { kind, path, beats } of world.links) {
        if (kind !== 'fire') continue
        let length = 0
        for (let i = 2; i < path.length; i += 2) length += Math.hypot(path[i]! - path[i - 2]!, path[i + 1]! - path[i - 1]!)
        expect(Math.abs(length / UNITS_PER_BEAT - beats)).toBeLessThan(0.51)
      }
  })
})

/** toEqual walks a million cells one by one, which costs more than everything else in this file. */
const alike = (a: Float32Array, b: Float32Array): boolean =>
  Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))

describe('writing one wall anew', () => {
  test('keeps the vessel and changes only its marks, in one step of undo', () => {
    for (let clay = 0; clay < CLAYS; clay++)
      for (const [mood, beats] of [[0.1, 20], [0.4, 4], [0.7, 7], [1, 16], [0.5, 0.5]] as const) {
        const shop = createWorkshop(emptyWorld(clay * 10 + 1))
        const v = shop.raise(0, 0, clay as ClayId, 1.6)!
        shop.setBeats(v.id, beats)
        shop.kindle(v.id, true)
        shop.lay(v.id, 0, { u: 0.2, v: 0.5 }, { u: 0.4, v: 0.5 })
        const before = { ...v, field: v.field.slice(), profile: v.profile.slice() }
        sow(shop, v, 5, mood)
        const { field, ...rest } = v
        const { field: marks, ...was } = before
        expect({ ...rest, profile: [...rest.profile] }).toEqual({ ...was, profile: [...was.profile] })
        expect(alike(field, marks)).toBe(false)
        expect(field.some((x) => x > 0.1), `${CLAY_SPECS[clay]!.name} ${mood}`).toBe(true)
        shop.undo()
        expect(alike(v.field, marks)).toBe(true)
      }
  })
})
