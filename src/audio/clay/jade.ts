import { TAU, clamp } from '../../core/math.ts'
import { type Air, BLOCK, TABLE } from '../air.ts'
import { type Hits, type Mood, type Voice, chance } from '../voice.ts'

const cents = (c: number): number => 2 ** (c / 1200)

/** HALO — three singers a hair apart, and their breath. They never start or stop at once. */
export class JadeVoice implements Voice {
  asleep = true
  private readonly air: Air
  private readonly hz: number
  private readonly table: Float32Array
  private readonly steps: [number, number, number]
  private readonly phases: [number, number, number]
  private readonly key: number
  private readonly attack: number
  private readonly loud: number
  private readonly width: number
  private readonly g: number
  private readonly k: number
  private amp = 0
  private push = 0
  private age = 0
  private l1 = 0
  private l2 = 0
  private r1 = 0
  private r2 = 0

  constructor(air: Air, hz: number, key: number) {
    this.air = air
    this.hz = hz
    this.key = key
    this.table = air.reed(hz * 1.02)
    const apart = hz < 110 ? 3.5 : 6.5
    const at = (c: number, salt: number): number => (hz * cents(c + 3 * (chance(key, salt) - 0.5))) / air.rate
    this.steps = [at(-apart, 1), at(apart * 0.9, 2), at(0, 3)]
    this.phases = [chance(key, 4), chance(key, 5), chance(key, 6)]
    this.attack = clamp(0.2 * (200 / hz) ** 0.35, 0.07, 0.3)
    this.loud = 0.62 * clamp((260 / hz) ** 0.36, 0.32, 1.1)
    this.width = clamp((hz - 60) / 160, 0, 1)
    this.g = Math.tan((Math.PI * Math.min(hz * 2, 0.4 * air.rate)) / air.rate)
    this.k = 1 / 9
  }

  render(env: Float32Array, top: number, hits: Hits, mood: Mood, L: Float32Array, R: Float32Array): void {
    const { air, table } = this
    for (let h = 0; h < hits.n; h++) this.push = Math.max(this.push, hits.force[h]!)
    // A short mark would be over before a slow breath has begun; its attack carries on for a moment.
    this.push *= 1 - air.blockEase(0.07)
    const target = Math.max(env[BLOCK - 1]!, this.push > 0.01 ? this.push : 0)
    const rising = target > this.amp
    const from = this.amp
    const to = from + (target - from) * air.blockEase(rising ? this.attack : 0.22 + 1.5 * mood.wet)
    this.amp = to
    this.age = from < 0.01 ? 0 : this.age + BLOCK / air.rate
    if (from < 1e-5 && to < 1e-5 && top === 0) {
      this.asleep = true
      this.amp = 0
      return
    }
    this.asleep = false

    const settled = clamp((this.age - 0.5) / 1.5, 0, 1)
    const wobble = (rate: number, salt: number): number => Math.sin(TAU * (this.age * rate + chance(this.key, salt)))
    const sway = (4 * settled * wobble(4.6 + chance(this.key, 9), 10) + 3 * wobble(0.19, 11)) / 1731
    const [s0, s1, s2] = this.steps
    const d0 = s0 * (1 + sway)
    const d1 = s1 * (1 + sway * 0.8)
    const d2 = s2 * (1 + sway * 0.6)
    let [p0, p1, p2] = this.phases
    const whir = mood.whir
    const loud = this.loud * (1 - 0.35 * whir)
    const step = (to - from) / BLOCK
    let amp = from
    const w = this.width
    const own = 0.62
    const cross = 0.62 * (1 - w)
    const mid = 0.5
    const n0 = air.draft(this.key)
    const n1 = air.draft(this.key + 977)
    const { g, k } = this
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const breath = 0.15 * k * Math.sqrt(air.rate / Math.max(60, this.hz))
    let { l1, l2, r1, r2 } = this
    for (let i = 0; i < BLOCK; i++) {
      amp += step
      let x = p0 * TABLE
      let j = x | 0
      const a = table[j]! + (table[j + 1]! - table[j]!) * (x - j)
      x = p1 * TABLE
      j = x | 0
      const b = table[j]! + (table[j + 1]! - table[j]!) * (x - j)
      x = p2 * TABLE
      j = x | 0
      const c = table[j]! + (table[j + 1]! - table[j]!) * (x - j)
      if ((p0 += d0) >= 1) p0 -= 1
      if ((p1 += d1) >= 1) p1 -= 1
      if ((p2 += d2) >= 1) p2 -= 1
      const v0l = air.noise[n0 + i]! - l2
      const bl = a1 * l1 + a2 * v0l
      const ll = l2 + g * bl
      l1 = 2 * bl - l1
      l2 = 2 * ll - l2
      const v0r = air.noise[n1 + i]! - r2
      const br = a1 * r1 + a2 * v0r
      const lr = r2 + g * br
      r1 = 2 * br - r1
      r2 = 2 * lr - r2
      const e = (amp * (1 - whir) + env[i]! * whir * 1.4) * loud
      L[i]! += (own * a + cross * b + mid * c + breath * bl) * e
      R[i]! += (own * b + cross * a + mid * c + breath * br) * e
    }
    this.phases[0] = p0
    this.phases[1] = p1
    this.phases[2] = p2
    this.l1 = l1
    this.l2 = l2
    this.r1 = r1
    this.r2 = r2
  }
}

/** The mouth all singers of one vessel share: vowels that change more slowly than one can follow. */
export class Throat {
  private readonly air: Air
  private readonly key: number
  private readonly state = new Float64Array(12)
  private time = 0

  constructor(air: Air, key: number) {
    this.air = air
    this.key = key
  }

  /** Adds the voiced sound of l and r to L and R. */
  render(l: Float32Array, r: Float32Array, heat: number, L: Float32Array, R: Float32Array): void {
    this.time += BLOCK / this.air.rate
    const drift = (rate: number, salt: number): number => 0.5 + 0.5 * Math.sin(TAU * (this.time * rate + chance(this.key, salt)))
    const open = drift(0.043, 1)
    const front = drift(0.031, 2)
    const plain = 0.5
    for (let i = 0; i < BLOCK; i++) {
      L[i]! += l[i]! * plain
      R[i]! += r[i]! * plain
    }
    this.formant(0, 290 + 480 * open, 5, 1.25, l, r, L, R)
    this.formant(4, 760 + 1250 * front + 250 * heat, 7, 0.95, l, r, L, R)
    this.formant(8, 2500 + 500 * open, 8, 0.75 + heat, l, r, L, R)
  }

  private formant(
    at: number, hz: number, q: number, gain: number, l: Float32Array, r: Float32Array, L: Float32Array, R: Float32Array,
  ): void {
    const g = Math.tan((Math.PI * hz) / this.air.rate)
    const k = 1 / q
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const out = gain * k
    const s = this.state
    let l1 = s[at]!
    let l2 = s[at + 1]!
    let r1 = s[at + 2]!
    let r2 = s[at + 3]!
    for (let i = 0; i < BLOCK; i++) {
      const bl = a1 * l1 + a2 * (l[i]! - l2)
      const ll = l2 + g * bl
      l1 = 2 * bl - l1
      l2 = 2 * ll - l2
      const br = a1 * r1 + a2 * (r[i]! - r2)
      const lr = r2 + g * br
      r1 = 2 * br - r1
      r2 = 2 * lr - r2
      L[i]! += bl * out
      R[i]! += br * out
    }
    s[at] = l1
    s[at + 1] = l2
    s[at + 2] = r1
    s[at + 3] = r2
  }
}
