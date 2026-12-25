import { describe, expect, test } from 'vitest'
import { COLS, FIELD_SIZE, LAYERS, ROWS } from '../../src/core/contract.ts'
import { WHOLE, holdsAny, packLayers, smear, smearOf, splitDirty, unionDirty } from '../../src/view/field.ts'

const cell = (layer: number, row: number, col: number): number => (layer * ROWS + row) * COLS + col

describe('splitDirty', () => {
  test('keeps a rectangle that does not cross the seam in one piece', () => {
    expect(splitDirty({ layers: 1, col0: 10, cols: 20, row0: 3, rows: 4 })).toEqual([
      { set: 0, col0: 10, cols: 20, row0: 3, rows: 4 },
    ])
  })

  test('cuts a rectangle that crosses the seam into its two ends', () => {
    expect(splitDirty({ layers: 1 << 5, col0: COLS - 8, cols: 20, row0: 0, rows: 2 })).toEqual([
      { set: 1, col0: COLS - 8, cols: 8, row0: 0, rows: 2 },
      { set: 1, col0: 0, cols: 12, row0: 0, rows: 2 },
    ])
  })

  test('touches both texture sets when layers of both halves changed', () => {
    const sets = splitDirty({ layers: 0b1000_0001, col0: 0, cols: 4, row0: 0, rows: 1 }).map((r) => r.set)
    expect(sets).toEqual([0, 1])
  })

  test('never asks for more than one full turn', () => {
    expect(splitDirty({ layers: 1, col0: 700, cols: 5000, row0: 0, rows: ROWS })).toEqual([
      { set: 0, col0: 0, cols: COLS, row0: 0, rows: ROWS },
    ])
  })

  test('clips rows to the wall and drops empty rectangles', () => {
    expect(splitDirty({ layers: 1, col0: 0, cols: 4, row0: -3, rows: 5 })).toEqual([
      { set: 0, col0: 0, cols: 4, row0: 0, rows: 2 },
    ])
    expect(splitDirty({ layers: 1, col0: 0, cols: 4, row0: ROWS, rows: 5 })).toEqual([])
    expect(splitDirty({ layers: 0, col0: 0, cols: 4, row0: 0, rows: 5 })).toEqual([])
  })
})

describe('unionDirty', () => {
  test('covers both rectangles', () => {
    const u = unionDirty({ layers: 1, col0: 10, cols: 5, row0: 3, rows: 2 }, { layers: 4, col0: 30, cols: 4, row0: 9, rows: 1 })
    expect(u.layers).toBe(5)
    expect(u.col0).toBeLessThanOrEqual(10)
    expect(u.col0 + u.cols).toBeGreaterThanOrEqual(34)
    expect(u.row0).toBe(3)
    expect(u.rows).toBe(7)
  })

  test('falls back to the whole turn when one of them wraps', () => {
    const u = unionDirty({ layers: 1, col0: COLS - 4, cols: 8, row0: 0, rows: 1 }, { layers: 1, col0: 500, cols: 4, row0: 0, rows: 1 })
    expect(u.col0).toBe(0)
    expect(u.cols).toBe(COLS)
  })
})

describe('packLayers', () => {
  test('interleaves four layers per texel, row by row', () => {
    const field = new Float32Array(FIELD_SIZE)
    for (let l = 0; l < LAYERS; l++) field[cell(l, 7, 100)] = (l + 1) / 10
    const lower = packLayers(field, { set: 0, col0: 99, cols: 3, row0: 7, rows: 1 }).slice()
    const upper = packLayers(field, { set: 1, col0: 99, cols: 3, row0: 7, rows: 1 })
    expect(Array.from(lower.subarray(4, 8)).map((x) => Math.round(x * 10))).toEqual([1, 2, 3, 4])
    expect(Array.from(upper.subarray(4, 8)).map((x) => Math.round(x * 10))).toEqual([5, 6, 7, 8])
    expect(lower[0]).toBe(0)
  })
})

describe('holdsAny', () => {
  const field = new Float32Array(FIELD_SIZE)
  field[cell(3, 40, 5)] = 0.4

  test('finds clay of the layers asked for, and of no other', () => {
    expect(holdsAny(field, [0, 3], WHOLE)).toBe(true)
    expect(holdsAny(field, [0, 1], WHOLE)).toBe(false)
  })

  test('looks only into the rectangle, also when that crosses the seam', () => {
    expect(holdsAny(field, [3], { layers: 1 << 3, col0: COLS - 4, cols: 12, row0: 38, rows: 4 })).toBe(true)
    expect(holdsAny(field, [3], { layers: 1 << 3, col0: 6, cols: 12, row0: 38, rows: 4 })).toBe(false)
    expect(holdsAny(field, [3], { layers: 1 << 3, col0: 0, cols: 12, row0: 41, rows: 4 })).toBe(false)
  })

  test('takes a trace that nobody can see for nothing', () => {
    const faint = new Float32Array(FIELD_SIZE)
    faint[cell(0, 1, 1)] = 0.01
    expect(holdsAny(faint, [0], WHOLE)).toBe(false)
  })
})

describe('marks on a fast wheel', () => {
  const rows = 2
  const marked = (col: number, width: number): Float32Array => {
    const texels = new Float32Array(rows * COLS * 4)
    for (let i = 0; i < width; i++) texels[((col + i) % COLS) * 4 + 1] = 1
    return texels
  }
  const channel = (texels: Float32Array, row: number, c: number): number[] =>
    Array.from({ length: COLS }, (_, i) => texels[(row * COLS + i) * 4 + c]!)
  const total = (values: number[]): number => values.reduce((a, b) => a + b, 0)

  test('stand still before the eye on a wheel that turns a few times a second at most', () => {
    expect(smearOf(0)).toBe(0)
    expect(smearOf(1)).toBe(0)
    expect(smearOf(-1)).toBe(0)
    const texels = marked(5, 40)
    expect(smear(texels.slice(), 0)).toEqual(texels)
  })

  test('run together the more, the faster it turns, whichever way it turns', () => {
    expect(smearOf(4)).toBeGreaterThan(0)
    expect(smearOf(8)).toBeGreaterThan(smearOf(4))
    expect(smearOf(-8)).toBe(smearOf(8))
    expect(smearOf(5000)).toBe(1)
  })

  test('become an even ring, as bright as their share of the turn, when it turns once per frame', () => {
    const ring = channel(smear(marked(COLS - 20, COLS / 4), 1), 0, 1)
    for (const value of ring) expect(value).toBeCloseTo(0.25, 4)
  })

  test('keep their amount, spread to both sides across the seam, and stay in their row and layer', () => {
    const texels = smear(marked(0, 9), 0.1)
    const row = channel(texels, 0, 1)
    expect(total(row)).toBeCloseTo(9, 3)
    expect(row[COLS - 10]).toBeGreaterThan(0)
    expect(row[18]).toBeCloseTo(row[COLS - 10]!, 5)
    expect(row[COLS / 2]).toBe(0)
    expect(total(channel(texels, 1, 1))).toBe(0)
    expect(total(channel(texels, 0, 0))).toBe(0)
  })
})
