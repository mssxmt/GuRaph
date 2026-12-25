import { type At, COLS, type Dirty, LAYERS, ROWS } from '../contract.ts'
import { clamp } from '../math.ts'
import { NOWHERE, areaOf, cellAt, layersInUse, wrapCol } from './area.ts'

const falloff = (d2: number): number => (d2 >= 1 ? 0 : (1 - d2) ** 2)

interface Reach {
  c0: number
  r0: number
  radiusRows: number
  radiusCols: number
  cMin: number
  cMax: number
  rMin: number
  rMax: number
}

function reachOf(at: At, radius: number, aspect: number): Reach {
  const radiusRows = Math.max(1.5, radius * ROWS)
  const radiusCols = Math.min(COLS / 2 - 1, radiusRows * aspect)
  const c0 = at.u * COLS
  const r0 = at.v * ROWS - 0.5
  return {
    c0, r0, radiusRows, radiusCols,
    cMin: Math.ceil(c0 - radiusCols), cMax: Math.floor(c0 + radiusCols),
    rMin: Math.max(0, Math.ceil(r0 - radiusRows)), rMax: Math.min(ROWS - 1, Math.floor(r0 + radiusRows)),
  }
}

/**
 * Wet fingers drag relief along the turn. The blur is a root mean square, not an average:
 * an average would make a lone drop vanish after a few strokes instead of spreading into a ring.
 */
export function smooth(field: Float32Array, at: At, radius: number, amount: number, aspect: number): Dirty {
  const k = reachOf(at, radius, aspect)
  const strength = clamp(amount, 0, 1)
  if (k.rMax < k.rMin || strength === 0) return NOWHERE
  const half = Math.round(clamp(k.radiusCols * 0.7, 4, 60))
  const n = k.cMax - k.cMin + 1
  const line = new Float32Array(n)
  let layers = 0
  const inUse = layersInUse(field)
  for (let l = 0; l < LAYERS; l++) {
    if (!(inUse & (1 << l))) continue
    for (let r = k.rMin; r <= k.rMax; r++) {
      const base = cellAt(l, r, 0)
      let sum = 0
      for (let c = k.cMin - half; c <= k.cMin + half; c++) sum += field[base + wrapCol(c)]! ** 2
      let any = sum > 0
      for (let i = 0; i < n; i++) {
        line[i] = Math.sqrt(Math.max(0, sum) / (2 * half + 1))
        const enter = field[base + wrapCol(k.cMin + i + half + 1)]!
        const leave = field[base + wrapCol(k.cMin + i - half)]!
        if (enter > 0) any = true
        sum += enter * enter - leave * leave
      }
      if (!any) continue
      layers |= 1 << l
      const dy = (r - k.r0) / k.radiusRows
      for (let i = 0; i < n; i++) {
        const dx = (k.cMin + i - k.c0) / k.radiusCols
        const w = strength * falloff(dx * dx + dy * dy)
        const idx = base + wrapCol(k.cMin + i)
        const next = field[idx]! + (line[i]! - field[idx]!) * w
        field[idx] = next < 1e-4 ? 0 : Math.min(1, next)
      }
    }
  }
  return areaOf(layers, k.cMin, k.cMax, k.rMin, k.rMax)
}

export function scrape(field: Float32Array, at: At, radius: number, amount: number, aspect: number): Dirty {
  const k = reachOf(at, radius, aspect)
  const strength = clamp(amount, 0, 1)
  if (k.rMax < k.rMin || strength === 0) return NOWHERE
  const layers = layersInUse(field)
  for (let l = 0; l < LAYERS; l++) {
    if (!(layers & (1 << l))) continue
    for (let r = k.rMin; r <= k.rMax; r++) {
      const dy = (r - k.r0) / k.radiusRows
      for (let c = k.cMin; c <= k.cMax; c++) {
        const dx = (c - k.c0) / k.radiusCols
        const idx = cellAt(l, r, wrapCol(c))
        if (field[idx] === 0) continue
        // Twice the falloff: the middle of the blade must reach zero in one pass at full strength.
        const next = field[idx]! * (1 - Math.min(1, strength * 2 * falloff(dx * dx + dy * dy)))
        field[idx] = next < 0.004 ? 0 : next
      }
    }
  }
  return areaOf(layers, k.cMin, k.cMax, k.rMin, k.rMax)
}

/** Weight of a torn-off lump: solid in the middle, ragged only at the very edge. */
export const tearWeight = (d2: number): number => clamp((1 - d2) * 6, 0, 1)
