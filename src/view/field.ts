import { COLS, type Dirty, LAYERS, ROWS } from '../core/contract.ts'

/** One rectangle of texels in one of the two RGBA textures that hold the eight layers. */
export interface Upload {
  /** 0 = layers 0–3, 1 = layers 4–7. */
  set: 0 | 1
  col0: number
  cols: number
  row0: number
  rows: number
}

const ALL_LAYERS = (1 << LAYERS) - 1

export const WHOLE: Dirty = { layers: ALL_LAYERS, col0: 0, cols: COLS, row0: 0, rows: ROWS }

/** Texture rectangles cannot wrap, dirty ones can: cut at the seam and at the border between the two textures. */
export function splitDirty(dirty: Dirty): Upload[] {
  const row0 = Math.max(0, dirty.row0)
  const rows = Math.min(ROWS, dirty.row0 + dirty.rows) - row0
  if (rows <= 0 || dirty.cols <= 0) return []
  const spans: [number, number][] = []
  if (dirty.cols >= COLS) spans.push([0, COLS])
  else {
    const col0 = ((dirty.col0 % COLS) + COLS) % COLS
    const head = Math.min(dirty.cols, COLS - col0)
    spans.push([col0, head])
    if (dirty.cols > head) spans.push([0, dirty.cols - head])
  }
  const out: Upload[] = []
  for (const set of [0, 1] as const) {
    if (((dirty.layers >> (set * 4)) & 0xf) === 0) continue
    for (const [col0, cols] of spans) out.push({ set, col0, cols, row0, rows })
  }
  return out
}

/** Several strokes can land between two frames; one bigger upload is cheaper than many small ones. */
export function unionDirty(a: Dirty, b: Dirty): Dirty {
  const row0 = Math.min(a.row0, b.row0)
  const rows = Math.max(a.row0 + a.rows, b.row0 + b.rows) - row0
  const layers = a.layers | b.layers
  const wraps = (d: Dirty): boolean => d.col0 < 0 || d.col0 + d.cols > COLS
  if (wraps(a) || wraps(b)) return { layers, col0: 0, cols: COLS, row0, rows }
  const col0 = Math.min(a.col0, b.col0)
  return { layers, col0, cols: Math.max(a.col0 + a.cols, b.col0 + b.cols) - col0, row0, rows }
}

const scratch = new Float32Array(ROWS * COLS * 4)

/** Interleaves the four layers of one set for texSubImage3D. The returned view is reused by the next call. */
export function packLayers(field: Float32Array, r: Upload): Float32Array {
  const first = r.set * 4
  let o = 0
  for (let row = r.row0; row < r.row0 + r.rows; row++) {
    const a = (first * ROWS + row) * COLS + r.col0
    const b = a + ROWS * COLS
    const c = b + ROWS * COLS
    const d = c + ROWS * COLS
    for (let i = 0; i < r.cols; i++) {
      scratch[o++] = field[a + i]!
      scratch[o++] = field[b + i]!
      scratch[o++] = field[c + i]!
      scratch[o++] = field[d + i]!
    }
  }
  return scratch.subarray(0, o)
}

/**
 * How far the marks of a wheel run together before the eye, in turns; 1 is all the way round. At audio rate a wheel stands
 * anywhere at all from one frame to the next, and what it threw across the sky jumped about sixty times a second.
 */
export const smearOf = (turnsPerSecond: number): number => Math.min(1, Math.max(0, (Math.abs(turnsPerSecond) / 60 - 0.02) * 4))

/** Whole rows of packed texels, as they look while they fly past: every one becomes the mean of its surroundings. */
export function smear(texels: Float32Array, turns: number): Float32Array {
  const wide = Math.min(COLS, 1 + 2 * Math.round((turns * COLS) / 2))
  if (wide <= 1) return texels
  const row = new Float32Array(COLS)
  const half = wide >> 1
  for (let start = 0; start < texels.length; start += COLS * 4)
    for (let c = start; c < start + 4; c++) {
      let sum = 0
      for (let i = 0; i < COLS; i++) row[i] = texels[c + i * 4]!
      for (let i = -half; i < wide - half; i++) sum += row[(i + COLS) % COLS]!
      for (let i = 0; i < COLS; i++) {
        texels[c + i * 4] = sum / wide
        sum += row[(i + wide - half) % COLS]! - row[(i - half + COLS) % COLS]!
      }
    }
  return texels
}

/** Whether one of these layers holds any clay within the rectangle. */
export function holdsAny(field: Float32Array, layers: readonly number[], dirty: Dirty): boolean {
  const from = Math.max(0, dirty.row0)
  const to = Math.min(ROWS, dirty.row0 + dirty.rows)
  for (const layer of layers) {
    if (((dirty.layers >> layer) & 1) === 0) continue
    for (let row = from; row < to; row++)
      for (let i = 0; i < dirty.cols; i++) if (field[(layer * ROWS + row) * COLS + ((((dirty.col0 + i) % COLS) + COLS) % COLS)]! > 0.02) return true
  }
  return false
}
