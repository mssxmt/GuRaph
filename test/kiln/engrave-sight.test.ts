import { describe, expect, test } from 'vitest'
import { COLS, ROWS } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { type Picture, linesIn } from '../../src/kiln/engrave-image.ts'
import { type Sight, columnsOf, crossingsOf } from '../../src/kiln/engrave-sight.ts'

const [W, H] = [170, 128]
type Rgb = readonly [number, number, number]

/** A dark room with bars of light in it. */
function room(...bars: { x: number; y: number; w: number; h: number; rgb: Rgb }[]): Picture {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < W * H; i++) data.set([14, 14, 16, 255], i * 4)
  for (const { x, y, w, h, rgb } of bars)
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set([...rgb, 255], (j * W + i) * 4)
  return { data, width: W, height: H }
}
const see = (picture: Picture): Sight => ({ ...linesIn(picture, 0.045 * W * H)!, width: W, height: H })

function wall(sight: Sight | null) {
  const workshop = createWorkshop(emptyWorld(3))
  const pot = workshop.raise(0, 0, 0, 2)!
  // In parts of an odd size, as the frames of a screen would have it.
  for (let c = 0; c < COLS; c += 37) workshop.expose(pot.id, c, Math.min(37, COLS - c), columnsOf(sight, c, Math.min(37, COLS - c)))
  return pot.field
}

describe('what a camera sees', () => {
  test('goes once around the wall: across is time, up is pitch, and its colour decides for the clay', () => {
    const field = wall(see(room({ x: 0, y: 30, w: 85, h: 3, rgb: [230, 60, 25] }, { x: 85, y: 96, w: 85, h: 3, rgb: [30, 60, 235] })))
    const early = crossingsOf(field, COLS / 4)
    const late = crossingsOf(field, (3 * COLS) / 4)
    expect(early).toHaveLength(1)
    expect(early[0]).toMatchObject({ clay: 2 })
    expect(early[0]!.v).toBeCloseTo(0.96 - (31.5 / H) * 0.92, 1)
    expect(late).toHaveLength(1)
    expect(late[0]).toMatchObject({ clay: 5 })
    expect(late[0]!.v).toBeCloseTo(0.96 - (97.5 / H) * 0.92, 1)
  })

  test('is nothing but silence where nothing stands out', () => {
    const field = wall(see(room({ x: 60, y: 60, w: 20, h: 3, rgb: [240, 240, 240] })))
    expect(crossingsOf(field, Math.round((70 / W) * COLS))).toHaveLength(1)
    expect(crossingsOf(field, Math.round((20 / W) * COLS))).toEqual([])
    expect(wall(null).every((x) => x === 0)).toBe(true)
  })

  test('takes the place of what was seen there a turn ago', () => {
    const workshop = createWorkshop(emptyWorld(3))
    const { id, field } = workshop.raise(0, 0, 0, 2)!
    for (const y of [20, 100]) {
      const sight = see(room({ x: 0, y, w: W, h: 3, rgb: [240, 240, 240] }))
      workshop.expose(id, 0, COLS / 2, columnsOf(sight, 0, COLS / 2))
      workshop.expose(id, COLS / 2, COLS / 2, columnsOf(sight, COLS / 2, COLS / 2))
    }
    const rows = crossingsOf(field, 300)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.v * ROWS).toBeLessThan(ROWS / 3)
  })
})
