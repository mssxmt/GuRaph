import { SHARD_COLS, SHARD_ROWS, type ShatterInfo } from '../core/contract.ts'
import { TAU } from '../core/math.ts'

/** Seconds until every shard is back in its place, and until the gold between them has gone dark again. */
export const MEND = 0.9
export const SEAMS_GLOW = 2.8

/**
 * Floats of one piece: column and row of its first cell, seed of its shard, unused; middle of the shard u, v, how far that
 * is from the blow, unused; how much of each of its four corners belongs to the shard.
 */
export const PIECE = 12

export interface Pieces {
  data: Float32Array
  /** The first so many have a cut running through them. */
  seams: number
}

const WEIGHTS = [1, 2, 1, 2, 4, 2, 1, 2, 1].map((w) => w / 16)

/**
 * The wall in squares that reach from the middle of one cell to the middles of its neighbours, each of them once for every
 * shard that has a share in it. The shares are taken from around each corner: cut by whose cell it is alone, every seam
 * that slants came out as stairs. Two shards share out a corner completely, so between them no gap can open.
 * around, tall: the size of the wall, for telling how far a shard is from the blow.
 */
export function piecesOf(info: ShatterInfo, around: number, tall: number): Pieces {
  const { map } = info
  const middles = new Float32Array(256 * 4)
  for (let r = 0; r < SHARD_ROWS; r++)
    for (let c = 0; c < SHARD_COLS; c++) {
      const o = map[r * SHARD_COLS + c]! * 4
      const a = ((c + 0.5) / SHARD_COLS) * TAU
      middles[o] = middles[o]! + Math.sin(a)
      middles[o + 1] = middles[o + 1]! + Math.cos(a)
      middles[o + 2] = middles[o + 2]! + (r + 0.5) / SHARD_ROWS
      middles[o + 3] = middles[o + 3]! + 1
    }
  const at = (c: number, r: number): number => map[Math.min(Math.max(r, 0), SHARD_ROWS - 1) * SHARD_COLS + ((c + SHARD_COLS) % SHARD_COLS)]!
  const cut: number[] = []
  const whole: number[] = []
  const add = (out: number[], c: number, r: number, id: number, corners: readonly number[]): void => {
    const o = id * 4
    const u = (Math.atan2(middles[o]!, middles[o + 1]!) / TAU + 1) % 1
    const v = middles[o + 2]! / middles[o + 3]!
    const away = Math.abs(((u - info.u + 1.5) % 1) - 0.5) * around
    out.push(c, r, ((id * 0.61803) % 1) * 0.98 + 0.01, 0, u, v, Math.hypot(away, (v - info.v) * tall), 0, corners[0]!, corners[1]!, corners[2]!, corners[3]!)
  }
  const near: number[] = new Array(16).fill(0)
  const shares = [0, 0, 0, 0]
  for (let r = -1; r < SHARD_ROWS; r++)
    for (let c = 0; c < SHARD_COLS; c++) {
      let alike = true
      for (let k = 0; k < 16; k++) {
        near[k] = at(c - 1 + (k & 3), r - 1 + (k >> 2))
        alike &&= near[k] === near[0]
      }
      if (alike) {
        add(whole, c, r, near[0]!, [1, 1, 1, 1])
        continue
      }
      for (const id of new Set(near)) {
        for (let k = 0; k < 4; k++) {
          const first = (k & 1) + (k >> 1) * 4
          shares[k] = 0
          for (let j = 0; j < 9; j++) if (near[first + (j % 3) + Math.floor(j / 3) * 4] === id) shares[k] = shares[k]! + WEIGHTS[j]!
        }
        if (Math.max(...shares) > 0.5) add(Math.min(...shares) >= 0.5 ? whole : cut, c, r, id, shares)
      }
    }
  const data = new Float32Array(cut.length + whole.length)
  data.set(cut)
  data.set(whole, cut.length)
  return { data, seams: cut.length / PIECE }
}

/** Where along the seams gold is thrown off: u, v and four random numbers each. */
export function splinters({ data, seams }: Pieces, count: number, random: (n: number) => number): Float32Array {
  const out = new Float32Array(seams ? count * 6 : 0)
  for (let k = 0; k < out.length / 6; k++) {
    const i = Math.floor(random(k * 7.13) * seams) * PIECE
    out.set([(data[i]! + 1) / SHARD_COLS, Math.min((data[i + 1]! + 1) / SHARD_ROWS, 1), random(k * 3.71 + 1), random(k * 5.37 + 2), random(k * 9.11 + 3), random(k * 2.93 + 4)], k * 6)
  }
  return out
}
