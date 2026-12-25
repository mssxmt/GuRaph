import { expect, test } from 'vitest'
import { letterScale } from '../../src/core/glass.ts'

test('letters keep their size in a window of a laptop and grow more slowly than the window beyond that', () => {
  for (const [w, h] of [[390, 844], [1280, 720], [1512, 860], [1600, 900]] as const) expect(letterScale(w, h)).toBe(1)
  const [middle, wide] = [letterScale(2560, 1440), letterScale(3360, 1890)]
  expect(middle).toBeGreaterThan(1.2)
  expect(wide).toBeGreaterThan(middle)
  expect(wide).toBeLessThan(3360 / 1600)
  expect(letterScale(7680, 4320)).toBe(1.5)
})

test('a window that is only wide or only tall has no more room for letters', () => {
  expect(letterScale(3360, 900)).toBe(1)
  expect(letterScale(1600, 2600)).toBe(1)
})
