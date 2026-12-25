import { TAU } from '../../src/core/math.ts'

/** Sounds whose every note is known, to be engraved and compared with what comes back. */
export const RATE = 48000

export const silence = (seconds: number): Float32Array => new Float32Array(Math.round(seconds * RATE))

export function sine(hz: number, seconds: number, amplitude = 0.5): Float32Array {
  return silence(seconds).map((_, i, x) => {
    const edge = Math.min(1, i / 480, (x.length - i) / 480)
    return amplitude * edge * Math.sin((TAU * hz * i) / RATE)
  })
}

/** Adds one sound to another. What reaches past the end is lost. */
export function put(into: Float32Array, sound: Float32Array, at: number, gain = 1): Float32Array {
  const from = Math.round(at * RATE)
  for (let i = 0; i < sound.length && from + i < into.length; i++) into[from + i]! += sound[i]! * gain
  return into
}

let seed = 1
const noise = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
  return seed / 0x3fffffff - 1
}

export const kick = (): Float32Array => {
  let phase = 0
  return silence(0.3).map((_, i) => {
    const t = i / RATE
    phase += (48 + 130 * Math.exp(-t / 0.018)) / RATE
    return 0.9 * Math.sin(TAU * phase) * Math.exp(-t / 0.09)
  })
}
export const snare = (): Float32Array => silence(0.25).map((_, i) => {
  const t = i / RATE
  return 0.35 * Math.sin(TAU * 190 * t) * Math.exp(-t / 0.05) + 0.4 * noise() * Math.exp(-t / 0.06)
})
export const hat = (): Float32Array => {
  let before = 0
  return silence(0.08).map((_, i) => {
    const n = noise()
    const x = n - before
    before = n
    return 0.25 * x * Math.exp(-i / RATE / 0.014)
  })
}

/** A plucked string: partials that die the sooner the higher they are. */
export function pluck(hz: number, seconds = 1.2): Float32Array {
  return silence(seconds).map((_, i) => {
    const t = i / RATE
    let x = 0
    for (let h = 1; h * hz < 9000 && h < 14; h++) x += (Math.sin(TAU * h * hz * t) / h) * Math.exp(-t * (1.6 + 1.3 * h))
    return 0.4 * Math.min(1, i / 60) * x
  })
}

/** Somebody singing vowels: a pulse train through three resonances, its pitch and its mouth given over time. */
export function sing(seconds: number, pitch: (t: number) => number, mouth: (t: number) => readonly [number, number, number], loud: (t: number) => number): Float32Array {
  const out = silence(seconds)
  const state = [0, 0, 0, 0, 0, 0]
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE
    phase += pitch(t) / RATE
    if (phase >= 1) phase -= 1
    const source = 2 * phase - 1 + 0.02 * noise()
    let sum = 0
    mouth(t).forEach((hz, m) => {
      const g = Math.tan((Math.PI * hz) / RATE)
      const k = 1 / (7 + 2 * m)
      const a1 = 1 / (1 + g * (g + k))
      const v = source - state[2 * m + 1]!
      const b = a1 * state[2 * m]! + g * a1 * v
      const l = state[2 * m + 1]! + g * b
      state[2 * m] = 2 * b - state[2 * m]!
      state[2 * m + 1] = 2 * l - state[2 * m + 1]!
      sum += b * k * [1, 0.7, 0.35][m]!
    })
    out[i] = 0.9 * loud(t) * sum
  }
  return out
}
export const AH = [730, 1090, 2440] as const
export const EE = [290, 2200, 2950] as const
export const OO = [320, 760, 2300] as const

/** Hiss between two frequencies, roughly. */
export function hiss(seconds: number, hz: number, amplitude = 0.2): Float32Array {
  let [a, b] = [0, 0]
  const g = Math.tan((Math.PI * hz) / RATE)
  const a1 = 1 / (1 + g * (g + 0.5))
  return silence(seconds).map((_, i, x) => {
    const v = noise() - b
    const band = a1 * a + g * a1 * v
    const low = b + g * band
    a = 2 * band - a
    b = 2 * low - b
    return amplitude * 2 * band * Math.min(1, i / 500, (x.length - i) / 500)
  })
}
