import { describe, expect, test } from 'vitest'
import type { Link } from '../../src/core/contract.ts'
import { Stage, type StageEvent, type WheelSpec } from '../../src/audio/stage.ts'

const spec = (over: Partial<WheelSpec> = {}): WheelSpec => ({
  beats: 4, speed: 1, offset: 0, lean: 0, twist: 0, burn: 0, kindled: false, ...over,
})
const fire = (id: number, from: number, to: number, beats: number, amount = 1): Link => ({
  id, kind: 'fire', from, to, beats, amount, path: [], zone: 'foot',
})
const DT = 64 / 48000
function run(stage: Stage, beats: number, each: () => void = () => {}): StageEvent[] {
  const until = stage.beat + beats
  while (stage.beat < until - 1e-9) {
    stage.advance(DT)
    each()
  }
  return stage.events.splice(0)
}
const at = (events: StageEvent[], kind: StageEvent['kind'], id?: number): number[] =>
  events.filter((e) => e.kind === kind && (id === undefined || ('id' in e && e.id === id))).map((e) => Math.round(e.beat * 1000) / 1000)

describe('fire', () => {
  test('burns for its number of turns, travels for its number of beats, and lights the next vessel', () => {
    const stage = new Stage()
    stage.set(1, spec({ burn: 2, kindled: true }))
    stage.set(2, spec({ beats: 3, burn: 1 }))
    stage.link(fire(1, 1, 2, 5))
    stage.play()
    const events = run(stage, 30)
    expect(at(events, 'ignite', 1)).toEqual([0])
    expect(at(events, 'out', 1)).toEqual([8])
    expect(at(events, 'ignite', 2)).toEqual([13])
    expect(at(events, 'out', 2)).toEqual([16])
    expect(at(events, 'end')).toEqual([16])
    expect(stage.playing).toBe(false)
  })

  test('a vessel lit by an ember starts from its downbeat, having glided there on the way', () => {
    const stage = new Stage()
    stage.set(1, spec({ burn: 1, kindled: true }))
    stage.set(2, spec({ beats: 7 }))
    stage.link(fire(1, 1, 2, 5))
    stage.play()
    let steepest = 0
    let before = stage.wheel(2)!.turns
    run(stage, 9, () => {
      const { turns } = stage.wheel(2)!
      steepest = Math.max(steepest, (turns - before) / DT)
      expect(turns).toBeGreaterThanOrEqual(before)
      before = turns
    })
    const w = stage.wheel(2)!
    expect(w.burning).toBe(true)
    expect(w.turns - Math.round(w.turns)).toBeCloseTo((stage.beat - 9) / 7, 6)
    expect(steepest).toBeLessThan(2)
  })

  test('two vessels joined in a ring hand the fire back and forth for ever', () => {
    const stage = new Stage()
    stage.set(1, spec({ burn: 1, kindled: true }))
    stage.set(2, spec({ burn: 1 }))
    stage.link(fire(1, 1, 2, 2))
    stage.link(fire(2, 2, 1, 2))
    stage.play()
    const events = run(stage, 48.01)
    expect(at(events, 'ignite', 1)).toEqual([0, 12, 24, 36, 48])
    expect(at(events, 'ignite', 2)).toEqual([6, 18, 30, 42])
  })

  test('a trail back to itself keeps a vessel burning while it hands fire to others', () => {
    const stage = new Stage()
    stage.set(1, spec({ burn: 2, kindled: true }))
    stage.set(2, spec({ burn: 1 }))
    stage.link(fire(1, 1, 1, 3))
    stage.link(fire(2, 1, 2, 1))
    stage.play()
    const events = run(stage, 24.5)
    expect(at(events, 'out', 1)).toEqual([])
    expect(at(events, 'ignite', 2)).toEqual([9, 17])
  })

  test('an ember reaching a burning vessel adds fuel instead of restarting it', () => {
    const stage = new Stage()
    stage.set(1, spec({ burn: 1, kindled: true }))
    stage.set(2, spec({ burn: 2, kindled: true }))
    stage.link(fire(1, 1, 2, 2))
    stage.play()
    const events = run(stage, 40)
    expect(at(events, 'ignite', 2)).toEqual([0])
    expect(at(events, 'out', 2)).toEqual([16])
  })

  test('a narrow trail catches about as often as its amount says, the same way for the same seed', () => {
    const count = (seed: number): number => {
      const stage = new Stage()
      stage.set(1, spec({ beats: 1, burn: 1, kindled: true }))
      stage.set(2, spec({ beats: 1, burn: 1 }))
      stage.link(fire(1, 1, 1, 1))
      stage.link(fire(2, 1, 2, 1, 0.3))
      stage.seed = seed
      stage.play()
      return at(run(stage, 400), 'ember').length - 400
    }
    expect(count(5)).toBe(count(5))
    expect(count(5) / 400).toBeGreaterThan(0.22)
    expect(count(5) / 400).toBeLessThan(0.38)
  })

  test('given more turns while it burns, it burns that much longer; given fewer, it still ends on a downbeat', () => {
    const burntOutAt = (change: (stage: Stage) => void): number => {
      const stage = new Stage()
      stage.bpm = 60
      stage.set(1, spec({ burn: 4, kindled: true }))
      stage.play()
      while (stage.beat < 6) stage.advance(0.01)
      change(stage)
      while (stage.wheel(1)!.burning && stage.beat < 100) stage.advance(0.01)
      return stage.beat
    }
    expect(burntOutAt(() => {})).toBeCloseTo(16, 1)
    expect(burntOutAt((s) => s.set(1, spec({ burn: 6, kindled: true })))).toBeCloseTo(24, 1)
    expect(burntOutAt((s) => s.set(1, spec({ burn: 3, kindled: true })))).toBeCloseTo(12, 1)
    expect(burntOutAt((s) => s.set(1, spec({ burn: 1, kindled: true })))).toBeCloseTo(8, 1)
    expect(burntOutAt((s) => s.set(1, spec({ burn: 0, kindled: true })))).toBeGreaterThan(99)
    expect(burntOutAt((s) => {
      s.set(1, spec({ burn: 0, kindled: true }))
      s.set(1, spec({ burn: 2, kindled: true }))
    })).toBeCloseTo(12, 1)
  })

  test('does not burn out under a hand that holds it', () => {
    const stage = new Stage()
    stage.set(1, spec({ burn: 1, kindled: true }))
    stage.play()
    run(stage, 3)
    stage.hold(1, true)
    expect(at(run(stage, 6), 'out')).toEqual([])
    stage.hold(1, false)
    expect(at(run(stage, 6), 'out')).toEqual([12])
  })
})

