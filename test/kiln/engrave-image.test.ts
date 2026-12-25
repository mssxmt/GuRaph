import { describe, expect, test } from 'vitest'
import { COLS, type ClayId, ROWS } from '../../src/core/contract.ts'
import { TAU } from '../../src/core/math.ts'
import { CAMERA, DRAWING, type Picture, engravePicture, linesIn } from '../../src/kiln/engrave-image.ts'
import type { Relief } from '../../src/kiln/engrave.ts'

type Rgb = readonly [number, number, number]
const [WHITE, BLACK] = [[255, 255, 255], [0, 0, 0]] as const
/** A picture given point by point, from the upper left; nothing where nothing is given. */
function paint(width: number, height: number, at: (x: number, y: number) => Rgb | null): Picture {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = at(x, y)
      if (c) data.set([...c, 255], (y * width + x) * 4)
    }
  return { data, width, height }
}
const bar = (on: Rgb, paper: Rgb, y0 = 126, y1 = 131): Picture => paint(256, 256, (x, y) => (x > 60 && x < 196 && y >= y0 && y < y1 ? on : paper))
const GIRTH = 0.6
const VESSEL = { beats: 4, profile: new Float32Array(64).fill(GIRTH), bare: true }
const engrave = (picture: Picture, u = 0.5): Relief | null => engravePicture(picture, { height: 2, vessel: VESSEL }, u)
const clays = (r: Relief): ClayId[] => r.planes.map((p) => p.clay)

/** Where there is anything: edges in rows and columns, and the share of the wall. */
function reach({ planes }: Relief): { low: number; high: number; left: number; right: number; share: number } {
  const box = { low: ROWS, high: -1, left: COLS, right: -1, share: 0 }
  for (let i = 0; i < ROWS * COLS; i++) {
    if (!planes.some((p) => p.data[i]! > 0)) continue
    const [r, c] = [Math.floor(i / COLS), i % COLS]
    box.low = Math.min(box.low, r)
    box.high = Math.max(box.high, r)
    box.left = Math.min(box.left, c)
    box.right = Math.max(box.right, c)
    box.share += 1 / (ROWS * COLS)
  }
  return box
}

describe('engraving a picture', () => {
  test('a line drawn in ink becomes that line, and the paper stays bare', () => {
    const r = engrave(bar(BLACK, WHITE))!
    expect(clays(r)).toEqual([3])
    const { low, high, left, right } = reach(r)
    expect(high - low).toBeLessThanOrEqual(6)
    expect((low + high) / 2).toBeCloseTo(ROWS / 2 - 0.5, -0.5)
    expect(right - left).toBeGreaterThan(100)
  })
  test('light in the dark is the drawing, too', () => {
    const r = engrave(bar(WHITE, BLACK))!
    expect(clays(r)).toEqual([0])
    expect(reach(r).high - reach(r).low).toBeLessThanOrEqual(6)
  })
  test('every colour becomes the clay that looks most like it', () => {
    const clayOf = (c: Rgb): ClayId => engrave(bar(c, BLACK))!.body
    expect(clayOf([230, 90, 30])).toBe(2)
    expect(clayOf([200, 30, 30])).toBe(2)
    expect(clayOf([60, 190, 130])).toBe(1)
    expect(clayOf([40, 70, 230])).toBe(5)
    expect(clayOf([150, 155, 160])).toBe(4)
    expect(clayOf([250, 250, 245])).toBe(0)
  })
  test('a filled disc leaves its edge and not its area, as round as it was', () => {
    const r = engrave(paint(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) < 90 ? [240, 240, 240] : [10, 10, 14])))!
    const { low, high, left, right } = reach(r)
    const [middle, centre] = [Math.round((low + high) / 2), Math.round((left + right) / 2)]
    expect(r.planes.every((p) => p.data[middle * COLS + centre] === 0)).toBe(true)
    const [tall, broad] = [((high - low + 1) / ROWS) * 2, ((right - left + 1) / COLS) * TAU * GIRTH]
    expect(broad / tall).toBeGreaterThan(0.94)
    expect(broad / tall).toBeLessThan(1.06)
  })
  test('what is on the left comes first, what is above sounds higher', () => {
    const dot = (cx: number, cy: number) => (x: number, y: number): boolean => Math.hypot(x - cx, y - cy) < 7
    const [first, last] = [dot(50, 60), dot(200, 190)]
    const r = engrave(paint(256, 256, (x, y) => (first(x, y) ? [255, 110, 30] : last(x, y) ? [60, 220, 150] : BLACK)))!
    const only = (clay: ClayId): ReturnType<typeof reach> => reach({ ...r, planes: r.planes.filter((p) => p.clay === clay) })
    expect(only(2).right).toBeLessThan(only(1).left)
    expect(only(2).low).toBeGreaterThan(only(1).high)
  })
  test('it goes where it was put, or begins on the beat next to it when the vessel is its own', () => {
    const whole = paint(256, 256, (_, y) => (y > 120 && y < 126 ? WHITE : BLACK))
    const at = reach(engrave(whole, 0.63)!)
    expect((at.left + at.right) / 2 / COLS).toBeCloseTo(0.63, 2)
    const own = reach(engravePicture(whole, { height: 2, vessel: null }, 0.63)!)
    expect(own.left % (COLS / 16)).toBeLessThan(2)
    expect(Math.abs((own.left + own.right) / 2 / COLS - 0.63)).toBeLessThan(0.5 / 16 + 0.01)
  })
  test('a very broad picture goes once around and no further', () => {
    const r = engrave(paint(1400, 100, (x, y) => (Math.abs(y - 50 - 20 * Math.sin(x / 60)) < 2 ? WHITE : BLACK)))!
    const { left, right } = reach(r)
    expect(right - left).toBeGreaterThan(0.85 * COLS)
    expect(right - left).toBeLessThan(0.96 * COLS)
  })
  test('however much there is in a picture, the wall stays mostly bare', () => {
    let seed = 7
    const noise = (): number => (seed = (Math.imul(seed, 48271) & 0x7fffffff) || 1) / 0x7fffffff
    const busy = paint(256, 256, (x, y) => {
      const v = 128 + 70 * Math.sin(x / 5) * Math.cos(y / 7) + 50 * noise()
      return [v, v * 0.8, v * 0.6]
    })
    expect(reach(engrave(busy)!).share).toBeLessThan(0.13)
  })
  test('lines begin sharply enough to be struck', () => {
    const r = engrave(bar(WHITE, BLACK))!
    const { low, high, left } = reach(r)
    const crest = Math.round((low + high) / 2)
    const top = Math.max(...r.planes[0]!.data.subarray(crest * COLS, (crest + 1) * COLS))
    expect(r.planes[0]!.data[crest * COLS + left + 8]).toBeGreaterThan(0.6 * top)
  })
  test('something cut out is seen by its edge, dark or bright', () => {
    for (const c of [[20, 20, 24], [240, 238, 230]] as const) {
      const r = engrave(paint(256, 256, (x, y) => (Math.abs(x - 128) < 70 && Math.abs(y - 128) < 70 ? c : null)))!
      const { low, high } = reach(r)
      expect((high - low) / ROWS).toBeGreaterThan(0.4)
    }
  })
  test('stripes that are all alike do not keep it busy for ever', () => {
    for (const upright of [true, false])
      for (const [apart, broad] of [[8, 2], [16, 4], [4, 1]] as const) {
        const r = engrave(paint(256, 256, (x, y) => ((upright ? x : y) % apart < broad ? WHITE : BLACK)))
        expect(r === null || reach(r).share < 0.6, `${apart}/${broad}`).toBe(true)
      }
  }, 20_000)

  test('an empty page engraves nothing', () => {
    expect(engrave(paint(256, 256, () => WHITE))).toBeNull()
    expect(engrave(paint(256, 256, () => null))).toBeNull()
    expect(engrave(paint(256, 256, (x) => [100 + x / 8, 100, 120]))).toBeNull()
  })
  test('a new vessel is made to measure, one that is there is left as it is', () => {
    expect(engrave(bar(WHITE, BLACK))).not.toHaveProperty('beats')
    expect(engravePicture(bar(WHITE, BLACK), { height: 2, vessel: null }, 0.5)).toMatchObject({ beats: 16 })
  })
})

