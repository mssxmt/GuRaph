import { CLAYS, COLS, type ClayId, ROWS } from '../core/contract.ts'
import { clamp, frac } from '../core/math.ts'
import type { Lines } from './engrave-image.ts'

/** What a camera sees at one moment, reduced to its lines. The picture goes once around the wall: its left edge is the downbeat. */
export interface Sight extends Lines {
  width: number
  height: number
}

/** The picture leaves this share of the wall free at the foot and at the rim, where relief would be cut off. */
const MARGIN = 0.04

/** Height on the wall for a share of the picture counted from its top, and back. */
export const heightOf = (y: number): number => 1 - MARGIN - y * (1 - 2 * MARGIN)
const depthOf = (v: number): number => (1 - MARGIN - v) / (1 - 2 * MARGIN)

/** Those columns of the wall as `Workshop.expose` wants them. */
export function columnsOf(sight: Sight | null, from: number, n: number): Float32Array {
  const out = new Float32Array(CLAYS * ROWS * n)
  if (!sight) return out
  const { width: w, height: h, lines, clays } = sight
  for (let c = 0; c < n; c++) {
    const x = clamp(frac((from + c + 0.5) / COLS) * w - 0.5, 0, w - 1)
    const [x0, k] = [Math.floor(x), x - Math.floor(x)]
    for (let row = 0; row < ROWS; row++) {
      const y = Math.floor(depthOf((row + 0.5) / ROWS) * h)
      if (y < 0 || y >= h) continue
      const [a, b] = [y * w + x0, y * w + Math.min(w - 1, x0 + 1)]
      const high = lines[a]! * (1 - k) + lines[b]! * k
      const clay = clays[lines[a]! * (1 - k) >= lines[b]! * k ? a : b]!
      if (clay >= 0) out[(clay * ROWS + row) * n + c] = high
    }
  }
  return out
}

/** Something that stands under the comb. */
export interface Crossing {
  clay: ClayId
  v: number
  high: number
}

/** What one column of a wall holds, the clearest first. */
export function crossingsOf(field: Float32Array, column: number, least = 0.2): Crossing[] {
  const found: Crossing[] = []
  for (let clay = 0; clay < CLAYS; clay++) {
    let [high, weight, sum] = [0, 0, 0]
    for (let row = 0; row <= ROWS; row++) {
      const x = row < ROWS ? field[(clay * ROWS + row) * COLS + column]! : 0
      if (x >= least) {
        high = Math.max(high, x)
        weight += x
        sum += x * (row + 0.5)
      } else if (high > 0) {
        found.push({ clay: clay as ClayId, v: sum / weight / ROWS, high })
        high = weight = sum = 0
      }
    }
  }
  return found.toSorted((a, b) => b.high - a.high)
}