describe('wheels', () => {
  test('a loop of n beats turns once every n beats and stays locked to the world for ever', () => {
    const stage = new Stage()
    stage.set(1, spec({ beats: 3, offset: 0.25 }))
    stage.play()
    run(stage, 3000)
    expect(stage.wheel(1)!.turns).toBeCloseTo(stage.beat / 3 + 0.25, 6)
  })

  test('a palm stops the wheel within 0.15 s; let go, it finds the beat again without ever running backwards', () => {
    const stage = new Stage()
    stage.set(1, spec({ lean: 0.6 }))
    stage.play()
    run(stage, 5)
    stage.hold(1, true)
    run(stage, (0.15 * 96) / 60)
    const stopped = stage.wheel(1)!.turns
    run(stage, 2.3)
    expect(stage.wheel(1)!.turns).toBe(stopped)
    stage.hold(1, false)
    let before = stopped
    run(stage, (1.6 * 96) / 60, () => {
      expect(stage.wheel(1)!.turns).toBeGreaterThanOrEqual(before)
      before = stage.wheel(1)!.turns
    })
    const error = before - stage.beat / 4
    expect(Math.abs(error - Math.round(error))).toBeLessThan(0.004)
  })

  test('changing length, speed or offset never makes a wheel jump', () => {
    const stage = new Stage()
    stage.set(1, spec())
    stage.play()
    run(stage, 7)
    for (const change of [{ beats: 5 }, { beats: 5, speed: 2 }, { beats: 5, speed: 2, offset: 0.5 }, { beats: 16 }]) {
      stage.set(1, spec(change))
      let before = stage.wheel(1)!.turns
      run(stage, 4, () => {
        const now = stage.wheel(1)!.turns
        expect(now - before).toBeGreaterThanOrEqual(0)
        expect(now - before).toBeLessThan(DT * 8)
        before = now
      })
    }
  })

  test('a performance can be carried over to another stage in mid-flight', () => {
    const make = (): Stage => {
      const stage = new Stage()
      stage.set(1, spec({ burn: 1, kindled: true }))
      stage.set(2, spec({ beats: 3, burn: 2 }))
      stage.link(fire(1, 1, 2, 4))
      stage.link(fire(2, 2, 1, 1, 0.5))
      return stage
    }
    const a = make()
    a.seed = 9
    a.play()
    run(a, 5.5)
    const b = make()
    b.restore(structuredClone(a.save()))
    expect(run(b, 40).map((e) => [e.kind, Math.round(e.beat * 100)])).toEqual(run(a, 40).map((e) => [e.kind, Math.round(e.beat * 100)]))
    expect(b.wheel(2)!.turns).toBeCloseTo(a.wheel(2)!.turns, 9)
  })
})
