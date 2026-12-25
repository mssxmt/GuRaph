import { TAU, clamp } from '../core/math.ts'
import { type Air, BLOCK } from './air.ts'

const LINES = 16
/** Primes from 30 to 101 ms at 48 kHz, so that the echoes of no two lines ever line up. */
const LENGTHS = [1433, 1627, 1831, 2053, 2281, 2473, 2689, 2917, 3137, 3373, 3607, 3851, 4093, 4327, 4583, 4861]
const DIFFUSE_L = [142, 379, 107, 277]
const DIFFUSE_R = [151, 353, 113, 293]
const HUSH = 1e-20
const GRAINS = 4

/** The room, from a dry workshop to a flooded cathedral: a feedback network of sixteen slowly drifting delays. */
export class Reverb {
  private readonly rate: number
  private readonly size: number
  private readonly mask: number
  private readonly lines: Float32Array
  private readonly lengths = new Float64Array(LINES)
  private readonly damp = new Float64Array(LINES)
  private readonly gains = new Float64Array(LINES)
  private readonly sway = new Float64Array(LINES)
  private readonly taps: Float32Array[] = []
  private readonly smear: { buffer: Float32Array; length: number; at: number; g: number }[] = []
  private readonly wetL = new Float32Array(BLOCK)
  private readonly wetR = new Float32Array(BLOCK)
  private readonly halo: Float32Array
  private readonly pre: Float32Array
  private at = 0
  private preAt = 0
  private haloAt = 0
  private dice = 7
  private haloLow = 0
  private haloHigh = 0
  private cutL = 0
  private cutR = 0
  private time = 0
  private space = -1
  private seconds = 0.4
  private level = 0
  private glimmer = 0
  private quiet = 0

  constructor(air: Air) {
    this.rate = air.rate
    const scale = air.rate / 48000
    this.size = 2 ** Math.ceil(Math.log2((LENGTHS[LINES - 1]! + 80) * scale + BLOCK * 2))
    this.mask = this.size - 1
    this.lines = new Float32Array(LINES * this.size)
    for (let l = 0; l < LINES; l++) {
      this.lengths[l] = LENGTHS[l]! * scale
      this.taps.push(new Float32Array(BLOCK))
    }
    for (const lengths of [DIFFUSE_L, DIFFUSE_R])
      lengths.forEach((n, i) => {
        const length = Math.round(n * scale)
        this.smear.push({ buffer: new Float32Array(length), length, at: 0, g: i < 2 ? 0.72 : 0.6 })
      })
    this.halo = new Float32Array(16384)
    this.pre = new Float32Array(16384)
  }

  /** space 0..1 · call per block; the room changes size without a click. */
  set(space: number): void {
    const s = clamp(space, 0, 1)
    const was = this.space
    this.space = was < 0 ? s : was + (s - was) * 0.02
    if (Math.abs(this.space - was) < 1e-5) return
    this.seconds = 0.3 * (15 / 0.3) ** this.space
    this.level = 0.5 + 0.35 * this.space
    this.glimmer = 0.34 * clamp((this.space - 0.35) / 0.65, 0, 1)
    for (let l = 0; l < LINES; l++) {
      const t = this.lengths[l]! / this.rate
      this.gains[l] = 10 ** ((-3 * t) / this.seconds)
      // The top of the sound dies four times as fast as the middle, as air and stone would have it.
      const top = 10 ** ((-3 * t) / (this.seconds * 0.26 + 0.05))
      this.damp[l] = clamp(1 - top / this.gains[l]!, 0, 0.9) * 0.62
    }
  }

  /** Reads the sends, adds the room to L and R. */
  process(sendL: Float32Array, sendR: Float32Array, L: Float32Array, R: Float32Array): void {
    let loud = 0
    for (let i = 0; i < BLOCK; i++) loud = Math.max(loud, Math.abs(sendL[i]!), Math.abs(sendR[i]!))
    this.quiet = loud > 1e-6 ? 0 : this.quiet + BLOCK / this.rate
    if (this.quiet > this.seconds * 1.6 + 1) return

    this.time += BLOCK / this.rate
    const { lines, mask, size, wetL, wetR } = this
    this.prepare(sendL, sendR)

    for (let l = 0; l < LINES; l++) {
      const out = this.taps[l]!
      const base = l * size
      // Unrelated drifts of a few samples, slow enough not to be heard as vibrato.
      const drift = Math.sin(TAU * (this.time * (0.09 + 0.047 * l) + l * 0.38)) * (7 + (l % 5) * 1.4) * (this.rate / 48000)
      const from = this.sway[l]!
      const step = (drift - from) / BLOCK
      this.sway[l] = drift
      const start = this.at - this.lengths[l]! - from
      const g = this.gains[l]!
      const damp = this.damp[l]!
      let low = this.low[l]!
      let bass = this.bass[l]!
      for (let i = 0; i < BLOCK; i++) {
        const x = start + i - step * i
        const j = Math.floor(x)
        const f = x - j
        const a = lines[base + (j & mask)]!
        const y = a + (lines[base + ((j + 1) & mask)]! - a) * f
        low = y + (low - y) * damp + HUSH
        bass += (low - bass) * 0.0035
        out[i] = (low - bass * 0.35) * g
      }
      this.low[l] = low
      this.bass[l] = bass
    }

    // Sixteen-point Hadamard mixing: every echo becomes sixteen, none louder than the rest.
    for (let half = 1; half < LINES; half *= 2)
      for (let l = 0; l < LINES; l += half * 2)
        for (let m = l; m < l + half; m++) {
          const a = this.taps[m]!
          const b = this.taps[m + half]!
          for (let i = 0; i < BLOCK; i++) {
            const x = a[i]!
            const y = b[i]!
            a[i] = (x + y) * Math.SQRT1_2
            b[i] = (x - y) * Math.SQRT1_2
          }
        }

    const level = this.level * 0.42
    const outL = this.sumL
    const outR = this.sumR
    outL.fill(0)
    outR.fill(0)
    for (let l = 0; l < LINES; l++) {
      const tap = this.taps[l]!
      const base = l * size
      const feed = l & 1 ? wetR : wetL
      const sign = l & 2 ? -1 : 1
      const sl = l & 4 ? -1 : 1
      const sr = l & 8 ? -1 : 1
      const left = l % 3 === 0 ? 0.35 : 1
      const right = l % 3 === 1 ? 0.35 : 1
      for (let i = 0; i < BLOCK; i++) {
        const x = tap[i]!
        lines[base + ((this.at + i) & mask)] = x + feed[i]! * sign
        outL[i]! += x * sl * left
        outR[i]! += x * sr * right
      }
    }
    for (let i = 0; i < BLOCK; i++) {
      L[i]! += outL[i]! * level
      R[i]! += outR[i]! * level
    }
    this.shine(outL, outR)
    this.at = (this.at + BLOCK) & mask
  }

