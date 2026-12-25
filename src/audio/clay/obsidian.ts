import { clamp, smoothstep } from '../../core/math.ts'
import { type Air, BLOCK, SINE } from '../air.ts'
import { type Hits, type Mood, type Voice, chance } from '../voice.ts'

const out = new Float32Array(BLOCK)

/** 黒曜 — struck, never held. From the foot upwards: a falling kick, then skins and wood, then splinters of metal. */
export class ObsidianVoice implements Voice {
  asleep = true
  private readonly air: Air
  private readonly hz: number
  private readonly key: number
  private readonly low: number
  private readonly mid: number
  private readonly high: number
  private readonly tilt: number
  private force = 0
  private pan = 0
  private phaseA = 0
  private phaseB = 0
  private phaseC = 0
  private phaseD = 0
  private fall = 0
  private sag = 0
  private click = 0
  private body = 0
  private bodyRate = 0
  private skin = 0
  private skinRate = 0
  private ring = 0
  private ringRate = 0
  private b1 = 0
  private b2 = 0
  private h1 = 0
  private h2 = 0
  private ghost = 0
  private last = 0
  private mean = 0

  constructor(air: Air, hz: number, key: number) {
    this.air = air
    this.hz = hz
    this.key = key
    this.low = 1 - smoothstep(75, 135, hz)
    this.high = smoothstep(750, 1500, hz)
    this.mid = Math.max(0, 1 - this.low - this.high)
    this.tilt = clamp((300 / hz) ** 0.16, 0.6, 1.2)
  }

  render(env: Float32Array, _top: number, hits: Hits, mood: Mood, L: Float32Array, R: Float32Array): void {
    let from = 0
    for (let h = 0; h <= hits.n; h++) {
      const to = h < hits.n ? hits.at[h]! : BLOCK
      if (!this.asleep && to > from) this.run(from, to, mood, L, R)
      if (h < hits.n) this.hit(hits.force[h]!, hits.span[h]!, hits.seed[h]!, mood.wet)
      from = to
    }
    if (mood.whir > 0) {
      // Past the point where strikes blur into a tone, the relief is simply heard as the waveform it draws.
      const g = 0.4 * mood.whir * this.tilt
      let mean = this.mean
      for (let i = 0; i < BLOCK; i++) {
        mean += (env[i]! - mean) * 0.002
        const x = (env[i]! - mean) * g
        L[i]! += x
        R[i]! += x
      }
      this.mean = mean
    }
  }

  private hit(force: number, span: number, seed: number, wet: number): void {
    const { hz, low } = this
    const fade = (seconds: number): number => Math.exp(-1 / (this.air.rate * seconds * (1 + 0.8 * wet)))
    // Starting over in the middle of a cycle clicks, so what was left of the old one slides to zero underneath.
    // Not added to the ghost of the one before: the last sample already holds that, and in a tone it would double with every strike.
    this.ghost = this.last
    this.asleep = false
    this.force = force
    this.phaseA = this.phaseB = this.phaseC = this.phaseD = 0
    this.fall = this.sag = this.click = this.body = this.skin = this.ring = 1
    const long = clamp(span, 0.01, 1.2)
    const drum = 0.03 + 0.22 * long ** 0.8 * clamp((320 / hz) ** 0.5, 0.35, 1.3)
    this.bodyRate = fade(low * (0.07 + 0.42 * long ** 0.7) + (1 - low) * drum)
    this.skinRate = fade(clamp(0.018 + 0.42 * long, 0.02, 0.3))
    this.ringRate = fade(clamp(0.007 + 0.33 * long, 0.009, 0.45))
    this.pan = low > 0.5 ? 0 : (chance(seed, 3) - 0.5) * 0.7 * (0.4 + this.high)
  }

  private run(from: number, to: number, mood: Mood, L: Float32Array, R: Float32Array): void {
    out.fill(0, from, to)
    const hiss = this.air.draft(this.key)
    if (this.low > 0.01) this.kick(from, to, hiss, mood.heat)
    if (this.mid > 0.01) this.shell(from, to, hiss)
    if (this.high > 0.01) this.splinter(from, to, hiss)
    const loud = 0.54 * this.force * this.tilt
    const ghostRate = Math.exp(-1 / (this.air.rate * 0.0009))
    const gl = Math.min(1, 1 - this.pan)
    const gr = Math.min(1, 1 + this.pan)
    let x = 0
    for (let i = from; i < to; i++) {
      x = out[i]! * loud + this.ghost
      this.ghost *= ghostRate
      L[i]! += x * gl
      R[i]! += x * gr
    }
    this.last = x
    const left = Math.max(this.high < 0.99 ? Math.max(this.body, this.skin * this.mid) : 0, this.high > 0.01 ? this.ring : 0)
    if (left * this.force < 2e-5) {
      this.asleep = true
      this.ghost = this.last = this.b1 = this.b2 = this.h1 = this.h2 = 0
    }
  }

