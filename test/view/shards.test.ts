import { describe, expect, test } from 'vitest'
import { SHARD_COLS, SHARD_ROWS, type ShatterInfo } from '../../src/core/contract.ts'
import { PIECE, type Pieces, piecesOf, splinters } from '../../src/view/shards.ts'

const blow = (whose: (col: number, row: number) => number, u = 0, v = 0.5): ShatterInfo => {
  const map = new Uint8Array(SHARD_COLS * SHARD_ROWS)
  for (let r = 0; r < SHARD_ROWS; r++) for (let c = 0; c < SHARD_COLS; c++) map[r * SHARD_COLS + c] = whose(c, r)
  return { id: 1, force: 0.8, u, v, map, count: new Set(map).size }
}
const each = ({ data }: Pieces) => Array.from({ length: data.length / PIECE }, (_, i) => data.subarray(i * PIECE, (i + 1) * PIECE))
/** The share a set of pieces has of a square, as the shader works it out. */
const shareAt = (piece: Float32Array, x: number, y: number) =>
  (piece[8]! * (1 - x) + piece[9]! * x) * (1 - y) + (piece[10]! * (1 - x) + piece[11]! * x) * y

describe('the pieces of a broken wall', () => {
  test('a wall that has not come apart is covered from foot to rim and has no seam', () => {
    const pieces = piecesOf(blow(() => 5), 6, 2)
    expect(pieces.seams).toBe(0)
    expect(each(pieces)).toHaveLength(SHARD_COLS * (SHARD_ROWS + 1))
    expect(each(pieces).every((p) => p[8] === 1 && p[9] === 1 && p[10] === 1 && p[11] === 1)).toBe(true)
  })

  test('two neighbours leave neither a gap nor an overlap between them, however the seam runs', () => {
    const pieces = each(piecesOf(blow((c, r) => (c + r * 1.8 < 150 ? 1 : 2)), 6, 2))
    const bySquare = new Map<string, Float32Array[]>()
    for (const p of pieces) bySquare.set(`${p[0]},${p[1]}`, [...(bySquare.get(`${p[0]},${p[1]}`) ?? []), p])
    for (const here of bySquare.values())
      for (const [x, y] of [[0.1, 0.2], [0.47, 0.52], [0.83, 0.31], [0.97, 0.94]] as const)
        expect(here.filter((p) => shareAt(p, x, y) > 0.5)).toHaveLength(1)
  })

  test('the pieces with a cut in them come first', () => {
    const pieces = piecesOf(blow((c) => (c < 40 ? 1 : 2)), 6, 2)
    const cut = each(pieces).map((p) => Math.min(...p.subarray(8, 12)) < 0.5)
    expect(pieces.seams).toBeGreaterThan(0)
    expect(cut.slice(0, pieces.seams).every(Boolean)).toBe(true)
    expect(cut.slice(pieces.seams).some(Boolean)).toBe(false)
  })

  test('how far a shard is from the blow is measured across the joint of the loop', () => {
    const pieces = each(piecesOf(blow((c) => (c >= 224 || c < 16 ? 1 : c < 120 ? 2 : 3), 0.99), 6, 2))
    const far = (from: number, to: number) => pieces.find((p) => p[0]! > from && p[0]! < to)![6]!
    expect(far(230, 250)).toBeLessThan(0.4)
    expect(far(60, 80)).toBeGreaterThan(1)
  })

  test('gold is thrown off along the seams only', () => {
    let n = 0
    const gold = splinters(piecesOf(blow((c) => (c >= 64 && c < 192 ? 1 : 2)), 6, 2), 40, () => (n = (n * 0.618 + 0.37) % 1))
    expect(gold).toHaveLength(40 * 6)
    for (let i = 0; i < gold.length; i += 6) expect(Math.min(Math.abs(gold[i]! - 0.25), Math.abs(gold[i]! - 0.75))).toBeLessThan(2 / SHARD_COLS)
  })
})
