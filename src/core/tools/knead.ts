import { type At, COLS, type Dirty, GOLD, LAYERS, PRESS, ROWS } from '../contract.ts'
import { clamp } from '../math.ts'
import type { Teeth } from '../pitch.ts'
import { createRng, pick } from '../rng.ts'
import { NOWHERE, areaOf, cellAt, layersInUse, union, wrapCol } from './area.ts'

const SIZE = ROWS * COLS

/**
 * One grab of the skin, from press to release.
 *
 * It accumulates where every cell came from and always resamples the relief as it was when grabbed.
 * Resampling the already warped relief on every pointer move was rejected: thirty moves of one drag
 * blur the leading edges away, and with them the attacks.
 */
export class Grab {
  private readonly source: Float32Array
  private readonly layers: number
  private readonly fromCol = new Float32Array(SIZE)
  private readonly fromRow = new Float32Array(SIZE)
  private readonly field: Float32Array

  constructor(field: Float32Array) {
    this.field = field
    this.source = field.slice()
    this.layers = layersInUse(field)
  }

  push(at: At, du: number, dv: number, radius: number, aspect: number): Dirty {
    const radiusRows = Math.max(2, radius * ROWS)
    const moveCols = du * COLS
    const moveRows = dv * ROWS
    const distance = Math.hypot(moveCols / aspect, moveRows)
    if (this.layers === 0 || distance < 1e-4) return NOWHERE
    // The warp folds over itself when one step is long compared to the brush.
    const steps = clamp(Math.ceil(distance / (radiusRows * 0.3)), 1, 64)
    let dirty = NOWHERE
    for (let i = 0; i < steps; i++) {
      const t = i / steps
      const area = this.step(
        at.u * COLS + moveCols * t, at.v * ROWS - 0.5 + moveRows * t, moveCols / steps, moveRows / steps, radiusRows, aspect,
      )
      dirty = union(dirty, area)
    }
    this.resample(dirty)
    return dirty
  }

  private step(c0: number, r0: number, mc: number, mr: number, radiusRows: number, aspect: number): Dirty {
    const radiusCols = Math.min(COLS / 2 - 1, radiusRows * aspect)
    const cMin = Math.ceil(c0 - radiusCols)
    const cMax = Math.floor(c0 + radiusCols)
    const rMin = Math.max(0, Math.ceil(r0 - radiusRows))
    const rMax = Math.min(ROWS - 1, Math.floor(r0 + radiusRows))
    if (rMax < rMin) return NOWHERE
    const n = cMax - cMin + 1
    const nextCol = new Float32Array(n * (rMax - rMin + 1))
    const nextRow = new Float32Array(nextCol.length)
    const m2 = ((mc / aspect) ** 2 + mr ** 2) / radiusRows ** 2
    for (let r = rMin, o = 0; r <= rMax; r++) {
      const dy = (r - r0) / radiusRows
      for (let c = cMin; c <= cMax; c++, o++) {
        const dx = (c - c0) / radiusCols
        const room = Math.max(0, 1 - dx * dx - dy * dy)
        const w = (room / (room + m2)) ** 2 * Math.min(1, room * 4)
        const sc = -w * mc
        const sr = -w * mr
        nextCol[o] = sc + bilinear(this.fromCol, c + sc, r + sr)
        nextRow[o] = sr + bilinear(this.fromRow, c + sc, r + sr)
      }
    }
    for (let r = rMin, o = 0; r <= rMax; r++)
      for (let c = cMin; c <= cMax; c++, o++) {
        const i = r * COLS + wrapCol(c)
        this.fromCol[i] = nextCol[o]!
        this.fromRow[i] = nextRow[o]!
      }
    return areaOf(this.layers, cMin, cMax, rMin, rMax)
  }

  private resample(d: Dirty): void {
    for (let l = 0; l < LAYERS; l++) {
      if (!(this.layers & (1 << l))) continue
      for (let r = d.row0; r < d.row0 + d.rows; r++)
        for (let k = 0; k < d.cols; k++) {
          const c = wrapCol(d.col0 + k)
          const i = r * COLS + c
          const dc = this.fromCol[i]!
          const dr = this.fromRow[i]!
          this.field[l * SIZE + i] = dc === 0 && dr === 0 ? this.source[l * SIZE + i]! : cubic(this.source, l, c + dc, r + dr)
        }
    }
  }
}

function bilinear(plane: Float32Array, c: number, r: number): number {
  const rr = clamp(r, 0, ROWS - 1)
  const r0 = Math.min(ROWS - 2, Math.floor(rr))
  const c0 = Math.floor(c)
  const tr = rr - r0
  const tc = c - c0
  const a = r0 * COLS
  const x0 = wrapCol(c0)
  const x1 = wrapCol(c0 + 1)
  return (
    (plane[a + x0]! * (1 - tc) + plane[a + x1]! * tc) * (1 - tr) +
    (plane[a + COLS + x0]! * (1 - tc) + plane[a + COLS + x1]! * tc) * tr
  )
}

const catmull = (a: number, b: number, c: number, d: number, t: number): number =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))

