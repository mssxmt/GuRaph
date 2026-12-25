import { TAU } from '../core/math.ts'

/**
 * Samples computed at a time. Everything that is not audio itself (fire, wind, wheels, smoothing) moves in these
 * steps, and water that runs in a ring is late by one of them.
 */
export const BLOCK = 64
export const SINE = 4096
export const TABLE = 2048
const NOISE_BITS = 17
const NOISE = 1 << NOISE_BITS

/** What all voices of one engine share: tables, noise, the sample rate. */
export class Air {
  readonly rate: number
  /** One period, with a guard so that interpolation never has to wrap. */
  readonly sine = new Float32Array(SINE + 2)
  readonly noise = new Float32Array(NOISE + BLOCK)
  private readonly saws: Float32Array[]
  private readonly reeds: Float32Array[]
  private hiss = 1

  constructor(rate: number) {
    this.rate = rate
    for (let i = 0; i < SINE + 2; i++) this.sine[i] = Math.sin((TAU * i) / SINE)
    let s = 0x2545f491
    for (let i = 0; i < NOISE; i++) {
      s ^= s << 13
      s ^= s >>> 17
      s ^= s << 5
      this.noise[i] = (s >>> 0) / 2147483648 - 1
    }
    this.noise.copyWithin(NOISE, 0, BLOCK)
    this.saws = tables(rate, 220, (n) => 1 / n, () => 0)
    // Scattered phases keep the crest low, so that a choir of these swells instead of buzzing.
    this.reeds = tables(rate, 48, (n) => (n % 2 ? 1 : 0.72) * n ** -1.25, (n) => (n * n * 0.381966) % 1)
  }

  /** Call once per block: afterwards every reader starts somewhere else in the noise. */
  tick(): void {
    this.hiss = (Math.imul(this.hiss, 1664525) + 1013904223) >>> 0
  }

  /** Start of BLOCK samples of noise. White noise has no memory, so jumping around in it is inaudible. */
  draft(key: number): number {
    return Math.imul(this.hiss ^ Math.imul(key + 1, 0x9e3779b1), 0x2c1b3c6d) >>> (32 - NOISE_BITS)
  }

  saw(hz: number): Float32Array {
    return this.saws[level(hz)]!
  }

  reed(hz: number): Float32Array {
    return this.reeds[level(hz)]!
  }

  /** Per-block coefficient of a one-pole smoother with the given time constant. */
  blockEase(seconds: number): number {
    return 1 - Math.exp(-BLOCK / (this.rate * Math.max(1e-5, seconds)))
  }
}

const LOWEST = 20
const LEVELS = 21
/** Two tables per octave: one would lose up to an octave of brightness at the edges. */
const level = (hz: number): number => Math.min(LEVELS - 1, Math.max(0, Math.ceil(2 * Math.log2(hz / LOWEST))))

function tables(rate: number, most: number, amp: (n: number) => number, phase: (n: number) => number): Float32Array[] {
  const out: Float32Array[] = []
  for (let j = 0; j < LEVELS; j++) {
    const harmonics = Math.max(1, Math.min(most, Math.floor((0.44 * rate) / (LOWEST * 2 ** (j / 2)))))
    const table = new Float32Array(TABLE + 1)
    for (let n = 1; n <= harmonics; n++) {
      // Fades the last few in, so that neighbouring tables do not differ by a hard edge.
      const a = amp(n) * (harmonics > 8 ? Math.min(1, (harmonics + 1 - n) / (harmonics * 0.2)) : 1)
      const w = (TAU * n) / TABLE
      const c = Math.cos(w)
      const s = Math.sin(w)
      let x = Math.cos(phase(n) * TAU)
      let y = Math.sin(phase(n) * TAU)
      for (let i = 0; i < TABLE; i++) {
        table[i]! += a * y
        const t = c * x - s * y
        y = s * x + c * y
        x = t
      }
    }
    out.push(table)
  }
  // One scale for the whole set: a brighter table must not be a louder one at its fundamental.
  const gain = 0.36 / rms(out[0]!)
  for (const t of out) {
    for (let i = 0; i < TABLE; i++) t[i]! *= gain
    t[TABLE] = t[0]!
  }
  return out
}

function rms(x: Float32Array): number {
  let sum = 0
  for (let i = 0; i < TABLE; i++) sum += x[i]! * x[i]!
  return Math.sqrt(sum / TABLE)
}
