import { TAU, clamp } from '../../core/math.ts'
import { type Air, BLOCK } from '../air.ts'

const POOL = 24
const MODES = 4

/** Small things that ring once: gold seams, cooling glaze, knuckles on a wall. */
export class Sparks {
  private readonly air: Air
  private readonly x = new Float64Array(POOL * MODES)
  private readonly y = new Float64Array(POOL * MODES)
  private readonly cos = new Float64Array(POOL * MODES)
  private readonly sin = new Float64Array(POOL * MODES)
  private readonly left = new Float64Array(POOL)
  private readonly right = new Float64Array(POOL)
  private readonly wait = new Int32Array(POOL)
  private readonly alive = new Uint8Array(POOL)
  private next = 0

  constructor(air: Air) {
    this.air = air
  }

  /** seconds is the life of the lowest mode; the higher ones die sooner. */
  spawn(at: number, force: number, hz: number, seconds: number, ratios: readonly number[], pan: number, dark = 1): void {
    const s = this.next
    this.next = (s + 1) % POOL
    const { rate } = this.air
    this.alive[s] = 1
    this.wait[s] = at | 0
    this.left[s] = Math.min(1, 1 - pan) * force
    this.right[s] = Math.min(1, 1 + pan) * force
    for (let m = 0; m < MODES; m++) {
      const f = hz * (ratios[m] ?? 0)
      const i = s * MODES + m
      this.y[i] = 0
      this.x[i] = f > 0 ? clamp((17000 - f) / 4000, 0, 1) / (1 + m * dark) : 0
      const r = 10 ** (-3 / ((seconds / (1 + 1.1 * m)) * rate))
      this.cos[i] = Math.cos((TAU * f) / rate) * r
      this.sin[i] = Math.sin((TAU * f) / rate) * r
    }
  }

  render(L: Float32Array, R: Float32Array): void {
    for (let s = 0; s < POOL; s++) {
      if (this.alive[s] === 0) continue
      const from = this.wait[s]!
      this.wait[s] = 0
      const gl = this.left[s]!
      const gr = this.right[s]!
      let size = 0
      for (let i = s * MODES; i < (s + 1) * MODES; i++) {
        let a = this.x[i]!
        let b = this.y[i]!
        if (Math.abs(a) + Math.abs(b) < 1e-5) continue
        const c = this.cos[i]!
        const d = this.sin[i]!
        for (let t = from; t < BLOCK; t++) {
          const u = c * a - d * b
          b = d * a + c * b
          a = u
          L[t]! += b * gl
          R[t]! += b * gr
        }
        this.x[i] = a
        this.y[i] = b
        size += Math.abs(a) + Math.abs(b)
      }
      if (size < 1e-4) this.alive[s] = 0
    }
  }
}
