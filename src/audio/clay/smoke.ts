import { clamp } from '../../core/math.ts'
import { type Air, BLOCK } from '../air.ts'
import { type Hits, type Mood, type Voice } from '../voice.ts'

/** 凍煙 — thin marks fall as single grains that ring where they land; thick ones close up into wind. */
export class SmokeVoice implements Voice {
  asleep = true
  private readonly air: Air
  private readonly hz: number
  private readonly key: number
  private readonly tilt: number
  private amp = 0
  private flurry = 0
  private l1 = 0
  private l2 = 0
  private r1 = 0
  private r2 = 0

  constructor(air: Air, hz: number, key: number) {
    this.air = air
    this.hz = Math.min(hz, 0.4 * air.rate)
    this.key = key
    this.tilt = clamp((700 / hz) ** 0.18, 0.7, 1.35)
  }

  render(env: Float32Array, top: number, hits: Hits, mood: Mood, L: Float32Array, R: Float32Array): void {
    const { air, hz } = this
    const { rate, noise } = air
    for (let h = 0; h < hits.n; h++) this.flurry = Math.max(this.flurry, hits.force[h]!)
    this.flurry *= 1 - air.blockEase(0.035)
    const target = Math.max(env[BLOCK - 1]!, this.flurry > 0.02 ? this.flurry : 0)
    const from = this.amp
    const to = from + (target - from) * air.blockEase(target > from ? 0.004 : 0.05 + 0.4 * mood.wet)
    this.amp = to
    const still = Math.abs(this.l1) + Math.abs(this.l2) + Math.abs(this.r1) + Math.abs(this.r2) < 1e-5
    if (to < 1e-4 && from < 1e-4 && top === 0 && still) {
      this.asleep = true
      this.amp = this.l1 = this.l2 = this.r1 = this.r2 = 0
      return
    }
    this.asleep = false

    const e = Math.min(1, to)
    // Grains ring at the pitch of the tooth; wind only leans towards it.
    const q = (26 - 19 * e * e) * (1 + mood.wet)
    const g = Math.tan((Math.PI * hz) / rate)
    const k = 1 / q
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    // Equal loudness whatever the bandwidth, which is what lets it pass from grains to wind without a jump.
    const wind = 0.34 * Math.sqrt((rate * q) / (hz * 3.2)) * k * this.tilt
    const grain = 5.5 * Math.sqrt(q / 20) * this.tilt * Math.min(1, 1200 / hz + 0.45)
    const rare = 1 - clamp((22 + 240 * e * e) / rate, 0, 0.02)
    const nl = air.draft(this.key)
    const nr = air.draft(this.key + 1543)
    const whir = mood.whir
    const step = (to - from) / BLOCK
    let amp = from
    let { l1, l2, r1, r2 } = this
    for (let i = 0; i < BLOCK; i++) {
      amp += step
      const a = amp * (1 - whir) + env[i]! * whir
      const gust = a * a * a * wind
      const drop = a * (1 - 0.75 * a) * grain
      const x = noise[nl + i]!
      const y = noise[nr + i]!
      const xl = x * gust + (Math.abs(x) > rare ? drop * Math.sign(x) : 0)
      const xr = y * gust + (Math.abs(y) > rare ? drop * Math.sign(y) : 0)
      const vl = xl - l2
      const bl = a1 * l1 + a2 * vl
      const ll = l2 + g * bl
      l1 = 2 * bl - l1
      l2 = 2 * ll - l2
      const vr = xr - r2
      const br = a1 * r1 + a2 * vr
      const lr = r2 + g * br
      r1 = 2 * br - r1
      r2 = 2 * lr - r2
      L[i]! += bl
      R[i]! += br
    }
    this.l1 = l1
    this.l2 = l2
    this.r1 = r1
    this.r2 = r2
  }
}
