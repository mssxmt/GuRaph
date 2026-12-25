import { describe, expect, test } from 'vitest'
import type { Contact, Runtime } from '../../src/core/contract.ts'
import { Fingers, GLEAM, MAX_TOUCHES } from '../../src/view/fingers.ts'

const turning = (rate: number): Runtime => ({
  time: 0, beat: 0, playing: true, embers: [], streams: new Map(), level: 0,
  vessels: new Map([[1, {
    phase: 0, rate, burning: true, glow: 1, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0,
    gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
  }]]),
})
const finger = (more: Partial<Contact> = {}): Contact => ({ vessel: 1, angle: 0.1, v: 0.5, radius: 0.2, pressure: 0.5, element: 'hand', ...more })
const run = (f: Fingers, contacts: Contact[], seconds: number, rate = 0.25): void => {
  for (let t = 0; t < seconds; t += 1 / 60) f.step(contacts, turning(rate), 2, 1 / 60)
}

describe('fingers on clay', () => {
  test('the wall gives way as far as it is pressed', () => {
    const f = new Fingers()
    run(f, [finger({ pressure: 0.8 })], 0.4)
    expect(f.touches).toHaveLength(1)
    expect(f.touches[0]!.press).toBeCloseTo(0.8, 2)
  })

  test('a wall that is let go springs back past its place, cools and is forgotten', () => {
    const f = new Fingers()
    run(f, [finger()], 0.4)
    let deepest = 1
    for (let i = 0; i < 40; i++) {
      f.step([], turning(0.25), 0, 1 / 60)
      deepest = Math.min(deepest, f.touches[0]?.press ?? 0)
    }
    expect(deepest).toBeLessThan(-0.01)
    run(f, [], 2)
    expect(f.touches).toHaveLength(0)
  })

  test('the warm spot travels on with the wheel once the finger is gone', () => {
    const f = new Fingers()
    run(f, [finger()], 0.2, 0.5)
    expect(f.touches[0]!.angle).toBe(0.1)
    f.step([], turning(0.5), 0, 0.1)
    expect(f.touches[0]!.angle).toBeCloseTo(0.05)
  })

  test('a moving finger stays one finger', () => {
    const f = new Fingers()
    for (let i = 0; i < 60; i++) f.step([finger({ angle: 0.98 + i * 0.001, v: 0.3 + i * 0.005 })], turning(0.2), 0, 1 / 60)
    expect(f.touches).toHaveLength(1)
  })

  test('the finger of somebody else never looks like the own one', () => {
    const f = new Fingers()
    run(f, [finger(), finger({ by: 'AI' })], 0.1)
    const [mine, theirs] = f.touches
    expect(theirs!.gleam).toBe(GLEAM.laser)
    expect(theirs!.color).not.toEqual(mine!.color)
  })

  test('earth shines in the colour of the clay in hand', () => {
    const f = new Fingers()
    run(f, [finger({ element: 'earth' })], 0.05)
    expect(f.touches[0]!.color[0]).toBeGreaterThan(f.touches[0]!.color[2] * 5)
  })

  test('never holds more fingers than the shaders have room for', () => {
    const f = new Fingers()
    for (let i = 0; i < 40; i++) run(f, [finger({ v: (i % 10) / 10, angle: (i * 0.37) % 1 })], 0.02)
    expect(f.touches.length).toBeLessThanOrEqual(MAX_TOUCHES)
  })

  test('a slow frame does not fling the wall away', () => {
    const f = new Fingers()
    f.step([finger()], turning(0), 0, 0.1)
    for (let i = 0; i < 20; i++) f.step([], turning(0), 0, 0.1)
    for (const t of f.touches) expect(Math.abs(t.press)).toBeLessThan(0.5)
  })

  test('only the part under the hand gets ready for it', () => {
    const f = new Fingers()
    let e = f.eagerness(1, { vessel: 1, zone: 'rim' }, 0.5)
    expect(e[1]).toBeGreaterThan(0.99)
    expect(e[0]! + e[2]! + e[3]! + e[4]! + e[5]!).toBe(0)
    expect(f.eagerness(2, { vessel: 1, zone: 'rim' }, 0.5)[1]).toBe(0)
    e = f.eagerness(1, null, 2)
    expect(e[1]).toBeLessThan(0.001)
  })
})
