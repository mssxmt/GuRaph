import { CLAYS, CLAY_SPECS, COLS, COMB_ANGLE, GOLD, PRESS, ROWS, type Vessel } from '../core/contract.ts'
import { RELIEF_CLAY, RELIEF_PRESS, columnAt } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'
import type { Teeth } from '../core/pitch.ts'

/** Seconds a needle keeps glowing after the mark has left it. */
const AFTERGLOW = 0.32
const GOLD_LIGHT = [1, 0.72, 0.3] as const

/**
 * What the needles of one comb feel. The picture must agree with the ear, so this reads the same field at the same
 * column as the sound does, and sweeps every column that passed since the last frame: a nick is narrower than a frame.
 */
export class Needles {
  readonly teeth: Teeth
  /** Glow of each needle, 0..1, rising at once and fading slowly. */
  readonly energy: Float32Array
  /** Linear RGB per needle. */
  readonly color: Float32Array
  /** How far the wall stands out under each needle, world units. */
  readonly relief: Float32Array
  /** Strike strength in this frame only: feeds sparks and arcs. */
  readonly strike: Float32Array
  private last = NaN

  constructor(teeth: Teeth) {
    this.teeth = teeth
    this.energy = new Float32Array(teeth.n)
    this.color = new Float32Array(teeth.n * 3).fill(1)
    this.relief = new Float32Array(teeth.n)
    this.strike = new Float32Array(teeth.n)
  }

  step(vessel: Vessel, twist: number, phase: number, dt: number): void {
    const { field } = vessel
    const { teeth, energy, color, relief, strike } = this
    const moved = Number.isNaN(this.last) ? 0 : Math.abs(phase - this.last)
    const sweep = clamp(Math.ceil(moved * COLS), 1, COLS)
    const direction = phase >= this.last ? 1 : -1
    this.last = phase
    const fade = Math.exp(-dt / AFTERGLOW)
    for (let i = 0; i < teeth.n; i++) {
      const v = teeth.v[i]!
      const row = clamp(Math.round(v * ROWS - 0.5), 0, ROWS - 1)
      const now = Math.floor(columnAt(COMB_ANGLE, v, twist, phase) * COLS)
      let peak = 0
      let red = 0
      let green = 0
      let blue = 0
      let sum = 0
      for (let layer = 0; layer <= GOLD; layer++) {
        const base = (layer * ROWS + row) * COLS
        let best = 0
        for (let k = 0; k < sweep; k++) {
          const a = field[base + ((now - k * direction + COLS * 2) % COLS)]!
          if (a > best) best = a
        }
        if (best <= 0.02) continue
        const light = layer < CLAYS ? CLAY_SPECS[layer]!.light : GOLD_LIGHT
        const weight = layer === GOLD ? best * 0.4 : best
        red += light[0] * weight
        green += light[1] * weight
        blue += light[2] * weight
        sum += weight
        peak = Math.max(peak, weight)
      }
      let bump = 0
      for (let layer = 0; layer < CLAYS; layer++) bump = Math.max(bump, field[(layer * ROWS + row) * COLS + (now % COLS)]!)
      relief[i] = bump * RELIEF_CLAY + field[(PRESS * ROWS + row) * COLS + (now % COLS)]! * RELIEF_PRESS
      const before = energy[i]! * fade
      strike[i] = Math.max(0, peak - before)
      if (peak >= before) {
        energy[i] = peak
        if (sum > 0) {
          color[i * 3] = red / sum
          color[i * 3 + 1] = green / sum
          color[i * 3 + 2] = blue / sum
        }
      } else energy[i] = before
    }
  }
}
