import { describe, expect, test } from 'vitest'
import { PitchEar } from '../../src/kiln/pitch.ts'
import { AH, EE, OO, RATE, hiss, pluck, sine, sing } from './sounds.ts'

const ear = new PitchEar(RATE)
const cents = (a: number, b: number): number => Math.abs(1200 * Math.log2(a / b))

describe('hearing one voice', () => {
  test('a tone has its pitch, to a few cents, over the range of voices', () => {
    for (const hz of [82, 131, 220, 440, 880]) {
      const { hz: heard, sure } = ear.hear(sine(hz, 0.2), 3000)
      expect(cents(heard, hz)).toBeLessThan(6)
      expect(sure).toBeGreaterThan(0.95)
    }
  })
  test('whatever vowel it is sung on', () => {
    for (const mouth of [AH, EE, OO]) for (const hz of [110, 196, 330]) {
      const { hz: heard, sure } = ear.hear(sing(0.3, () => hz, () => mouth, () => 1), 8000)
      expect(cents(heard, hz)).toBeLessThan(25)
      expect(sure).toBeGreaterThan(0.8)
    }
  })
  test('a string that dies away keeps its pitch', () => {
    const { hz } = ear.hear(pluck(147, 1), 24000)
    expect(cents(hz, 147)).toBeLessThan(15)
  })
  test('what it was a moment ago decides between two that are equally likely, but does not hide a leap of an octave', () => {
    for (const mouth of [AH, EE, OO]) {
      expect(cents(ear.hear(sing(0.3, () => 220, () => mouth, () => 1), 8000, 220).hz, 220)).toBeLessThan(25)
      expect(cents(ear.hear(sing(0.3, () => 440, () => mouth, () => 1), 8000, 220).hz, 440)).toBeLessThan(25)
    }
  })
  test('breath has none it could be sure of', () => {
    expect(ear.hear(hiss(0.2, 3000), 3000).sure).toBeLessThan(0.55)
  })
  test('silence is nobody', () => {
    expect(ear.hear(new Float32Array(4096), 0)).toEqual({ hz: 0, sure: 0, loud: 0 })
  })
})
