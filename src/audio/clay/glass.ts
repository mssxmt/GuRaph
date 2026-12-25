import { TAU, clamp } from '../../core/math.ts'
import { type Air, BLOCK } from '../air.ts'
import { type Hits, type Mood, type Voice, chance } from '../voice.ts'

const MODES = 7
/** A bar of glass: a pair that beats, a trace of the octave, then the stretched partials of a free bar. */
const RATIOS = [1, 1, 2.003, 2.756, 5.404, 8.933, 13.34]
const AMPS = [0.5, 0.42, 0.07, 0.21, 0.1, 0.055, 0.05]
const LIVES = [1, 0.93, 0.5, 0.4, 0.16, 0.06, 0.014]

const kick = new Float32Array(BLOCK)

/** 硝子 — bells that keep ringing after the mark has gone, and sing like a rubbed bowl while one stays. */
export class GlassVoice implements Voice {
  asleep = true
  private readonly air: Air
  private readonly hz: number
  private readonly x = new Float64Array(MODES)
  private readonly y = new Float64Array(MODES)
  private readonly cos = new Float64Array(MODES)
  private readonly sin = new Float64Array(MODES)
  private readonly decay = new Float64Array(MODES)
  private readonly left = new Float64Array(MODES)
  private readonly right = new Float64Array(MODES)
  private readonly amp = new Float64Array(MODES)
  private wet = -1
  private before = 0

  constructor(air: Air, hz: number, key: number) {
    this.air = air
    this.hz = hz
    const beating = 0.25 + 0.75 * chance(key, 1)
    const loud = 0.185 * clamp((330 / hz) ** 0.2, 0.62, 1.2)
    for (let m = 0; m < MODES; m++) {
      const f = hz * RATIOS[m]! + (m === 0 ? -beating / 2 : m === 1 ? beating / 2 : 0)
      const w = (TAU * f) / air.rate
      this.cos[m] = Math.cos(w)
      this.sin[m] = Math.sin(w)
      this.amp[m] = AMPS[m]! * loud * clamp((15500 - f) / 3000, 0, 1)
      // The two halves of the pair lean to opposite sides, so the beating moves instead of pulsing in place.
      const lean = clamp((hz - 70) / 200, 0, 1) * (m === 0 ? -0.5 : m === 1 ? 0.5 : (chance(key, m + 2) - 0.5) * 1.1)
      this.left[m] = Math.cos(((lean + 1) * Math.PI) / 4) * Math.SQRT2
      this.right[m] = Math.sin(((lean + 1) * Math.PI) / 4) * Math.SQRT2
    }
  }

  render(env: Float32Array, top: number, hits: Hits, mood: Mood, L: Float32Array, R: Float32Array): void {
    if (Math.abs(mood.wet - this.wet) > 0.015) this.settle(mood.wet)
    const { x, y } = this
    let struck = false
    let force = 0
    let touch = 0
    if (hits.n > 0 || mood.whir > 0) {
      kick.fill(0)
      struck = true
      for (let h = 0; h < hits.n; h++) {
        kick[hits.at[h]!]! += hits.force[h]!
        force = Math.max(force, hits.force[h]!)
        touch = hits.seed[h]!
      }
      if (mood.whir > 0) {
        // At audio rate the wall itself is the exciter: every rise and fall of it pushes the glass.
        let last = this.before
        for (let i = 0; i < BLOCK; i++) {
          kick[i]! += (env[i]! - last) * mood.whir * 0.5
          last = env[i]!
        }
        force = 0.6
      }
    }
    this.before = env[BLOCK - 1]!
    const hold = top > 0.02 ? top * 0.42 : 0
    let loudest = 0

    for (let m = 0; m < MODES; m++) {
      const amp = this.amp[m]!
      let a = x[m]!
      let b = y[m]!
      const size = Math.abs(a) + Math.abs(b)
      const rubbed = m < 2 && hold > 0
      if (amp === 0 || (!struck && !rubbed && size < 2e-5)) {
        x[m] = y[m] = 0
        continue
      }
      let r = this.decay[m]!
      if (rubbed) {
        // The finger on the rim replaces exactly what the glass loses, until it is as loud as the mark is high.
        const now = Math.hypot(a, b)
        if (now < hold) {
          if (now < 1e-3) a += 2e-3
          const from = Math.max(now, 2e-3)
          r = ((from + (hold - from) * this.air.blockEase(0.28)) / from) ** (1 / BLOCK)
        }
      }
      const c = this.cos[m]! * r
      const s = this.sin[m]! * r
      const gl = this.left[m]! * amp
      const gr = this.right[m]! * amp
      if (struck) {
        // Harder strikes are brighter ones, and no two marks meet the glass at quite the same spot.
        const bright = m < 2 ? 1 : Math.min(1.5, (0.25 + force) ** (0.35 * m - 0.2)) * (0.65 + 0.7 * chance(touch, m))
        for (let i = 0; i < BLOCK; i++) {
          a += kick[i]! * bright
          const t = c * a - s * b
          b = s * a + c * b
          a = t
          L[i]! += b * gl
          R[i]! += b * gr
        }
      } else {
        for (let i = 0; i < BLOCK; i++) {
          const t = c * a - s * b
          b = s * a + c * b
          a = t
          L[i]! += b * gl
          R[i]! += b * gr
        }
      }
      // Marks that repeat faster than the glass decays would otherwise pile up without end.
      const swollen = Math.hypot(a, b)
      const cap = swollen > 1.8 ? 1.8 / swollen : 1
      x[m] = a * cap
      y[m] = b * cap
      loudest = Math.max(loudest, swollen * amp)
    }
    this.asleep = loudest < 1e-5 && top === 0
  }

  private settle(wet: number): void {
    this.wet = wet
    const life = clamp(4.4 * (220 / this.hz) ** 0.5, 0.45, 8) * (0.5 + 1.2 * wet)
    for (let m = 0; m < MODES; m++) this.decay[m] = 10 ** (-3 / (life * LIVES[m]! * this.air.rate))
  }
}
