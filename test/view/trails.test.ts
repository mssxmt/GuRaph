import { describe, expect, test } from 'vitest'
import { COLD, type Head, along, followHeads, trailOf } from '../../src/view/trails.ts'

describe('a groove in the floor', () => {
  const bent = [0, 0, -0.6, 1.3, -2.1, 0.9, -2.9, -1.6]

  test('passes through every point it was drawn with', () => {
    const trail = trailOf(bent)!
    for (let i = 0; i < bent.length; i += 2) {
      let nearest = Infinity
      for (let k = 0; k < trail.n; k++)
        nearest = Math.min(nearest, Math.hypot(trail.points[k * 4]! - bent[i]!, trail.points[k * 4 + 1]! - bent[i + 1]!))
      expect(nearest).toBeLessThan(0.05)
    }
  })

  test('is cut at an even pace, so that equal times are equal distances', () => {
    const trail = trailOf([0, 0, 0.1, 0, 3, 0.2, 3.1, 2])!
    const step = trail.length / (trail.n - 1)
    for (let k = 1; k < trail.n; k++) {
      const d = Math.hypot(trail.points[k * 4]! - trail.points[k * 4 - 4]!, trail.points[k * 4 + 1]! - trail.points[k * 4 - 3]!)
      expect(d).toBeGreaterThan(step * 0.9)
      expect(d).toBeLessThan(step * 1.02)
    }
  })

  test('begins and ends where the path does', () => {
    const trail = trailOf(bent)!
    expect(along(trail, 0)).toEqual([0, 0])
    const [x, z] = along(trail, 1)
    expect(x).toBeCloseTo(-2.9)
    expect(z).toBeCloseTo(-1.6)
  })

  test('is nothing while the finger has not moved', () => {
    expect(trailOf([1, 1])).toBeNull()
    expect(trailOf([1, 1, 1, 1])).toBeNull()
  })
})

describe('what an ember leaves behind', () => {
  test('stays hot after it has arrived, then is forgotten', () => {
    const heads: Head[] = []
    for (let t = 0; t < 1; t += 0.1) followHeads(heads, [t], 0.1)
    expect(heads).toHaveLength(1)
    followHeads(heads, [], 0.1)
    expect(heads[0]!.at).toBe(1)
    expect(heads[0]!.gone).toBeGreaterThan(0)
    for (let s = 0; s < COLD + 0.2; s += 0.1) followHeads(heads, [], 0.1)
    expect(heads).toHaveLength(0)
  })

  test('stops where it is when the piece is stopped', () => {
    const heads: Head[] = []
    followHeads(heads, [0.4], 0.1)
    followHeads(heads, [], 0.1)
    expect(heads[0]!.at).toBe(0.4)
  })

  test('a second fire on the same groove is a second fire', () => {
    const heads: Head[] = []
    followHeads(heads, [0.5], 0.1)
    followHeads(heads, [0.55, 0], 0.1)
    expect(heads.map((h) => h.at).sort()).toEqual([0, 0.55])
    followHeads(heads, [0.6, 0.05], 0.1)
    expect(heads.map((h) => h.at).sort()).toEqual([0.05, 0.6])
  })
})
