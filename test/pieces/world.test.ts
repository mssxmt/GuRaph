import { describe, expect, test } from 'vitest'
import { MAX_LINKS, MAX_VESSELS } from '../../src/core/contract.ts'
import { wheelRadius } from '../../src/core/geometry.ts'
import { packWorld, unpackWorld } from '../../src/core/pack.ts'
import { worldInWords } from '../../src/link/words.ts'
import { PIECES } from '../../src/pieces/index.ts'

const worlds = PIECES.map((p) => ({ ...p, world: p.make() }))

describe.each(worlds)('$title', ({ title, make, world }) => {
  test('is the same piece every time it is opened', () => {
    expect(worldInWords(make())).toBe(worldInWords(world))
    expect(make().vessels.map((v) => v.field)).toEqual(world.vessels.map((v) => v.field))
  })

  test('leaves room to add a vessel and some links of your own', () => {
    expect(world.vessels.length).toBeLessThan(MAX_VESSELS - 2)
    expect(world.links.length).toBeLessThan(MAX_LINKS - 8)
  })

  test('no wheel stands on another, and all of them stand on the lit part of the floor', () => {
    for (const [i, a] of world.vessels.entries()) {
      expect(Math.hypot(a.x, a.z), a.name).toBeLessThan(9)
      for (const b of world.vessels.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.z - b.z) - wheelRadius(a.beats) - wheelRadius(b.beats), `${a.name} と ${b.name}`).toBeGreaterThan(0)
    }
  })

  test('every vessel has something on its wall and a way to be heard', () => {
    for (const v of world.vessels) {
      expect(v.field.some((x) => x > 0.1), v.name).toBe(true)
      const reached = v.kindled || world.links.some((l) => l.to === v.id && l.kind !== 'wind')
      expect(reached, `${v.name} に火も水も届かない`).toBe(true)
    }
  })

  test('comes back from its file as it was, to within a grain', async () => {
    const back = await unpackWorld(await packWorld(world))
    const bare = ({ vessels, ...rest }: typeof world) => ({ ...rest, vessels: vessels.map(({ field, profile, ...v }) => v) })
    expect(bare(back)).toEqual(bare(world))
    expect(back.title).toBe(title)
    for (const [i, v] of world.vessels.entries()) {
      let worst = 0
      for (let k = 0; k < v.field.length; k++) worst = Math.max(worst, Math.abs(v.field[k]! - back.vessels[i]!.field[k]!))
      expect(worst, v.name).toBeLessThan(1 / 255)
    }
  })
})