  private kick(from: number, to: number, hiss: number, heat: number): void {
    const { rate, sine, noise } = this.air
    const { low, force } = this
    const fall = Math.exp(-1 / (rate * 0.0095))
    const sag = Math.exp(-1 / (rate * 0.06))
    const click = Math.exp(-1 / (rate * 0.0011))
    const base = clamp(this.hz, 38, 90) / rate
    const drive = 1.4 + 1.3 * force + 2 * heat
    const drop = 5.2 * (0.45 + 0.55 * force)
    let p = this.phaseA
    for (let i = from; i < to; i++) {
      const x = p * SINE
      const j = x | 0
      const k = (sine[j]! + (sine[j + 1]! - sine[j]!) * (x - j)) * this.body * drive
      p += base * (1 + drop * this.fall + 0.85 * this.sag)
      if (p >= 1) p -= 1
      out[i]! += low * (k / Math.sqrt(1 + k * k) + noise[hiss + i]! * this.click * 0.3 * force)
      this.fall *= fall
      this.sag *= sag
      this.click *= click
      if (this.mid <= 0.01) this.body *= this.bodyRate
    }
    this.phaseA = p
  }

  private shell(from: number, to: number, hiss: number): void {
    const { rate, sine, noise } = this.air
    const { hz, mid } = this
    // The noise of a skin sits well above the pitch of its shell.
    const g = Math.tan((Math.PI * clamp(1500 + 2.6 * hz, 1500, 5200)) / rate)
    const k = 1.25
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const fall = Math.exp(-1 / (rate * 0.012))
    const tick = Math.exp(-1 / (rate * 0.0016))
    const step = hz / rate
    // Low shells carry snares; higher ones are wood and hardly rattle.
    const rattle = hz < 420 ? 1.25 : 1.25 * (420 / hz) ** 1.4
    let bend = this.low > 0.01 ? 0.3 : this.fall
    let snap = this.low > 0.01 ? 0.5 : this.click
    for (let i = from; i < to; i++) {
      const n = noise[hiss + i]!
      let x = this.phaseB * SINE
      let j = x | 0
      const a = sine[j]! + (sine[j + 1]! - sine[j]!) * (x - j)
      x = this.phaseC * SINE
      j = x | 0
      const b = sine[j]! + (sine[j + 1]! - sine[j]!) * (x - j)
      const f = step * (1 + 0.5 * bend)
      if ((this.phaseB += f) >= 1) this.phaseB -= 1
      if ((this.phaseC += f * 1.593) >= 1) this.phaseC -= 1
      const v = n - this.b2
      const bp = a1 * this.b1 + a2 * v
      const lp = this.b2 + g * bp
      this.b1 = 2 * bp - this.b1
      this.b2 = 2 * lp - this.b2
      out[i]! += mid * ((a + b * this.body * 0.55) * this.body * 0.62 + n * snap * 0.22 + bp * this.skin * rattle)
      bend *= fall
      snap *= tick
      this.body *= this.bodyRate
      this.skin *= this.skinRate
    }
    if (this.low <= 0.01) {
      this.fall = bend
      this.click = snap
    }
  }

  private splinter(from: number, to: number, hiss: number): void {
    const { rate, sine, noise } = this.air
    const { hz, high } = this
    const g = Math.tan((Math.PI * clamp(4300 + 0.5 * hz, 4300, 8000)) / rate)
    const k = 1.1
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const a3 = g * a2
    // Two pairs of sines bending each other at ratios that never meet: dense and metallic, yet free of aliasing.
    const f = clamp(hz * 1.17, 1500, 3300) / rate
    let { phaseA: pa, phaseB: pb, phaseC: pc, phaseD: pd, h1, h2, ring } = this
    for (let i = from; i < to; i++) {
      let q = pb * SINE
      let j = q | 0
      const mb = sine[j]! + (sine[j + 1]! - sine[j]!) * (q - j)
      q = pd * SINE
      j = q | 0
      const md = sine[j]! + (sine[j + 1]! - sine[j]!) * (q - j)
      q = (pa + 0.34 * mb + 1) * SINE
      const ca = sine[(q | 0) & (SINE - 1)]!
      q = (pc + 0.29 * md + 1) * SINE
      const cc = sine[(q | 0) & (SINE - 1)]!
      if ((pa += f) >= 1) pa -= 1
      if ((pb += f * 1.4831) >= 1) pb -= 1
      if ((pc += f * 1.9307) >= 1) pc -= 1
      if ((pd += f * 2.6612) >= 1) pd -= 1
      const x = ca + cc + noise[hiss + i]! * 0.9
      const v = x - h2
      const bp = a1 * h1 + a2 * v
      const lp = h2 + a2 * h1 + a3 * v
      h1 = 2 * bp - h1
      h2 = 2 * lp - h2
      out[i]! += high * (x - k * bp - lp) * ring * 0.55
      ring *= this.ringRate
    }
    this.phaseA = pa
    this.phaseB = pb
    this.phaseC = pc
    this.phaseD = pd
    this.h1 = h1
    this.h2 = h2
    this.ring = ring
  }
}
