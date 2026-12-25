import { describe, expect, test } from 'vitest'
import { stretchFor } from '../../src/view/engravings.ts'

describe('stretchFor', () => {
  const line = { x: 0, z: 0, yaw: 0 }

  test('cuts letters in their own proportions for someone who looks straight down', () => {
    expect(stretchFor(line, [0, 6, 0])).toBeCloseTo(1)
    expect(stretchFor(line, [0, 6, 0.001])).toBeCloseTo(1, 3)
  })

  test('draws them out towards a reader who looks along the floor, the more the lower he stands', () => {
    const high = stretchFor(line, [0, 6, 4])
    const low = stretchFor(line, [0, 2, 6])
    expect(high).toBeGreaterThan(1)
    expect(low).toBeGreaterThan(high)
  })

  test('makes up for most of the foreshortening but keeps them lying on the floor', () => {
    const eye = [0, 3, 6] as const
    const seen = (3 / Math.hypot(3, 6)) * stretchFor(line, [...eye])
    expect(seen).toBeGreaterThan(0.7)
    expect(seen).toBeLessThan(0.95)
  })

  test('stays within bounds when the eye touches the floor', () => {
    expect(stretchFor(line, [0, 0, 6])).toBeLessThan(3)
  })

  test('leaves words alone that are read from another side', () => {
    expect(stretchFor(line, [6, 2, 0])).toBeCloseTo(1)
    expect(stretchFor(line, [0, 2, -6])).toBeCloseTo(1)
    expect(stretchFor({ ...line, yaw: 0.25 }, [6, 2, 0])).toBeGreaterThan(1.5)
  })
})
