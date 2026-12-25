import { clamp } from '../core/math.ts'
import { type Air, BLOCK } from './air.ts'

const MOST = 44
/** Even a smooth wall lets a little through at every height: an empty jar still colours what is poured into it. */
const LEAK = 0.09

/** Water poured into a vessel: the same teeth that read the relief become the bands that let sound pass. */
export class Sieve {
  private readonly air: Air
  private readonly state = new Float64Array(MOST * 4)
  private readonly open = new Float64Array(MOST)
  private readonly hz = new Float64Array(MOST)
  /** Which teeth feed which band; walls with more teeth than bands share. */
  private stride = 1
  private bands = 0
  private idle = true

  constructor(air: Air) {
    this.air = air
  }

  fit(hz: Float32Array): void {
    this.stride = Math.max(1, Math.ceil(hz.length / MOST))
    this.bands = Math.min(MOST, Math.floor(hz.length / this.stride))
    for (let b = 0; b < this.bands; b++) {
      let sum = 0
      for (let i = 0; i < this.stride; i++) sum += Math.log(hz[b * this.stride + i]!)
      const f = Math.exp(sum / this.stride)
      if (Math.abs(f - this.hz[b]!) > 0.01) this.state.fill(0, b * 4, b * 4 + 4)
      this.hz[b] = f
    }
  }

  /** felt: how high the relief stands under each tooth right now, silhouette included. */
  process(inL: Float32Array, inR: Float32Array, felt: Float32Array, wet: number, L: Float32Array, R: Float32Array): void {
    let loud = 0
    for (let i = 0; i < BLOCK; i++) loud = Math.max(loud, Math.abs(inL[i]!), Math.abs(inR[i]!))
    if (loud < 1e-6 && this.idle) return
    const { rate } = this.air
    const { state, open, stride } = this
    // Dry clay parts the bands softly; wet clay rings at each of them long after the sound has passed.
    const q = 7 + 46 * wet * wet
    const k = 1 / q
    const ease = this.air.blockEase(0.004)
    const makeUp = 1.9 * (q / 7) ** 0.42 * k
    let ringing = 0
    for (let b = 0; b < this.bands; b++) {
      let high = 0
      for (let i = 0; i < stride; i++) high = Math.max(high, felt[b * stride + i]!)
      const from = open[b]!
      const to = from + (Math.min(1.6, LEAK + high) - from) * ease
      open[b] = to
      const g = Math.tan((Math.PI * Math.min(this.hz[b]!, 0.42 * rate)) / rate)
      const a1 = 1 / (1 + g * (g + k))
      const a2 = g * a1
      const s = b * 4
      let l1 = state[s]!
      let l2 = state[s + 1]!
      let r1 = state[s + 2]!
      let r2 = state[s + 3]!
      let gain = from * makeUp
      const step = ((to - from) * makeUp) / BLOCK
      for (let i = 0; i < BLOCK; i++) {
        gain += step
        const bl = a1 * l1 + a2 * (inL[i]! - l2)
        const ll = l2 + g * bl
        l1 = 2 * bl - l1
        l2 = 2 * ll - l2
        const br = a1 * r1 + a2 * (inR[i]! - r2)
        const lr = r2 + g * br
        r1 = 2 * br - r1
        r2 = 2 * lr - r2
        L[i]! += bl * gain
        R[i]! += br * gain
      }
      state[s] = l1
      state[s + 1] = l2
      state[s + 2] = r1
      state[s + 3] = r2
      ringing = Math.max(ringing, Math.abs(l1), Math.abs(l2), Math.abs(r1), Math.abs(r2))
    }
    this.idle = loud < 1e-6 && ringing < 1e-6
    if (this.idle) state.fill(0)
  }
}

/** Keeps a ring of pouring vessels finite: nothing leaves louder than this, and quiet sound passes untouched. */
export const spill = (x: number): number => {
  const a = clamp(x, -4, 4)
  return a / Math.sqrt(1 + 0.18 * a * a)
}