  private readonly low = new Float64Array(LINES)
  private readonly bass = new Float64Array(LINES)
  private readonly sumL = new Float32Array(BLOCK)
  private readonly sumR = new Float32Array(BLOCK)
  private readonly glow = new Float32Array(BLOCK)
  private readonly grains = Float64Array.from({ length: GRAINS }, (_, n) => n / GRAINS)
  private readonly late = new Float64Array(GRAINS)

  /** Pre-delay, a low cut and four all-passes per side, so that even a click enters the tank as a cloud. */
  private prepare(sendL: Float32Array, sendR: Float32Array): void {
    const { wetL, wetR, pre, glow } = this
    const n = pre.length / 2
    const delay = Math.round((0.006 + 0.022 * this.space) * this.rate)
    for (let i = 0; i < BLOCK; i++) {
      const w = (this.preAt + i) & (n - 1)
      const r = (w - delay) & (n - 1)
      pre[w] = sendL[i]!
      pre[n + w] = sendR[i]!
      const l = pre[r]!
      const q = pre[n + r]!
      this.cutL += (l - this.cutL) * 0.011
      this.cutR += (q - this.cutR) * 0.011
      wetL[i] = (l - this.cutL * 0.8) * 0.36 + glow[i]!
      wetR[i] = (q - this.cutR * 0.8) * 0.36 + glow[i]!
    }
    this.preAt = (this.preAt + BLOCK) & (n - 1)
    for (let s = 0; s < 8; s++) {
      const stage = this.smear[s]!
      const { buffer, length, g } = stage
      const x = s < 4 ? wetL : wetR
      let { at } = stage
      for (let i = 0; i < BLOCK; i++) {
        const old = buffer[at]!
        const y = old - g * x[i]!
        buffer[at] = x[i]! + g * y
        x[i] = y
        if (++at === length) at = 0
      }
      stage.at = at
    }
  }

  /** In deep rooms the tail climbs an octave and enters again: light on the upper walls. */
  private shine(l: Float32Array, r: Float32Array): void {
    const { halo, glow, grains, late } = this
    const g = this.glimmer * 0.14
    const mask = halo.length - 1
    for (let i = 0; i < BLOCK; i++) halo[(this.haloAt + i) & mask] = l[i]! - r[i]! * 0.4
    if (g === 0) glow.fill(0)
    else {
      const span = 0.115 * this.rate
      const step = 1 / span
      const top = 1 - Math.exp((-TAU * 4200) / this.rate)
      const cut = 1 - Math.exp((-TAU * 420) / this.rate)
      glow.fill(0)
      for (let n = 0; n < GRAINS; n++) {
        let p = grains[n]!
        for (let i = 0; i < BLOCK; i++) {
          if ((p += step) >= 1) {
            p -= 1
            // Grains that always began at the same distance would pull every tone to a multiple of their own rate.
            this.dice = (Math.imul(this.dice, 1664525) + 1013904223) >>> 0
            late[n] = (this.dice / 4294967296) * 0.045 * this.rate
          }
          const x = this.haloAt + i - (1 - p) * span - late[n]! - 2 + halo.length
          const j = Math.floor(x)
          const a = halo[j & mask]!
          const w = Math.sin(Math.PI * p)
          glow[i]! += (a + (halo[(j + 1) & mask]! - a) * (x - j)) * w * w
        }
        grains[n] = p
      }
      for (let i = 0; i < BLOCK; i++) {
        this.haloLow += (glow[i]! - this.haloLow) * top
        this.haloHigh += (this.haloLow - this.haloHigh) * cut
        glow[i] = (this.haloLow - this.haloHigh) * g
      }
    }
    this.haloAt = (this.haloAt + BLOCK) & mask
  }
}