describe('looking through a camera', () => {
  const [PAPER, WOOD, RED, GREEN] = [[236, 233, 226], [96, 92, 88], [150, 52, 46], [66, 104, 62]] as const
  /** An evening desk: a sheet of paper under the lamp, a red pen and a leaf that are hardly lighter than the wood. */
  const desk = paint(192, 108, (x, y) => {
    if (x > 14 && x < 74 && y > 20 && y < 92) return PAPER
    if (x > 100 && x < 176 && Math.abs(y - 34) < 2) return RED
    if (Math.hypot((x - 138) / 2.2, y - 74) < 9) return GREEN
    return WOOD
  })
  /** How many columns of a region have a line in them, and what most of it is made of. */
  function found(gaze: typeof CAMERA, x0: number, x1: number, y0: number, y1: number): { share: number; clay: number } {
    const { lines, clays } = linesIn(desk, 192 * 108 * 0.09, gaze)!
    const votes = new Array<number>(6).fill(0)
    let columns = 0
    for (let x = x0; x < x1; x++) {
      let any = false
      for (let y = y0; y < y1; y++) {
        const i = y * 192 + x
        if (lines[i]! <= 0) continue
        any = true
        votes[clays[i]!]! += lines[i]!
      }
      columns += any ? 1 : 0
    }
    return { share: columns / (x1 - x0), clay: votes.indexOf(Math.max(...votes)) }
  }
  test('what stands out by its colour alone is seen beside what is bright', () => {
    expect(found(DRAWING, 104, 172, 28, 41).share).toBeLessThan(0.5)
    expect(found(CAMERA, 104, 172, 28, 41)).toMatchObject({ share: 1, clay: 2 })
    expect(found(CAMERA, 122, 154, 62, 87)).toMatchObject({ clay: 1 })
    expect(found(CAMERA, 122, 154, 62, 87).share).toBeGreaterThan(0.6)
  })
  test('what is bright is still seen by its edge, and not all over', () => {
    expect(found(CAMERA, 18, 70, 17, 26).share).toBeGreaterThan(0.9)
    expect(found(CAMERA, 30, 58, 40, 72).share).toBe(0)
  })
  test('a wall with nothing on it shows nothing', () => {
    expect(linesIn(paint(192, 108, () => WOOD), 1800, CAMERA)).toBeNull()
    expect(linesIn(paint(192, 108, (x, y) => [90 + x / 6, 90 + y / 8, 96]), 1800, CAMERA)).toBeNull()
  })
})
