import { COLS, type Dirty, LAYERS, ROWS } from '../contract.ts'

export const EVERY_LAYER = (1 << LAYERS) - 1
export const cellAt = (layer: number, row: number, col: number): number => (layer * ROWS + row) * COLS + col
export const wrapCol = (c: number): number => ((c % COLS) + COLS) % COLS

export const NOWHERE: Dirty = { layers: 0, col0: 0, cols: 0, row0: 0, rows: 0 }
export const wholeWall = (layers = EVERY_LAYER): Dirty => ({ layers, col0: 0, cols: COLS, row0: 0, rows: ROWS })
export const isNowhere = (d: Dirty): boolean => d.layers === 0 || d.cols <= 0 || d.rows <= 0

/** Inclusive integer bounds; columns may run past either end of the loop. */
export function areaOf(layers: number, colMin: number, colMax: number, rowMin: number, rowMax: number): Dirty {
  const row0 = Math.max(0, rowMin)
  const rows = Math.min(ROWS - 1, rowMax) - row0 + 1
  const cols = Math.min(COLS, colMax - colMin + 1)
  if (rows <= 0 || cols <= 0 || layers === 0) return NOWHERE
  return { layers, col0: cols === COLS ? 0 : wrapCol(colMin), cols, row0, rows }
}

export function union(a: Dirty, b: Dirty): Dirty {
  if (isNowhere(a)) return b
  if (isNowhere(b)) return a
  const row0 = Math.min(a.row0, b.row0)
  const rows = Math.max(a.row0 + a.rows, b.row0 + b.rows) - row0
  const fromA = Math.max(a.cols, wrapCol(b.col0 - a.col0) + b.cols)
  const fromB = Math.max(b.cols, wrapCol(a.col0 - b.col0) + a.cols)
  const cols = Math.min(fromA, fromB)
  const layers = a.layers | b.layers
  if (cols >= COLS) return { layers, col0: 0, cols: COLS, row0, rows }
  return { layers, col0: fromA <= fromB ? a.col0 : b.col0, cols, row0, rows }
}

/** Layers that hold anything at all. */
export function layersInUse(field: Float32Array): number {
  let mask = 0
  const size = ROWS * COLS
  for (let l = 0; l < LAYERS; l++) {
    const end = (l + 1) * size
    for (let i = l * size; i < end; i++)
      if (field[i]! > 0) {
        mask |= 1 << l
        break
      }
  }
  return mask
}
