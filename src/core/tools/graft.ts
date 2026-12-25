import { type At, COLS, type Dirty, LAYERS, ROWS, type Vessel } from '../contract.ts'
import { clamp } from '../math.ts'
import { octaves } from '../pitch.ts'
import { cellAt, layersInUse, wholeWall, wrapCol } from './area.ts'
import { tearWeight } from './soften.ts'

/** Beat (from the start of the loop) at which the comb reads a cell. */
const beatOf = (v: Vessel, u: number, h: number): number => (u + v.twist * (h - 0.5) - v.offset) * v.beats
const columnFor = (v: Vessel, beat: number, h: number): number => beat / v.beats - v.twist * (h - 0.5) + v.offset
/** Octaves above C1 at height h, and back. */
const pitchOf = (v: Vessel, h: number): number => octaves(v.height) * h + v.shift / 12
const heightFor = (v: Vessel, pitch: number): number => (pitch - v.shift / 12) / octaves(v.height)

/**
 * Copy relief from one vessel to another so that every mark keeps its pitch and its beat,
 * although the two walls differ in height, loop length and shear.
 */
export function graft(
  into: Vessel, from: Vessel, weight: (u: number, h: number) => number = () => 1,
): Dirty {
  const layers = layersInUse(from.field)
  const colStep = Math.max(1, Math.ceil(into.beats / from.beats))
  const rowStep = Math.max(1, Math.ceil(octaves(into.height) / octaves(from.height)))
  // A shorter loop hears every part of the longer one that falls on the same beat.
  const laps = Math.max(1, Math.ceil(from.beats / into.beats - 1e-6))
  for (let r = 0; r < ROWS; r++) {
    const h = (r + 0.5) / ROWS
    const fromH = heightFor(from, pitchOf(into, h))
    if (fromH < 0 || fromH > 1) continue
    const row = clamp(Math.round(fromH * ROWS - 0.5), 0, ROWS - 1)
    for (let c = 0; c < COLS; c++) for (let lap = 0; lap < laps; lap++) {
      const u = columnFor(from, beatOf(into, c / COLS, h) + lap * into.beats, fromH)
      const w = weight(u - Math.floor(u), fromH)
      if (w <= 0) continue
      const col = Math.round(u * COLS)
      for (let l = 0; l < LAYERS; l++) {
        if (!(layers & (1 << l))) continue
        let value = 0
        for (let j = 0; j < rowStep; j++)
          for (let i = 0; i < colStep; i++)
            value = Math.max(value, from.field[cellAt(l, Math.min(ROWS - 1, row + j), wrapCol(col + i))]!)
        const at = cellAt(l, r, c)
        value *= w
        if (value > into.field[at]!) into.field[at] = value
      }
    }
  }
  return wholeWall(layers)
}

/** Distance of a cell from the grip, squared, 1 at the edge. */
export function gripDistance(at: At, radius: number, aspect: number): (u: number, h: number) => number {
  const cols = Math.min(COLS / 2 - 1, radius * ROWS * aspect)
  return (u, h) => {
    const dx = ((((u - at.u) % 1) + 1.5) % 1) - 0.5
    return ((dx * COLS) / cols) ** 2 + ((h - at.v) / radius) ** 2
  }
}

export const gripWeight = (at: At, radius: number, aspect: number): ((u: number, h: number) => number) => {
  const distance = gripDistance(at, radius, aspect)
  return (u, h) => tearWeight(distance(u, h))
}
