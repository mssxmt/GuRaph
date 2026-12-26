import { clamp } from '../../core/math.ts'
import { type Air, BLOCK, SINE } from '../air.ts'
import { type Hits, type Mood, type Voice, chance } from '../voice.ts'

/** What the current may jump to. Whole ratios stay in tune with the tooth, the others spark. */
const RATIOS = [1, 2, 3, 0.5, 7, 1.414, 4, 5.19, 2.5, 9, 1, 3.732]
const LEAPS = [1, 1, 1, 2, 1, 0.5, 1, 4, 1, 1.5, 1, 1]

/** VOLT — current. It bends itself harder the thicker the mark, and every new mark is wired differently. */
export class VoltVoice implements Voice {
  asleep = true
  private readonly air: Air
  private readonly hz: number
  private readonly key: number
  private readonly tilt: number
  private carrier = 0
  private bender = 0
  private echo = 0
  private amp = 0
  private flash = 0
  private zap = 0
  private zapping = 0
  private ratio = 1
  private leap = 1
  private pan = 0

  constructor(air: Air, hz: number, key: number) {
    this.air = air
    this.hz = hz
    this.key = key
    this.tilt = 0.34 * clamp((300 / hz) ** 0.3, 0.42, 1.15)
    this.wire(key, 0.3)
  }

  render(env: Float32Array, top: number, hits: Hits, mood: Mood, L: Float32Array, R: Float32Array): void {
    if (top === 0 && hits.n === 0 && this.amp < 1e-4 && this.flash < 1e-3) {
      this.asleep = true
      this.amp = this.flash = this.zap = 0
      return
    }
    this.asleep = false
    let from = 0
    for (let h = 0; h <= hits.n; h++) {
      const to = h < hits.n ? hits.at[h]! : BLOCK
      if (to > from) this.run(from, to, env, mood, L, R)
      if (h < hits.n) {
        this.wire(hits.seed[h]! ^ this.key, hits.force[h]!)
        this.flash = Math.max(this.flash, hits.force[h]!)
      }
      from = to
    }
  }

  private wire(seed: number, force: number): void {
    this.ratio = RATIOS[Math.floor(chance(seed, 1) * RATIOS.length)]!
    this.leap = LEAPS[Math.floor(chance(seed, 2) * LEAPS.length)]!
    this.zapping = force > 0.45 && chance(seed, 3) < 0.55 ? 1.5 + 2.5 * chance(seed, 4) : 0
    this.zap = 1
    this.pan = (chance(seed, 5) - 0.5) * 1.5 * clamp((this.hz - 90) / 250, 0, 1)
  }

  private run(from: number, to: number, env: Float32Array, mood: Mood, L: Float32Array, R: Float32Array): void {
    const { rate, sine } = this.air
    const f = (this.hz * this.leap) / rate
    const follow = 1 - Math.exp(-1 / (rate * 0.0007))
    const letGo = 1 - Math.exp(-1 / (rate * (0.003 + 0.12 * mood.wet)))
    const flash = Math.exp(-1 / (rate * 0.014))
    const zap = Math.exp(-1 / (rate * 0.0065))
    // Sidebands reach about (index + 1) · ratio · f; what would not fit under the ceiling is not made.
    const room = Math.max(0, (0.42 * rate - this.hz * this.leap) / (this.hz * this.leap * this.ratio) - 1)
    const most = Math.min(room, 5.5 + 3 * mood.heat) / (Math.PI * 2)
    const gl = Math.min(1, 1 - this.pan) * this.tilt
    const gr = Math.min(1, 1 + this.pan) * this.tilt
    let { carrier, bender, echo, amp } = this
    for (let i = from; i < to; i++) {
      const target = Math.max(env[i]!, this.flash)
      amp += (target - amp) * (target > amp ? follow : letGo)
      const e = amp > 1 ? 1 : amp
      const bent = f * (1 + this.zapping * this.zap)
      let x = (bender + 0.09 * echo * e + 1) * SINE
      let j = x | 0
      echo = sine[j & (SINE - 1)]!
      x = (carrier + (0.12 + e * e) * most * echo + 8) * SINE
      j = x | 0
      const a = sine[j & (SINE - 1)]!
      const y = (a + (sine[(j & (SINE - 1)) + 1]! - a) * (x - j)) * amp
      if ((carrier += bent) >= 1) carrier -= Math.floor(carrier)
      if ((bender += bent * this.ratio) >= 1) bender -= Math.floor(bender)
      this.flash *= flash
      this.zap *= zap
      L[i]! += y * gl
      R[i]! += y * gr
    }
    this.carrier = carrier
    this.bender = bender
    this.echo = echo
    this.amp = amp
  }
}
