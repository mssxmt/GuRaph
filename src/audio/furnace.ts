import { clamp, smoothstep } from '../core/math.ts'
import { type Air, BLOCK } from './air.ts'

/**
 * Heat: warmth, then teeth, then a burnt circuit. The curves are x/√(1+x²) and sin x, taken through their
 * antiderivatives, which keeps the harmonics they add from folding back; the last stage folds back on purpose.
 */
export class Furnace {
  private readonly rate: number
  private readonly last = new Float64Array(2)
  private readonly low = new Float64Array(2)
  private readonly held = new Float64Array(2)
  private readonly dc = new Float64Array(4)
  private count = 0
  private drive = 1
  private lit = false

  constructor(air: Air) {
    this.rate = air.rate
  }

  process(L: Float32Array, R: Float32Array, heat: number): void {
    const h = clamp(heat, 0, 1.2)
    const drive = 1 + 30 * h ** 2.1
    if (h < 0.012 && this.drive < 1.01) {
      this.lit = false
      return
    }
    const mix = smoothstep(0, 0.22, h)
    const folding = smoothstep(0.5, 0.95, h)
    const burnt = clamp((h - 0.76) / 0.24, 0, 1)
    // Louder by a little, as hot things are, but never by what the drive alone would add.
    const level = (1.02 + 0.55 * h * h) / drive ** 0.56
    const bias = 0.22 * h
    const edge = 0.75 * h
    const from = this.drive
    const step = (drive - from) / BLOCK
    this.drive = drive
    const hold = 1 + 13 * burnt * burnt * (this.rate / 48000)
    const grain = 2 ** (11 - 7.2 * burnt)
    if (!this.lit) {
      // The offset of the bias is there before the first sound is. Filters that start at zero turn it into a thump.
      this.lit = true
      let still = bias / Math.sqrt(1 + bias * bias)
      still += folding * (Math.sin(bias * 1.15) * 0.8 - still) * 0.7
      const held = Math.round(still * grain) / grain
      still += burnt * (held - still)
      this.last.fill(bias)
      this.held.fill(held)
      this.dc.set([still, 0, still, 0])
    }
    let count = this.count
    for (let ch = 0; ch < 2; ch++) {
      const x = ch === 0 ? L : R
      let low = this.low[ch]!
      let last = this.last[ch]!
      let held = this.held[ch]!
      let d0 = this.dc[ch * 2]!
      let d1 = this.dc[ch * 2 + 1]!
      let g = from
      count = this.count
      for (let i = 0; i < BLOCK; i++) {
        g += step
        const dry = x[i]!
        low += (dry - low) * 0.16
        const now = (dry + edge * (dry - low)) * g + bias
        const move = now - last
        let y: number
        if (move > 1e-4 || move < -1e-4) {
          y = (Math.sqrt(1 + now * now) - Math.sqrt(1 + last * last)) / move
          if (folding > 0) {
            const a = now * 1.15
            const b = last * 1.15
            y += folding * ((Math.cos(b) - Math.cos(a)) / (a - b) * 0.8 - y) * 0.7
          }
        } else {
          const at = (now + last) / 2
          y = at / Math.sqrt(1 + at * at)
          if (folding > 0) y += folding * (Math.sin(at * 1.15) * 0.8 - y) * 0.7
        }
        last = now
        if (burnt > 0) {
          if ((count += 1) >= hold) {
            count -= hold
            held = Math.round(y * grain) / grain
          }
          y += burnt * (held - y)
        }
        // The bias that makes even harmonics leaves an offset behind.
        const out = y - d0 + 0.9985 * d1
        d0 = y
        d1 = out
        x[i] = dry + mix * (out * level - dry)
      }
      this.low[ch] = low
      this.last[ch] = last
      this.held[ch] = held
      this.dc[ch * 2] = d0
      this.dc[ch * 2 + 1] = d1
    }
    this.count = count
  }
}