function cubic(field: Float32Array, layer: number, c: number, r: number): number {
  if (r < -0.5 || r > ROWS - 0.5) return 0
  const c0 = Math.floor(c)
  const r0 = Math.floor(r)
  const tc = c - c0
  const tr = r - r0
  const x0 = wrapCol(c0 - 1), x1 = wrapCol(c0), x2 = wrapCol(c0 + 1), x3 = wrapCol(c0 + 2)
  let v0 = 0, v1 = 0, v2 = 0, v3 = 0
  for (let j = 0; j < 4; j++) {
    const row = r0 - 1 + j
    const base = cellAt(layer, clamp(row, 0, ROWS - 1), 0)
    const v = catmull(field[base + x0]!, field[base + x1]!, field[base + x2]!, field[base + x3]!, tc)
    if (j === 0) v0 = v
    else if (j === 1) v1 = v
    else if (j === 2) v2 = v
    else v3 = v
  }
  const value = catmull(v0, v1, v2, v3, tr)
  return value < 0.004 ? 0 : value > 1 ? 1 : value
}

/** Clays that carry melody. Drums and dust keep their register when a loop is varied; moving a kick up a fifth just loses it. */
const PITCHED = [true, true, true, false, false, true, false, false]

/** Stretch to half, lay the second sheet on top as a variation of the first: the baker's map, once. */
export function fold(field: Float32Array, teeth: Teeth, seed: number): Dirty {
  const rng = createRng(seed)
  const layers = layersInUse(field)
  if (!layers) return NOWHERE
  const half = COLS / 2
  const steps = pick(rng, [-3, -2, -1, 1, 2, 2, 3, 4])
  const melodic = pick(rng, ['shift', 'shift', 'shift+turn', 'turn', 'retrograde'] as const)
  const rhythmic = pick(rng, ['turn', 'thin', 'turn+thin', 'thin'] as const)
  const turn = pick(rng, [1, 2, 3, 5, 6]) * (half / 8)
  const sheet = new Float32Array(ROWS * half)
  const second = new Float32Array(ROWS * half)

  for (let l = 0; l < LAYERS; l++) {
    if (!(layers & (1 << l))) continue
    for (let r = 0; r < ROWS; r++) {
      const base = cellAt(l, r, 0)
      for (let c = 0; c < half; c++) sheet[r * half + c] = Math.max(field[base + 2 * c]!, field[base + 2 * c + 1]!)
    }
    second.set(sheet)
    if (l !== GOLD && l !== PRESS) {
      const how = PITCHED[l] ? melodic : rhythmic
      if (how.includes('shift')) shiftTeeth(sheet, second, half, teeth, steps)
      if (how.includes('turn')) rotate(second, half, turn)
      if (how === 'retrograde') reverseOrder(second, half)
      if (how.includes('thin')) thin(second, half, rng)
    }
    for (let r = 0; r < ROWS; r++) {
      const base = cellAt(l, r, 0)
      for (let c = 0; c < half; c++) {
        field[base + c] = sheet[r * half + c]!
        field[base + half + c] = second[r * half + c]!
      }
    }
  }
  return { layers, col0: 0, cols: COLS, row0: 0, rows: ROWS }
}

function shiftTeeth(from: Float32Array, to: Float32Array, width: number, teeth: Teeth, steps: number): void {
  to.fill(0)
  if (teeth.n === 0) return
  const rowOf = (i: number): number => teeth.v[i]! * ROWS - 0.5
  let tooth = 0
  for (let r = 0; r < ROWS; r++) {
    while (tooth < teeth.n - 1 && Math.abs(rowOf(tooth + 1) - r) <= Math.abs(rowOf(tooth) - r)) tooth++
    // Notes that would leave the wall turn back an equal distance instead of falling silent.
    const target = tooth + steps < 0 || tooth + steps >= teeth.n ? tooth - steps : tooth + steps
    if (target < 0 || target >= teeth.n) continue
    const row = Math.round(r + rowOf(target) - rowOf(tooth))
    if (row < 0 || row >= ROWS) continue
    for (let c = 0; c < width; c++) to[row * width + c] = Math.max(to[row * width + c]!, from[r * width + c]!)
  }
}

function rotate(sheet: Float32Array, width: number, by: number): void {
  for (let r = 0; r < ROWS; r++) {
    const row = sheet.slice(r * width, (r + 1) * width)
    for (let c = 0; c < width; c++) sheet[r * width + ((c + by) % width)] = row[c]!
  }
}

/** Plays the sixteenths of the sheet backwards but each of them forwards, so that attacks stay attacks. */
function reverseOrder(sheet: Float32Array, width: number): void {
  const slots = 16
  const size = width / slots
  for (let r = 0; r < ROWS; r++) {
    const row = sheet.slice(r * width, (r + 1) * width)
    for (let s = 0; s < slots; s++) sheet.set(row.subarray((slots - 1 - s) * size, (slots - s) * size), r * width + s * size)
  }
}

function thin(sheet: Float32Array, width: number, rng: () => number): void {
  const slots = 16
  const bands = 8
  const keep = new Float32Array(slots * bands).map((_, i) => (i % slots === 0 || rng() > 0.4 ? 1 : 0))
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < width; c++)
      sheet[r * width + c]! *= keep[Math.floor((r * bands) / ROWS) * slots + Math.floor((c * slots) / width)]!
}
