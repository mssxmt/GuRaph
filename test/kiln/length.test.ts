import { describe, expect, test } from 'vitest'
import { Engine } from '../../src/audio/engine.ts'
import { mirror } from '../../src/audio/messages.ts'
import type { Link, Vessel, World } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { asPlayed, lengthOf } from '../../src/kiln/length.ts'

const vessel = (id: number, over: Partial<Vessel> = {}): Vessel => ({ ...bareVessel(id, `器${id}`, id * 2, 0, 1), ...over })
const fire = (id: number, from: number, to: number, beats: number, amount = 1): Link =>
  ({ id, kind: 'fire', from, to, amount, beats, path: [], zone: 'foot' })
const room = (vessels: Vessel[], links: Link[] = [], over: Partial<World> = {}): World => ({
  version: 1, seed: 3, title: '', bpm: 120, scale: 'ritsu', root: 2, space: 0.5, dusk: null, vessels, links, ...over,
})

describe('a piece whose fire never goes out', () => {
  test('one vessel lasts one turn, and then what rings on', () => {
    const l = lengthOf(room([vessel(1, { beats: 8 })]))
    expect(l.ending).toBe('round')
    expect(l.beats).toBe(8)
    expect(l.music).toBeCloseTo(4, 6)
    expect(l.seconds).toBeGreaterThan(l.music + 9)
  })
  test('several loops last until all of them are at their beginning again', () => {
    expect(lengthOf(room([vessel(1, { beats: 3 }), vessel(2, { beats: 8 }), vessel(3, { beats: 0.5 })])).beats).toBe(24)
  })
  test('a wheel that spins twice as fast comes round in half the beats', () => {
    expect(lengthOf(room([vessel(1, { beats: 8, speed: 2 })])).beats).toBe(4)
    expect(lengthOf(room([vessel(1, { beats: 8, speed: 1.5 })])).beats).toBeCloseTo(16 / 3, 6)
  })
  test('loops that would take hours to meet are left after 64 bars', () => {
    const l = lengthOf(room([5, 7, 9, 11, 13].map((beats, i) => vessel(i + 1, { beats }))))
    expect(l).toMatchObject({ ending: 'cut', beats: 256 })
  })
  test('a vessel that is not burning has no say in it', () => {
    expect(lengthOf(room([vessel(1, { beats: 4 }), vessel(2, { beats: 7, kindled: false })])).beats).toBe(4)
  })
  test('but it has when the sound runs through it: its turning wall is heard', () => {
    const water: Link = { id: 1, kind: 'water', from: 1, to: 2, amount: 0.7, beats: 0, path: [], zone: 'mouth' }
    expect(lengthOf(room([vessel(1, { beats: 4 }), vessel(2, { beats: 7, kindled: false })], [water])).beats).toBe(28)
  })
  test('a wheel at audio rate is a timbre, not a loop', () => {
    expect(lengthOf(room([vessel(1, { beats: 8 }), vessel(2, { beats: 4, speed: 317.3 })])).beats).toBe(8)
  })
  test('a wheel that stands still does not make it endless', () => {
    const l = lengthOf(room([vessel(1, { beats: 8, speed: 0 })]))
    expect(l.beats).toBeGreaterThan(0)
    expect(l.beats).toBeLessThanOrEqual(64)
  })
  test('what comes before the last fire is heard once, then one round of the rest', () => {
    // 4 beats, 2 on the way, then six beats for ever.
    const l = lengthOf(room([vessel(1, { burn: 1 }), vessel(2, { beats: 6, kindled: false })], [fire(1, 1, 2, 2)]))
    expect(l).toMatchObject({ ending: 'round', beats: 12 })
  })
  test('a fire that wanders in a circle lasts until it is back', () => {
    const l = lengthOf(room(
      [vessel(1, { burn: 2, beats: 4 }), vessel(2, { burn: 1, beats: 3, kindled: false })], [fire(1, 1, 2, 5), fire(2, 2, 1, 4)],
    ))
    expect(l).toMatchObject({ ending: 'round', beats: 8 + 5 + 3 + 4 })
  })
  test('and until everything else is back at its beginning too', () => {
    const l = lengthOf(room(
      [vessel(1, { burn: 2, beats: 4 }), vessel(2, { burn: 1, beats: 3, kindled: false }), vessel(3, { beats: 8 })],
      [fire(1, 1, 2, 5), fire(2, 2, 1, 4)],
    ))
    expect(l).toMatchObject({ ending: 'round', beats: 40 })
  })
  test('at any tempo', () => {
    for (const bpm of [83, 97.3, 141]) {
      const l = lengthOf(room(
        [vessel(1, { burn: 2, beats: 1 }), vessel(2, { burn: 3, beats: 0.25, kindled: false }), vessel(3, { beats: 2 })],
        [fire(1, 1, 2, 5), fire(2, 2, 1, 4)], { bpm },
      ))
      expect(l.ending).toBe('round')
      // The circle takes 11.75 beats; the wheel of two beats is at its beginning after eight of them.
      expect(l.beats).toBeCloseTo(94, 6)
    }
  })
  test('a short loop is heard several times when a least length is asked for, always whole rounds', () => {
    const l = lengthOf(room([vessel(1, { beats: 8 })]), 15)
    expect(l).toMatchObject({ ending: 'round', beats: 32 })
    expect(lengthOf(room([vessel(1, { beats: 32 })]), 15).beats).toBe(32)
  })
})

