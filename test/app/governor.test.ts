import { describe, expect, test } from 'vitest'
import { createGovernor } from '../../src/app/governor.ts'

/** A machine that needs so many seconds for a picture of a given quality. Returns the quality at the end of every frame. */
function play(seconds: number, cost: (quality: number, at: number) => number): { at: number; quality: number }[] {
  const governor = createGovernor()
  const seen: { at: number; quality: number }[] = []
  for (let at = 0; at < seconds; ) {
    // A screen shows a picture that is late with its next turn.
    const dt = Math.ceil(cost(governor.quality, at) * 60 - 1e-6) / 60
    at += dt
    seen.push({ at, quality: governor.step(dt) })
  }
  return seen
}
const changes = (seen: { quality: number }[]): number => seen.filter((s, i) => i > 0 && s.quality !== seen[i - 1]!.quality).length

describe('the governor', () => {
  test('leaves the picture sharp while it comes on time', () => {
    expect(changes(play(60, () => 0.012))).toBe(0)
  })

  test('gives up sharpness within a second when the picture comes too late, and stops where it is on time', () => {
    const seen = play(20, (quality) => 0.024 * quality)
    expect(seen.find((s) => s.at > 1.2)!.quality).toBeLessThan(1)
    const late = seen.filter((s) => s.at > 6 && 0.024 * s.quality > 1 / 60).length
    expect(late / seen.length).toBeLessThan(0.1)
  })

  test('is sharp again two seconds after a single hiccup', () => {
    // As when a shader is compiled, or another program takes the graphics card for a moment.
    const seen = play(12, (_, at) => (at > 5 && at < 6 ? 0.045 : 0.012))
    expect(Math.min(...seen.map((s) => s.quality))).toBeLessThan(1)
    expect(seen.filter((s) => s.at > 8.2).every((s) => s.quality === 1)).toBe(true)
  })

  test('waits longer and longer before it tries again what has turned out to be too much', () => {
    const seen = play(300, (quality) => (quality > 0.91 ? 0.02 : 0.012))
    const tries = seen.filter((s, i) => i > 0 && s.quality > seen[i - 1]!.quality && s.quality > 0.91).map((s) => s.at)
    const waits = tries.slice(1).map((at, i) => at - tries[i]!)
    expect(waits).toEqual(waits.toSorted((a, b) => a - b))
    expect(waits.at(-1)).toBeGreaterThan(60)
    expect(seen.filter((s) => s.quality > 0.91).length / seen.length).toBeLessThan(0.03)
  })
})
