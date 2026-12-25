import { describe, expect, test } from 'vitest'
import { type Rect, type Tag, arrange, overlap } from '../../src/trace/labels.ts'

const W = 1225
const H = 732
const tag = (id: number, box: Rect, over: Partial<Tag> = {}): Tag => ({ id, box, wake: null, width: 132, height: 76, least: 16, ...over })
const rectOf = (t: Tag, p: { side: 1 | -1; x: number; y: number; short: boolean }): Rect => {
  const h = p.short ? t.least : t.height
  return p.side === 1 ? [p.x, p.y, p.x + t.width, p.y + h] : [p.x - t.width, p.y, p.x, p.y + h]
}
const area = (r: Rect): number => (r[2] - r[0]) * (r[3] - r[1])

/** Twelve vessels huddled together, as in a finished piece seen as a whole. */
const crowd = (): Tag[] => {
  let seed = 5
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
  return Array.from({ length: 12 }, (_, i) => {
    const [x, y] = [330 + (i % 5) * 95 + random() * 30, 250 + Math.floor(i / 5) * 110 + random() * 40]
    return tag(i + 1, [x, y, x + 44 + random() * 16, y + 50 + random() * 50])
  })
}

describe('names in a crowd', () => {
  test('a vessel alone has its figures to the right, beginning at its lip', () => {
    const p = arrange([tag(1, [500, 200, 620, 420])], [], W, H).get(1)!
    expect(p).toMatchObject({ side: 1, short: false })
    expect(p.x).toBeGreaterThan(620)
    expect(p.y).toBeCloseTo(200, 0)
  })

  test('at the right edge of the picture they stand to the left', () => {
    const p = arrange([tag(1, [1080, 200, 1190, 420])], [], W, H).get(1)!
    expect(p.side).toBe(-1)
    expect(p.x).toBeLessThan(1080)
  })

  test('twelve huddled vessels keep their figures apart, giving up all but the name where there is no room', () => {
    const tags = crowd()
    const places = arrange(tags, [], W, H)
    expect(places.size).toBe(12)
    const rects = tags.map((t) => rectOf(t, places.get(t.id)!))
    for (let i = 0; i < 12; i++) {
      const covered = rects.reduce((sum, r, j) => (j === i ? sum : sum + overlap(rects[i]!, r)), 0)
      expect(covered / area(rects[i]!)).toBeLessThan(0.12)
      expect(rects[i]![0]).toBeGreaterThanOrEqual(0)
      expect(rects[i]![2]).toBeLessThanOrEqual(W)
    }
    expect(places.get(1)!.short).toBe(false)
  })

  test('nobody changes sides because of a trembling camera', () => {
    const tags = crowd()
    let places = arrange(tags, [], W, H)
    const first = new Map(places)
    for (let i = 0; i < 40; i++) {
      const shake = Math.sin(i) * 1.5
      const shaken = tags.map((t) => ({ ...t, box: t.box.map((x) => x + shake) as unknown as Rect }))
      places = arrange(shaken, [], W, H, places)
    }
    for (const [id, p] of places) expect([p.side, p.short]).toEqual([first.get(id)!.side, first.get(id)!.short])
  })

  test('the side where the notes fly off is left to them', () => {
    const t = tag(1, [500, 200, 620, 420], { wake: [380, 200, 500, 420] })
    const neighbour = tag(2, [640, 180, 760, 440])
    const p = arrange([t, neighbour], [], W, H).get(1)!
    expect(overlap(rectOf(t, p), t.wake!)).toBeLessThan(area(rectOf(t, p)) * 0.4)
  })

  test('what is already written stays legible', () => {
    const taken: Rect = [640, 190, 760, 290]
    const t = tag(1, [500, 200, 620, 420])
    const p = arrange([t], [taken], W, H).get(1)!
    expect(overlap(rectOf(t, p), taken)).toBe(0)
  })
})
