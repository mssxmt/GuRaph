import { describe, expect, test } from 'vitest'
import { renderWorld } from '../../src/audio/offline.ts'
import { blendShots, stillRuntime } from '../../src/audio/snapshot.ts'
import type { World } from '../../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld } from '../../src/core/fixture.ts'
import { RATE, lengthOf } from '../../src/kiln/length.ts'
import { Performer } from '../../src/kiln/perform.ts'

/** A drum on every beat of a loop, dry, so that each stroke stands alone. */
function clicks(beats = 4, burn = 0): World {
  const v = bareVessel(1, '時計', 0, 0, 3)
  v.beats = beats
  v.burn = burn
  v.wet = 0
  for (let i = 0; i < beats; i++) dab(v.field, 3, i / beats, 0.8, 0.95, 0.01, 1.4)
  return { ...fixtureWorld(), vessels: [v], links: [], space: 0, bpm: 120 }
}

const whole = (p: Performer, piece: number): { left: Float32Array; right: Float32Array; shots: Float64Array[] } => {
  const left = new Float32Array(p.samples)
  const right = new Float32Array(p.samples)
  const shots: Float64Array[] = []
  for (let at = 0; at < p.samples;) {
    const part = p.play(piece)
    left.set(part.left, at)
    right.set(part.right, at)
    shots.push(...part.shots)
    at += part.left.length
  }
  return { left, right, shots }
}

describe('a performance without a sound card', () => {
  test('is the same music as the offline rendering, at the same moments and equally loud', () => {
    const world = fixtureWorld()
    const { left } = new Performer(world, lengthOf(world)).play(6 * RATE)
    const plain = renderWorld(world, 6).left
    const loud = (x: Float32Array, i: number): number => Math.sqrt(x.subarray(i, i + 4800).reduce((sum, v) => sum + v * v, 0) / 4800)
    // The master of the plain one starts at another level and needs a moment.
    for (let i = RATE; i < 6 * RATE; i += 4800) expect(Math.abs(20 * Math.log10(loud(left, i) / loud(plain, i)))).toBeLessThan(1.5)
  })

  test('begins with silence or with music, but not with a thud', () => {
    const world = clicks()
    world.vessels[0]!.heat = 0.6
    world.vessels[0]!.offset = 0.1
    const { left } = new Performer(world, lengthOf(world)).play(2000)
    expect(Math.max(...left.map(Math.abs))).toBeLessThan(1e-4)
  })

  test('does not depend on how it is cut into pieces', () => {
    const world = clicks()
    const length = lengthOf(world)
    const a = whole(new Performer(world, length, 60), 48000)
    const b = whole(new Performer(world, length, 60), 12345)
    expect(b.left).toEqual(a.left)
    expect(b.shots).toEqual(a.shots)
  })

  test('has one picture per film frame, taken in the middle of it', () => {
    const world = clicks()
    const length = lengthOf(world)
    const { shots } = whole(new Performer(world, length, 60), 48000)
    expect(shots).toHaveLength(Math.round(length.seconds * 60))
    const runtime = stillRuntime()
    for (const k of [0, 1, 59, 60, 119]) {
      blendShots(shots[k]!, shots[k]!, 1, runtime)
      const t = (k + 0.5) / 60
      expect(runtime.time).toBeCloseTo(t, 9)
      expect(runtime.beat).toBeCloseTo(t * 2, 9)
      expect(runtime.vessels.get(1)!.phase).toBeCloseTo((t * 2) / 4, 9)
    }
  })

  test('the wheel stands where the sound says: a stroke is heard while its mark is at the comb', () => {
    const { left } = whole(new Performer(clicks(), lengthOf(clicks()), 60), 48000)
    for (let beat = 0; beat < 4; beat++) {
      const at = beat * 0.5 * RATE
      let before = 0
      for (let i = Math.max(0, at - 200); i < at - 2; i++) before = Math.max(before, Math.abs(left[i]!))
      let peak = 0
      for (let i = at; i < at + 400; i++) peak = Math.max(peak, Math.abs(left[i]!))
      const onset = left.subarray(at).findIndex((x) => Math.abs(x) > Math.max(before * 2, peak * 0.2))
      expect(peak).toBeGreaterThan(0.05)
      expect(onset / RATE).toBeLessThan(0.002)
    }
  })

  test('an endless piece is put out before its next downbeat, and rings on', () => {
    const world = clicks()
    const length = lengthOf(world)
    const p = new Performer(world, length, 60)
    const { left, shots } = whole(p, 48000)
    const end = Math.round(length.music * RATE)
    // With a wheel still burning the drum on the downbeat would be the loudest thing here.
    let after = 0
    for (let i = end; i < end + 4000; i++) after = Math.max(after, Math.abs(left[i]!))
    let peak = 0
    for (let i = 0; i < 4000; i++) peak = Math.max(peak, Math.abs(left[i]!))
    expect(after).toBeLessThan(peak * 0.1)
    const runtime = stillRuntime()
    blendShots(shots[Math.round(length.music * 60) + 2]!, shots[Math.round(length.music * 60) + 2]!, 1, runtime)
    expect(runtime.playing).toBe(false)
    expect(runtime.vessels.get(1)!.cooling).toBeGreaterThan(0.9)
  })

  test('a fire that goes out by itself is not cut short', () => {
    const world = clicks(4, 1)
    const p = new Performer(world, lengthOf(world))
    whole(p, 48000)
    expect(p.events.filter((e) => e.kind === 'end').map((e) => e.beat)).toEqual([4])
  })

  test('ends in silence', () => {
    const world = { ...fixtureWorld(), space: 1 }
    const { left, right } = whole(new Performer(world, lengthOf(world)), 48000)
    const last = Math.max(...left.subarray(-240).map(Math.abs), ...right.subarray(-240).map(Math.abs))
    expect(last).toBeLessThan(1e-4)
  })
})
