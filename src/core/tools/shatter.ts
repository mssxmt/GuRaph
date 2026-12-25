import {
  type At, COLS, type Dirty, GOLD, LAYERS, PRESS, ROWS, SHARD_COLS, SHARD_ROWS,
} from '../contract.ts'
import { clamp } from '../math.ts'
import { createRng, pick } from '../rng.ts'
import { cellAt, layersInUse, wholeWall, wrapCol } from './area.ts'

interface Shard {
  col: number
  row: number
  left: number
  /** Where it takes its time from, in columns. */
  slip: number
  /** Where it takes its pitch from, in rows. */
  drop: number
  /** Length of the repeated bit in columns, 0 = plays through. */
  loop: number
  backwards: boolean
  silent: boolean
}

export interface Fracture {
  dirty: Dirty
  map: Uint8Array
  count: number
}

const GRID = COLS / 16

/**
 * Break the wall into shards, let them trade places in time and pitch, and mend the seams with gold.
 * Distances are measured along the axes (Manhattan) rather than in a straight line: straight-line cells
 * look like broken crockery, these run horizontally, vertically and diagonally like conductor traces,
 * and a vertical seam falls on one instant instead of smearing the cut over time.
 */
export function shatter(field: Float32Array, at: At, force: number, seed: number, rowsPerOctave: number): Fracture {
  const rng = createRng(seed)
  const f = clamp(force, 0, 1)
  const count = Math.round(6 + 42 * f ** 1.3)
  const shards: Shard[] = []
  for (let i = 0; i < count; i++) {
    const near = rng() < 0.55
    const spread = 0.05 + 0.3 * rng()
    const angle = rng() * Math.PI * 2
    shards.push({
      col: wrapCol(Math.round(near ? (at.u + Math.cos(angle) * spread * 0.6) * COLS : rng() * COLS)),
      row: near ? clamp((at.v + Math.sin(angle) * spread) * ROWS, 0, ROWS - 1) : rng() * ROWS,
      left: COLS, slip: 0, drop: 0, loop: 0, backwards: false, silent: false,
    })
  }
  for (const shard of shards) displace(shard, f, rng, rowsPerOctave)

  const owner = new Uint8Array(ROWS * COLS)
  const seam = new Float32Array(ROWS * COLS)
  assign(shards, owner, seam)
  measure(shards, owner)

  const inUse = layersInUse(field)
  const before = field.slice()
  for (let l = 0; l < LAYERS; l++) {
    if (l === GOLD || l === PRESS || !(inUse & (1 << l))) continue
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const s = shards[owner[r * COLS + c]!]!
        const row = r + s.drop
        field[cellAt(l, r, c)] =
          s.silent || row < 0 || row >= ROWS ? 0 : before[cellAt(l, row, sourceColumn(s, wrapCol(c - s.left)))]!
      }
  }
  const gold = cellAt(GOLD, 0, 0)
  for (let i = 0; i < ROWS * COLS; i++) field[gold + i] = Math.max(field[gold + i]! * 0.3, seam[i]!)

  const map = new Uint8Array(SHARD_COLS * SHARD_ROWS)
  for (let r = 0; r < SHARD_ROWS; r++)
    for (let c = 0; c < SHARD_COLS; c++)
      map[r * SHARD_COLS + c] = owner[Math.floor((r * ROWS) / SHARD_ROWS) * COLS + Math.floor((c * COLS) / SHARD_COLS)]!
  return { dirty: wholeWall(inUse | (1 << GOLD)), map, count }
}

/** x counts columns from the left edge of the shard. */
function sourceColumn(s: Shard, x: number): number {
  const block = s.loop || GRID * 2
  const within = x % block
  const start = s.loop ? 0 : x - within
  return wrapCol(s.left + s.slip + start + (s.backwards ? block - 1 - within : within))
}

function displace(s: Shard, force: number, rng: () => number, rowsPerOctave: number): void {
  if (rng() > 0.18 + 0.78 * force) return
  const kind = rng()
  if (kind < 0.34) s.slip = pick(rng, [-6, -4, -3, -2, -1, 1, 2, 3, 4, 6]) * GRID
  else if (kind < 0.62) s.loop = Math.round(pick(rng, force > 0.5 ? [16, 24, 32, 48, 64] : [32, 48, 64, 96]))
  else if (kind < 0.8) s.drop = Math.round(pick(rng, [-1, -7 / 12, -5 / 12, 5 / 12, 7 / 12, 1]) * rowsPerOctave)
  else if (kind < 0.9) s.backwards = true
  else s.silent = true
  if (force > 0.6 && rng() < force - 0.5) s.slip += pick(rng, [-3, -1, 1, 3]) * GRID
}

function assign(shards: readonly Shard[], owner: Uint8Array, seam: Float32Array): void {
  // A row counts as many columns as makes shards look as tall as they are wide on an average wall.
  const tall = 3.6
  const thickness = 2.6
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      let best = 1e9
      let second = 1e9
      let who = 0
      for (let i = 0; i < shards.length; i++) {
        const s = shards[i]!
        const dx = Math.abs(c - s.col)
        const d = Math.min(dx, COLS - dx) + Math.abs(r - s.row) * tall
        if (d < best) {
          second = best
          best = d
          who = i
        } else if (d < second) second = d
      }
      owner[r * COLS + c] = who
      const gap = second - best
      if (gap < thickness * 2) seam[r * COLS + c] = 0.9 * (1 - gap / (thickness * 2))
    }
}

/** Left edge of every shard on the loop: the column after its widest gap. */
function measure(shards: readonly Shard[], owner: Uint8Array): void {
  const touched = shards.map(() => new Uint8Array(COLS))
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) touched[owner[r * COLS + c]!]![c] = 1
  shards.forEach((s, i) => {
    const t = touched[i]!
    let widest = -1
    let run = 0
    s.left = 0
    for (let k = 0; k < COLS * 2; k++) {
      if (t[k % COLS]) {
        if (run > widest) {
          widest = run
          s.left = k % COLS
        }
        run = 0
      } else run++
    }
    // Cuts fall on the grid so that repeated bits stay in time.
    s.left = wrapCol(Math.round(s.left / (GRID / 2)) * (GRID / 2))
  })
}
