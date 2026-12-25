import { describe, expect, test } from 'vitest'
import { Air, BLOCK } from '../../src/audio/air.ts'
import { Furnace } from '../../src/audio/furnace.ts'

const air = new Air(48000)
/** What comes out when nothing goes in. */
const silence = (heatAt: (seconds: number) => number, seconds: number): number => {
  const furnace = new Furnace(air)
  let most = 0
  for (let t = 0; t < seconds; t += BLOCK / air.rate) {
    const [L, R] = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
    furnace.process(L, R, heatAt(t))
    for (const x of [...L, ...R]) most = Math.max(most, Math.abs(x))
  }
  return most
}

describe('heat', () => {
  test('makes no thump when it is lit, however hot', () => {
    for (const heat of [0.05, 0.3, 0.6, 0.8, 1, 1.2]) expect(silence(() => heat, 0.2), `at ${heat}`).toBeLessThan(1e-4)
  })
  test('makes no thump when it is lit a second time', () => {
    expect(silence((t) => (t < 0.05 || t > 0.1 ? 0.7 : 0), 0.2)).toBeLessThan(1e-4)
  })
  test('is hardly heard while it rises, as long as nothing else sounds', () => {
    expect(silence((t) => t, 1)).toBeLessThan(0.01)
  })
})
