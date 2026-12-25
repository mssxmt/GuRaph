import { describe, expect, test } from 'vitest'
import { grow } from '../../src/grow/grow.ts'
import { measure, perform } from '../../src/link/hear.ts'

describe('what it sounds like', () => {
  const heard = [0.05, 0.4, 0.7, 0.95].map((mood) => {
    const all = [3, 21].map((seed) => {
      const world = grow(seed, mood)
      return { title: world.title, ...measure(perform(world, 10), world.bpm) }
    })
    return { mood, all }
  })

  test('is never silent, never overloaded, and always about as loud as the last one', () => {
    for (const { mood, all } of heard)
      for (const h of all) {
        expect(h.loudness, `${mood} ${h.title}`).toBeGreaterThan(-22)
        expect(h.loudness, `${mood} ${h.title}`).toBeLessThan(-11)
        expect(h.peakDb, `${mood} ${h.title}`).toBeLessThan(-1)
      }
  })

  test('gets rougher along the scale', () => {
    // The slow half begins with chords alone; its drums come in later than this listens.
    const [calm, adrift, broken, burning] = heard.map(({ all }) => all.reduce((sum, h) => sum + h.roughness, 0) / all.length) as [number, number, number, number]
    expect(Math.max(calm, adrift)).toBeLessThan(0.12)
    expect(broken).toBeGreaterThan(0.15)
    expect(burning).toBeGreaterThan(broken)
  })
})
