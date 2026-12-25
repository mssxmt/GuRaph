import { describe, expect, test } from 'vitest'
import { CLAYS, COLS, ROWS, type Runtime, type VesselRuntime, type World } from '../../src/core/contract.ts'
import { createWorkshop } from '../../src/core/workshop.ts'
import { createDrift } from '../../src/grow/drift.ts'
import { grow } from '../../src/grow/grow.ts'
import { createGhost } from '../../src/link/ghost.ts'
import { measure, perform } from '../../src/link/hear.ts'
import { worldInWords } from '../../src/link/words.ts'

const FRAME = 1 / 20

/** Lets the hand of nobody work on a piece for some minutes of its own time. */
function leave(world: World, minutes: number, mood: number, watch?: (runtime: Runtime) => void) {
  const shop = createWorkshop(world)
  const ghost = createGhost(shop)
  const drift = createDrift(shop, ghost, 11)
  Object.assign(drift, { on: true, mood })
  const lit = (id: number): VesselRuntime => ({
    phase: 0, rate: 1, burning: shop.world.vessels.find((v) => v.id === id)?.kindled ?? false, glow: 1, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0,
    gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
  })
  const runtime: Runtime = { time: 0, beat: 0, playing: true, vessels: new Map(world.vessels.map((v) => [v.id, lit(v.id)])), embers: [], streams: new Map(), level: 0 }
  let changes = 0
  shop.subscribe(() => void changes++)
  for (let t = 0; t < minutes * 60; t += FRAME) {
    runtime.beat = (t * shop.world.bpm) / 60
    watch?.(runtime)
    drift.step(FRAME, runtime, null)
    ghost.step(FRAME)
  }
  return { shop, ghost, drift, runtime, changes: () => changes }
}
const cover = (world: World): number =>
  world.vessels.reduce((sum, v) => sum + v.field.subarray(0, CLAYS * ROWS * COLS).reduce((n, x) => n + (x > 0.08 ? 1 : 0), 0), 0)

describe('left to itself', () => {
  test.each([0.05, 0.4, 0.7, 1])('a piece becomes another one, but neither fills up nor falls silent (%f)', (mood) => {
    const world = grow(31, mood)
    const [was, before] = [worldInWords(world), cover(world)]
    const { shop } = leave(world, 4, mood)
    expect(worldInWords(shop.world)).not.toBe(was)
    expect(cover(shop.world) / before).toBeGreaterThan(0.45)
    expect(cover(shop.world) / before).toBeLessThan(2.2)
    const heard = measure(perform(shop.world, 6), shop.world.bpm)
    expect(heard.loudness).toBeGreaterThan(-24)
    expect(heard.loudness).toBeLessThan(-10)
  }, 20_000)

  test('begins its changes on the bar, one at a time', () => {
    const starts: number[] = []
    let busy = false
    const world = grow(4, 0.4)
    const shop = createWorkshop(world)
    const ghost = createGhost(shop)
    const drift = createDrift(shop, ghost, 3)
    drift.on = true
    const runtime: Runtime = { time: 0, beat: 0, playing: true, vessels: new Map(), embers: [], streams: new Map(), level: 0 }
    for (let t = 0; t < 120; t += FRAME) {
      runtime.beat = (t * world.bpm) / 60
      drift.step(FRAME, runtime, null)
      if (ghost.working && !busy) starts.push(runtime.beat % 4)
      busy = ghost.working
      ghost.step(FRAME)
    }
    expect(starts.length).toBeGreaterThan(8)
    expect(starts.length).toBeLessThan(26)
    for (const beat of starts) expect(beat).toBeLessThan((FRAME * world.bpm) / 60 + 1e-6)
  })

  test('does nothing while the music has stopped, and leaves the vessel in the player\'s hand alone', () => {
    const world = grow(4, 0.4)
    const { changes } = leave(world, 1, 0.4, (r) => void (r.playing = false))
    expect(changes()).toBe(0)

    const shop = createWorkshop(grow(4, 0.4))
    const ghost = createGhost(shop)
    const drift = createDrift(shop, ghost, 3)
    drift.on = true
    const held = shop.world.vessels[0]!
    const runtime: Runtime = { time: 0, beat: 0, playing: true, vessels: new Map(), embers: [], streams: new Map(), level: 0 }
    let touched = 0
    shop.subscribe((c) => void ('id' in c && c.id === held.id && touched++))
    for (let t = 0; t < 180; t += FRAME) {
      runtime.beat = (t * shop.world.bpm) / 60
      drift.step(FRAME, runtime, held.id)
      ghost.step(FRAME)
    }
    expect(touched).toBe(0)
  })
})
