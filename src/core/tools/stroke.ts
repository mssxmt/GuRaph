import {
  type At, CLAYS, type ChatterBurst, type ClayId, COLS, type Dirty, type Imprint, type LayOptions, ROWS, type RopePattern,
} from '../contract.ts'
import { clamp, turnDelta } from '../math.ts'
import { NOWHERE, areaOf, cellAt, union, wrapCol } from './area.ts'

/** Columns over which a mark rises. This edge is what the ear hears as the attack. */
const FRONT = 3
const FAINT = 0.004

export interface Nib {
  amount: number
  /** Gaussian half-thickness in rows. */
  sigma: number
  /** Columns until the tail has faded to 5 %. 0 ends the mark as a rounded tip. */
  tail: number
  /** Columns that are as long on the wall as one row. */
  aspect: number
}

export const DEFAULT_WIDTH = 0.02
export const DEFAULT_SIGMA = 1.1

/** Signed columns from one position to another: the short way round, unless a coordinate lies outside 0..1. */
function span(from: number, to: number): number {
  const unwrapped = from < 0 || from >= 1 || to < 0 || to >= 1
  return (unwrapped ? to - from : turnDelta(from, to)) * COLS
}

export function nibOf(options: LayOptions | undefined, isDrop: boolean, aspect: number): Nib {
  const width = Math.max(0, options?.width ?? DEFAULT_WIDTH)
  const tail = clamp(options?.tail ?? (isDrop ? 1 : 0), 0, 1)
  return {
    amount: clamp(options?.amount ?? 0.85, 0, 1),
    sigma: options?.height ? Math.max(0.5, (options.height * ROWS) / 2.355) : DEFAULT_SIGMA,
    tail: tail > 0 ? Math.max(4, width * COLS * tail) : 0,
    aspect,
  }
}

/** A capsule from one point to another, thickest-wins, with a crisp leading edge in reading order. */
export function stroke(field: Float32Array, layer: number, from: At, to: At, nib: Nib): Dirty {
  const total = span(from.u, to.u)
  const pieces = Math.max(1, Math.ceil(Math.abs(total) / (COLS / 4)))
  let dirty = NOWHERE
  for (let i = 0; i < pieces; i++) {
    const t0 = i / pieces
    dirty = union(
      dirty,
      segment(
        field, layer,
        from.u * COLS + total * t0, from.v + (to.v - from.v) * t0,
        total / pieces, (to.v - from.v) / pieces, nib,
      ),
    )
  }
  return dirty
}

function segment(field: Float32Array, layer: number, c0: number, v0: number, dc: number, dv: number, nib: Nib): Dirty {
  const { amount, sigma, tail, aspect } = nib
  const r0 = v0 * ROWS - 0.5
  const dr = dv * ROWS
  const behind = tail > 0 ? tail * 1.7 : 3.4 * sigma * aspect
  const cMin = Math.ceil(c0 + Math.min(0, dc) - FRONT)
  const cMax = Math.min(cMin + COLS - 1, Math.floor(c0 + Math.max(0, dc) + behind))
  const rMin = Math.max(0, Math.ceil(r0 + Math.min(0, dr) - 3.4 * sigma))
  const rMax = Math.min(ROWS - 1, Math.floor(r0 + Math.max(0, dr) + 3.4 * sigma))
  if (rMax < rMin || amount <= 0) return NOWHERE

  const ax = dc / aspect
  const len2 = ax * ax + dr * dr
  for (let r = rMin; r <= rMax; r++) {
    const y = r - r0
    for (let c = cMin; c <= cMax; c++) {
      const x = c - c0
      const t = len2 > 1e-9 ? clamp(((x / aspect) * ax + y * dr) / len2, 0, 1) : 0
      const ex = x - dc * t
      const ey = y - dr * t
      const along = ex < 0
        ? Math.max(0, 1 + ex / FRONT)
        : tail > 0 ? Math.exp((-3 * ex) / tail) : Math.exp(-0.5 * (ex / (aspect * sigma)) ** 2)
      const value = amount * along * Math.exp(-0.5 * (ey / sigma) ** 2)
      if (value < FAINT) continue
      const at = cellAt(layer, r, wrapCol(c))
      if (value > field[at]!) field[at] = value
    }
  }
  return areaOf(1 << layer, cMin, cMax, rMin, rMax)
}

/** Euclid's rhythm: pulses as evenly as steps allow, the first one on the downbeat. */
export function euclid(pulses: number, steps: number, rotate = 0): number[] {
  const n = clamp(Math.round(steps), 1, 128)
  const k = clamp(Math.round(pulses), 0, n)
  const hits: number[] = []
  for (let i = 0; i < k; i++) hits.push((((Math.floor((i * n) / k) + Math.round(rotate)) % n) + n) % n)
  return hits.sort((a, b) => a - b)
}