describe('a piece whose fire goes out', () => {
  test('lasts until the last vessel has burnt out', () => {
    const l = lengthOf(room([vessel(1, { burn: 2, beats: 4 }), vessel(2, { burn: 1, beats: 3, kindled: false })], [fire(1, 1, 2, 5)]))
    expect(l.ending).toBe('out')
    expect(l.beats).toBeCloseTo(16, 6)
    expect(l.music).toBeCloseTo(8, 6)
  })
  test('is not repeated to reach a least length', () => {
    expect(lengthOf(room([vessel(1, { burn: 1 })]), 60).beats).toBeCloseTo(4, 6)
  })
  test('is never longer than ten minutes, with what rings on', () => {
    const l = lengthOf(room([vessel(1, { burn: 64, beats: 32 })]))
    expect(l.ending).toBe('cut')
    expect(l.seconds).toBeLessThanOrEqual(600)
    expect(l.seconds).toBeGreaterThan(590)
  })
  test('chance decides as it does in the performance itself', () => {
    const world = room([
      vessel(1, { burn: 1, beats: 1 }), vessel(2, { burn: 1, beats: 2, kindled: false }), vessel(3, { burn: 1, beats: 0.5, kindled: false }),
    ], [fire(1, 1, 2, 1, 0.8), fire(2, 2, 1, 1, 0.8), fire(3, 1, 3, 1, 0.6), fire(4, 3, 1, 2, 0.6)], { bpm: 300, seed: 11 })
    const l = lengthOf(world)
    expect(l.ending).toBe('out')
    const engine = new Engine(48000)
    for (const m of mirror(world)) engine.post(m)
    engine.post({ kind: 'play' })
    const n = Math.ceil((l.music + 1) * 48000)
    engine.process(new Float32Array(n), new Float32Array(n))
    const end = engine.drain().filter((e) => e.kind === 'end')
    expect(end).toHaveLength(1)
    expect(l.beats).toBeCloseTo(end[0]!.beat, 6)
  })
})

describe('a piece in which nothing burns', () => {
  test('has no length', () => {
    expect(lengthOf(room([vessel(1, { kindled: false })]))).toMatchObject({ ending: 'dark', beats: 0, music: 0, seconds: 0 })
    expect(lengthOf(room([]))).toMatchObject({ ending: 'dark', seconds: 0 })
  })
  test('is played as the space bar would: what no fire leads to is lit', () => {
    const world = room([vessel(1, { kindled: false, burn: 1 }), vessel(2, { kindled: false, burn: 1 })], [fire(1, 1, 2, 3)])
    const played = asPlayed(world)
    expect(played.vessels.map((v) => v.kindled)).toEqual([true, false])
    expect(world.vessels[0]!.kindled).toBe(false)
    expect(lengthOf(played)).toMatchObject({ ending: 'out' })
  })
  test('a circle of fires without a beginning starts at the first vessel', () => {
    const world = room([vessel(1, { kindled: false, burn: 1 }), vessel(2, { kindled: false, burn: 1 })], [fire(1, 1, 2, 3), fire(2, 2, 1, 3)])
    expect(asPlayed(world).vessels.map((v) => v.kindled)).toEqual([true, false])
  })
  test('a piece that has a fire of its own is left as it is', () => {
    const world = room([vessel(1), vessel(2, { kindled: false })])
    expect(asPlayed(world)).toBe(world)
  })
})

test('the whole is a whole number of film frames', () => {
  for (const bpm of [84, 97, 133.7]) {
    const { seconds } = lengthOf(room([vessel(1, { beats: 7 })], [], { bpm }))
    expect(seconds * 60).toBeCloseTo(Math.round(seconds * 60), 6)
  }
})

test('deep rooms are given the time they need to fall silent', () => {
  const tail = (space: number): number => {
    const l = lengthOf(room([vessel(1)], [], { space }))
    return l.seconds - l.music
  }
  expect(tail(1)).toBeGreaterThan(tail(0) + 3)
})
