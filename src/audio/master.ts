import { clamp } from '../core/math.ts'
import { type Air, BLOCK } from './air.ts'

/** Low enough that peaks between the samples stay under −1 dBFS too. */
const CEILING = 0.855
const PART = 16
const AHEAD = 6
/** Loudness the piece is drawn towards, and by how much of the difference: quiet pieces stay quieter. */
const AIM = 0.085
const PULL = 0.55

/** The last thing before the ears. Leans on the volume slowly, catches peaks early, and never clicks. */
export class Master {
  volume = 1
  level = 0
  /** Off for measuring: the levels of single voices would otherwise all come out alike. */
  leaning = true
  private readonly rate: number
  private readonly delayL = new Float32Array(PART * AHEAD + BLOCK)
  private readonly delayR = new Float32Array(PART * AHEAD + BLOCK)
  private readonly needs = new Float64Array(AHEAD + 1)
  private held = 1
  private lean = 1
  private power = 0
  private gain = 1
  private lowL = 0
  private lowR = 0
  private dcL = 0
  private dcR = 0
  private pdL = 0
  private pdR = 0

  constructor(air: Air) {
    this.rate = air.rate
    this.needs.fill(1)
  }

  process(L: Float32Array, R: Float32Array): void {
    let sum = 0
    for (let i = 0; i < BLOCK; i++) {
      const l = L[i]! - this.pdL + 0.99935 * this.dcL
      const r = R[i]! - this.pdR + 0.99935 * this.dcR
      this.pdL = L[i]!
      this.pdR = R[i]!
      this.dcL = l
      this.dcR = r
      L[i] = l
      R[i] = r
      // The ear hardly weighs what lies below a hundred hertz.
      this.lowL += (l - this.lowL) * 0.012
      this.lowR += (r - this.lowR) * 0.012
      const hl = l - this.lowL * 0.8
      const hr = r - this.lowR * 0.8
      sum += hl * hl + hr * hr
    }
    const now = sum / (2 * BLOCK)
    if (!(now < 1e6)) this.reset(L, R)
    else if (now > 1e-6) this.power += (now - this.power) * (1 - Math.exp(-BLOCK / (this.rate * (now > this.power ? 0.9 : 3.5))))
    const aim = this.leaning && this.power > 1e-7 ? clamp((AIM / Math.sqrt(this.power)) ** PULL, 0.3, 2) : 1
    const lean = this.lean + (aim - this.lean) * (1 - Math.exp(-BLOCK / (this.rate * 1.2)))
    const target = this.volume * lean
    const step = (target - this.gain) / BLOCK
    this.lean = lean

    const { delayL, delayR, needs } = this
    const late = PART * AHEAD
    let g = this.gain
    for (let i = 0; i < BLOCK; i++) {
      g += step
      delayL[late + i] = L[i]! * g
      delayR[late + i] = R[i]! * g
    }
    this.gain = target
    let loudest = 0
    for (let p = 0; p < BLOCK; p += PART) {
      let peak = 0
      for (let i = p; i < p + PART; i++) peak = Math.max(peak, Math.abs(delayL[late + i]!), Math.abs(delayR[late + i]!))
      needs.copyWithin(0, 1)
      needs[AHEAD] = peak > CEILING ? CEILING / peak : 1
      let least = 1
      for (let n = 0; n <= AHEAD; n++) least = Math.min(least, needs[n]!)
      const from = this.held
      const to = least < from ? from + (least - from) * 0.55 : from + (least - from) * (1 - Math.exp(-PART / (this.rate * 0.13)))
      const safe = Math.min(to, needs[1]!)
      const move = (safe - from) / PART
      let h = from
      for (let i = p; i < p + PART; i++) {
        h += move
        L[i] = clamp(delayL[i]! * h, -CEILING, CEILING)
        R[i] = clamp(delayR[i]! * h, -CEILING, CEILING)
        loudest = Math.max(loudest, Math.abs(L[i]!), Math.abs(R[i]!))
      }
      this.held = safe
    }
    delayL.copyWithin(0, BLOCK)
    delayR.copyWithin(0, BLOCK)
    this.level = Math.max(loudest, this.level * Math.exp(-BLOCK / (this.rate * 0.18)))
  }

  /** Should never happen; if it does, one block of silence is better than a dead performance. */
  private reset(L: Float32Array, R: Float32Array): void {
    L.fill(0)
    R.fill(0)
    this.power = 0
    this.dcL = this.dcR = this.pdL = this.pdR = this.lowL = this.lowR = 0
  }
}