export function rope(
  field: Float32Array, clay: ClayId, v: number, pattern: RopePattern, options: LayOptions | undefined, aspect: number,
): Dirty {
  const steps = clamp(Math.round(pattern.steps), 1, 128)
  const accent = clamp(pattern.accent ?? 0.35, 0, 1)
  const width = options?.width ?? Math.min(0.55 / steps, 0.05)
  let dirty = NOWHERE
  euclid(pattern.pulses, steps, pattern.rotate).forEach((step, i) => {
    // The golden ratio keeps accents from falling into a period of their own.
    const twist = step === 0 ? 0 : (i * 0.6180339887) % 1
    const nib = nibOf({ ...options, width: width * (1 - 0.5 * accent * twist) }, true, aspect)
    nib.amount *= 1 - 0.7 * accent * twist
    const at = { u: step / steps, v }
    dirty = union(dirty, stroke(field, clay, at, at, nib))
  })
  return dirty
}

export function chatter(
  field: Float32Array, clay: ClayId, start: At, burst: ChatterBurst, options: LayOptions | undefined, aspect: number,
): Dirty {
  const count = clamp(Math.round(burst.count), 1, 128)
  const ratio = clamp(burst.ratio ?? 0.88, 0.4, 2.5)
  const length = clamp(burst.length, 0.001, 1)
  const first = Math.abs(ratio - 1) < 1e-3 ? length / count : (length * (1 - ratio)) / (1 - ratio ** count)
  let dirty = NOWHERE
  let u = start.u
  let gap = first
  for (let i = 0; i < count; i++) {
    const progress = count > 1 ? i / (count - 1) : 0
    const nib = nibOf({ ...options, width: Math.min(options?.width ?? 0.012, gap * 0.6) }, true, aspect)
    nib.amount *= 1 - 0.35 * progress
    const at = { u: u - Math.floor(u), v: clamp(start.v + (burst.climb ?? 0) * progress, 0, 1) }
    dirty = union(dirty, stroke(field, clay, at, at, nib))
    u += gap
    gap *= ratio
  }
  return dirty
}

/** Thickest-wins when shrinking, so that thin marks survive; linear when stretching. */
export function imprint(field: Float32Array, clay: ClayId, image: Imprint): Dirty {
  const { data, cols, rows } = image
  if (cols < 1 || rows < 1 || data.length < cols * rows) return NOWHERE
  const area = image.area ?? { u0: 0, u1: 1, v0: 0, v1: 1 }
  const width = clamp(area.u1 - area.u0, 0, 1) * COLS
  const rowMin = Math.round(clamp(Math.min(area.v0, area.v1), 0, 1) * ROWS)
  const rowMax = Math.round(clamp(Math.max(area.v0, area.v1), 0, 1) * ROWS) - 1
  const c0 = Math.round(area.u0 * COLS)
  const nCols = Math.max(1, Math.round(width))
  const nRows = rowMax - rowMin + 1
  if (nRows < 1) return NOWHERE
  const replace = image.mode === 'replace'
  const stepX = cols / nCols
  const stepY = rows / nRows
  for (let r = 0; r < nRows; r++)
    for (let c = 0; c < nCols; c++) {
      const value = clamp(sampleBox(data, cols, rows, c * stepX, r * stepY, stepX, stepY), 0, 1)
      const at = cellAt(clay, rowMin + r, wrapCol(c0 + c))
      if (replace || value > field[at]!) field[at] = value
    }
  return areaOf(1 << clay, c0, c0 + nCols - 1, rowMin, rowMax)
}

export function expose(field: Float32Array, col: number, cols: number, data: Float32Array): Dirty {
  const n = Math.min(COLS, cols)
  for (let clay = 0; clay < CLAYS; clay++)
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < n; c++) field[cellAt(clay, r, wrapCol(col + c))] = clamp(finite(data[(clay * ROWS + r) * cols + c]!), 0, 1)
  return areaOf((1 << CLAYS) - 1, col, col + n - 1, 0, ROWS - 1)
}

function sampleBox(data: Float32Array, cols: number, rows: number, x: number, y: number, w: number, h: number): number {
  if (w <= 1 && h <= 1) {
    const fx = clamp(x + w / 2 - 0.5, 0, cols - 1)
    const fy = clamp(y + h / 2 - 0.5, 0, rows - 1)
    const x0 = Math.floor(fx), y0 = Math.floor(fy)
    const x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1)
    const tx = fx - x0, ty = fy - y0
    const top = finite(data[y0 * cols + x0]!) * (1 - tx) + finite(data[y0 * cols + x1]!) * tx
    const bottom = finite(data[y1 * cols + x0]!) * (1 - tx) + finite(data[y1 * cols + x1]!) * tx
    return top * (1 - ty) + bottom * ty
  }
  let peak = 0
  const xEnd = Math.min(cols, Math.max(Math.floor(x) + 1, Math.ceil(x + w - 1e-6)))
  const yEnd = Math.min(rows, Math.max(Math.floor(y) + 1, Math.ceil(y + h - 1e-6)))
  for (let j = Math.floor(y); j < yEnd; j++)
    for (let i = Math.floor(x); i < xEnd; i++) peak = Math.max(peak, finite(data[j * cols + i]!))
  return peak
}

const finite = (x: number): number => (Number.isFinite(x) ? x : 0)
