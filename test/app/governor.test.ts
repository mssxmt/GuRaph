import { describe, expect, test } from 'vitest'
import { createGovernor } from '../../src/app/governor.ts'

/** A machine that needs so many seconds for a picture of a given quality. Returns the quality at the end of every frame. */
function play(seconds: number, cost: (quality: number, at: number) => number, rate: (at: number) => number = () => 60): { at: number; quality: number }[] {
  const governor = createGovernor()
  let was = rate(0)
  const seen: { at: number; quality: number }[] = []
  for (let at = 0; at < seconds; ) {
    if (rate(at) !== was) governor.moved()
    was = rate(at)
    // A screen shows a picture that is late with its next turn.
    const dt = Math.ceil(cost(governor.quality, at) * rate(at) - 1e-6) / rate(at)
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

  test.each([24, 25, 30, 48, 49.99])('leaves the picture sharp on a screen that shows only %d a second, once it has seen that nothing is won by less', (rate) => {
    const seen = play(600, () => 0.006, () => rate)
    const soft = seen.filter((s) => s.quality < 1)
    expect(soft.filter((s) => s.at > 20).length / rate).toBeLessThan(2.5)
    expect(soft.every((s) => s.at < 130)).toBe(true)
  })

  test('is not misled about such a screen by a start that was heavier still', () => {
    const seen = play(600, (_, at) => (at < 4 ? 0.06 : 0.006), () => 30)
    expect(seen.filter((s) => s.at > 25 && s.quality < 1).length / 30).toBeLessThan(2.5)
    expect(seen.filter((s) => s.at > 150).every((s) => s.quality === 1)).toBe(true)
  })

  test('is not misled about a heavy picture by a start that kept the coarse one waiting just as long', () => {
    // Two turns of the screen for both at first; later only the sharp one needs two.
    const seen = play(120, (quality, at) => 0.012 + 0.0133 * quality ** 2 + (at < 5 ? 0.014 : 0), () => 48)
    expect(seen.filter((s) => s.at > 30 && s.quality > 0.7).length / seen.length).toBeLessThan(0.05)
  })

  test('does not keep jerking when even the coarsest picture is too much', () => {
    const seen = play(300, (quality) => 0.06 * quality)
    expect(Math.min(...seen.map((s) => s.quality))).toBe(0.5)
    expect(seen.filter((s) => s.at > 6 && s.quality > 0.5).length / seen.length).toBeLessThan(0.02)
  })

  test('still gives up sharpness on such a screen when the picture is too much for it', () => {
    const seen = play(60, (quality, at) => (at < 20 ? 0.006 : 0.045 * quality), () => 30)
    expect(seen.find((s) => s.at > 19)!.quality).toBe(1)
    const late = seen.filter((s) => s.at > 26 && 0.045 * s.quality > 1 / 30).length
    expect(late / seen.length).toBeLessThan(0.1)
  })

  test('goes for every turn again when the window moves to a faster screen', () => {
    const seen = play(60, (quality) => 0.022 * quality, (at) => (at < 20 ? 30 : 60))
    expect(seen.find((s) => s.at > 19)!.quality).toBe(1)
    expect(seen.filter((s) => s.at > 26 && 0.022 * s.quality > 1 / 60).length / seen.length).toBeLessThan(0.1)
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
