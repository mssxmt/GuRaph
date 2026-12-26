import { TAU, clamp } from '../../core/math.ts'
import { type Air, BLOCK, SINE, TABLE } from '../air.ts'
import { type Hits, type Mood, type Voice, chance } from '../voice.ts'

const PART = 16

/** COPPER — two strings and the weight under them; the thicker the mark, the wider the filter opens. */
export class CopperVoice implements Voice {
  asleep = true
  private readonly air: Air
  private readonly hz: number
  private readonly key: number
  private readonly table: Float32Array
  private readonly d0: number
  private readonly d1: number
  private readonly sub: number
  private readonly strings: number
  private readonly width: number
  private readonly attack: number
  private readonly loud: number
  private p0: number
  private p1: number
  private ps = 0
  private amp = 0
  private pluck = 0
  private age = 0
  private l1 = 0
  private l2 = 0
  private r1 = 0
  private r2 = 0

  constructor(air: Air, hz: number, key: number) {
    this.air = air
    this.hz = hz
    this.key = key
    this.table = air.saw(hz * 1.01)
    const apart = hz < 90 ? 2.2 : 4.5
    this.d0 = (hz * 2 ** (-apart / 1200)) / air.rate
    this.d1 = (hz * 2 ** (apart / 1200)) / air.rate
    this.p0 = chance(key, 1)
    this.p1 = chance(key, 2)
    this.sub = clamp((190 - hz) / 110, 0, 1)
    this.strings = 0.72 - 0.25 * this.sub
    this.width = clamp((hz - 80) / 200, 0, 0.75)
    this.attack = clamp(0.006 + (hz - 60) / 14000, 0.006, 0.045)
    this.loud = 0.5 * clamp((170 / hz) ** 0.26, 0.42, 1.05)
  }

  render(env: Float32Array, top: number, hits: Hits, mood: Mood, L: Float32Array, R: Float32Array): void {
    const { air, table } = this
    for (let h = 0; h < hits.n; h++) {
      this.pluck = Math.max(this.pluck, hits.force[h]!)
      // The weight has to land the same way every time; two free-running cycles would cancel now and then.
      if (this.amp < 0.02) this.ps = 0
    }
    const target = env[BLOCK - 1]!
    const from = this.amp
    const to = from + (target - from) * air.blockEase(target > from ? this.attack : 0.05 + 0.35 * mood.wet)
    this.amp = to
    this.age = from < 0.01 ? 0 : this.age + BLOCK / air.rate
    if (from < 1e-5 && to < 1e-5 && top === 0) {
      this.asleep = true
      this.amp = 0
      return
    }
    this.asleep = false
    this.pluck *= 1 - air.blockEase(0.11)

    const settled = clamp((this.age - 0.35) / 1.2, 0, 1)
    const sway = 1 + (settled * 3.4 * Math.sin(TAU * (this.age * (5 + chance(this.key, 5)) + chance(this.key, 6)))) / 1731
    const d0 = this.d0 * sway
    const d1 = this.d1 * sway
    const ds = this.hz / air.rate
    const whir = mood.whir
    const { sine, noise } = air
    const side = 0.5 * (1 - this.width)
    const own = 0.5 * (1 + this.width)
    const rosin = air.draft(this.key)
    const k = 0.95 - 0.25 * mood.heat
    let { p0, p1, ps, l1, l2, r1, r2 } = this
    let amp = from
    const step = (to - from) / BLOCK
    for (let q = 0; q < BLOCK; q += PART) {
      const e = Math.min(1.2, amp * (1 - whir) + env[q]! * whir)
      const open = this.hz * 1.3 + e ** 1.7 * (500 + 5.5 * this.hz) * (1 + 0.8 * mood.heat) * (0.55 + 1.5 * this.pluck)
      const g = Math.tan((Math.PI * Math.min(open, 11000)) / air.rate)
      const a1 = 1 / (1 + g * (g + k))
      const a2 = g * a1
      const a3 = g * a2
      for (let i = q; i < q + PART; i++) {
        amp += step
        let x = p0 * TABLE
        let j = x | 0
        const a = table[j]! + (table[j + 1]! - table[j]!) * (x - j)
        x = p1 * TABLE
        j = x | 0
        const b = table[j]! + (table[j + 1]! - table[j]!) * (x - j)
        if ((p0 += d0) >= 1) p0 -= 1
        if ((p1 += d1) >= 1) p1 -= 1
        const grit = noise[rosin + i]! * 0.05
        const vl = own * a + side * b + grit - l2
        const bl = a1 * l1 + a2 * vl
        const ll = l2 + a2 * l1 + a3 * vl
        l1 = 2 * bl - l1
        l2 = 2 * ll - l2
        const vr = own * b + side * a + grit - r2
        const br = a1 * r1 + a2 * vr
        const lr = r2 + a2 * r1 + a3 * vr
        r1 = 2 * br - r1
        r2 = 2 * lr - r2
        x = ps * SINE
        j = x | 0
        const weight = (sine[j]! + (sine[j + 1]! - sine[j]!) * (x - j)) * this.sub * 0.62
        if ((ps += ds) >= 1) ps -= 1
        const e1 = (amp * (1 - whir) + env[i]! * whir) * this.loud
        L[i]! += (ll * this.strings * 1.5 + weight) * e1
        R[i]! += (lr * this.strings * 1.5 + weight) * e1
      }
    }
    this.p0 = p0
    this.p1 = p1
    this.ps = ps
    this.l1 = l1
    this.l2 = l2
    this.r1 = r1
    this.r2 = r2
  }
}
