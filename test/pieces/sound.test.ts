import { describe, expect, test } from 'vitest'
import { type Heard, measure, perform } from '../../src/link/hear.ts'
import { PIECES } from '../../src/pieces/index.ts'

/** Long enough for the first change of scene; in 白熱 that is when everything has burnt out at once. */
const seconds = (id: string): number => (id === 'glow' ? 36 : 18)

const takes = PIECES.map(({ id, title, make }) => {
  const world = make()
  const take = perform(world, seconds(id))
  return { id, title, world, take, heard: measure(take, world.bpm) }
})
const of = (id: string): Heard => takes.find((t) => t.id === id)!.heard

describe.each(takes)('$title', ({ world, take, heard }) => {
  test('sits at a listening level and never reaches the ceiling', () => {
    expect(heard.loudness).toBeGreaterThan(-20)
    expect(heard.loudness).toBeLessThan(-12)
    expect(heard.peakDb).toBeLessThan(-1)
  })

  test('is never silent, not even while the fire is on its way', () => {
    for (const bar of heard.bars.slice(1)) expect(bar).toBeGreaterThan(-34)
  })

  test('gives every burning vessel a voice', () => {
    const loudest = Math.max(...take.given.values())
    for (const v of world.vessels.filter((v) => v.kindled)) {
      const poured = world.links.some((l) => l.kind === 'water' && l.from === v.id)
      if (!poured) expect(10 * Math.log10(take.given.get(v.id)! / loudest), v.name).toBeGreaterThan(-30)
    }
  })
})

test('they run from smooth to rough', () => {
  const rough = PIECES.map((p) => of(p.id).roughness)
  expect(rough).toEqual([...rough].sort((a, b) => a - b))
  expect(rough.at(-1)! - rough[0]!).toBeGreaterThan(0.25)
})

test('the ambient piece breathes slowly, the glitch piece strikes', () => {
  expect(of('calm').roughness).toBeLessThan(0.1)
  expect(takes.find((t) => t.id === 'hail')!.take.events.some((e) => e.kind === 'ignite' && Math.abs(e.beat - 16) < 0.05)).toBe(true)
})
