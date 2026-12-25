import { describe, expect, test } from 'vitest'
import type { ClayId } from '../../src/core/contract.ts'
import { fixtureWorld } from '../../src/core/fixture.ts'
import { createRng } from '../../src/core/rng.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { Air, BLOCK } from '../../src/audio/air.ts'
import { Engine } from '../../src/audio/engine.ts'
import { Master } from '../../src/audio/master.ts'
import { Scribe } from '../../src/audio/messages.ts'
import { renderWorld } from '../../src/audio/offline.ts'
import { makeVoice } from '../../src/audio/pot.ts'
import { Hits } from '../../src/audio/voice.ts'
import { STUDIES } from '../../tools/studies.ts'

const peakOf = (x: Float32Array): number => x.reduce((a, b) => Math.max(a, Math.abs(b)), 0)

describe('nothing breaks it', () => {
  test('water and wind running in rings stay finite and bounded', () => {
    const w = fixtureWorld()
    w.vessels.forEach((v) => {
      v.heat = 0.9
      v.wet = 1
    })
    w.links = []
    let id = 1
    for (const kind of ['water', 'wind'] as const)
      for (const [from, to] of [[1, 2], [2, 3], [3, 1], [2, 1]] as const)
        for (const zone of kind === 'wind' ? (['mouth', 'foot'] as const) : (['mouth'] as const))
          w.links.push({ id: id++, kind, from, to, amount: 1, beats: 0, path: [], zone })
    const { left, right } = renderWorld(w, 12)
    for (const x of [left, right]) {
      expect(x.every(Number.isFinite)).toBe(true)
      expect(peakOf(x)).toBeLessThan(0.9)
    }
  })

  test('any order of clumsy gestures leaves the sound finite', () => {
    const rng = createRng(12)
    const shop = createWorkshop(fixtureWorld())
    const engine = new Engine(48000)
    const scribe = new Scribe((m) => engine.post(m))
    scribe.begin(shop.world)
    shop.subscribe((c) => scribe.note(c, shop))
    engine.post({ kind: 'play' })
    const l = new Float32Array(1500)
    const r = new Float32Array(1500)
    const any = (): number => shop.world.vessels[Math.floor(rng() * shop.world.vessels.length)]?.id ?? 1
    const at = (): { u: number; v: number } => ({ u: rng() * 2 - 0.5, v: rng() })
    const acts: (() => void)[] = [
      () => shop.lay(any(), Math.floor(rng() * 6) as ClayId, at(), at()),
      () => shop.push(any(), at(), rng() - 0.5, rng() - 0.5, rng()),
      () => shop.setHeight(any(), rng() * 5),
      () => shop.setTwist(any(), rng() * 8 - 4),
      () => shop.setLean(any(), rng() * 2),
      () => shop.spin(any(), 10 ** (rng() * 4)),
      () => shop.setBeats(any(), rng() * 40),
      () => shop.heat(any(), rng()),
      () => void shop.shatter(any(), rng()),
      () => void shop.pour(any(), any(), rng()),
      () => void shop.blow(any(), any(), (['mouth', 'rim', 'body', 'foot'] as const)[Math.floor(rng() * 4)]!, rng()),
      () => void shop.trail(any(), any()),
      () => void shop.raise(rng() * 8 - 4, rng() * 8 - 4, Math.floor(rng() * 6) as ClayId),
      () => shop.world.vessels.length > 2 && shop.sink(any()),
      () => shop.tune((['bohlen', 'harmonic', 'slendro', 'ritsu'] as const)[Math.floor(rng() * 4)]!, Math.floor(rng() * 12)),
      () => shop.setSpace(rng()),
      () => shop.setTempo(20 + rng() * 280),
      () => void shop.undo(),
      () => engine.post({ kind: 'hold', id: any(), held: rng() < 0.5 }),
      () => engine.post({ kind: 'scrub', id: any(), turns: rng() * 4 - 2 }),
      () => engine.post({ kind: 'touch', id: any(), clay: Math.floor(rng() * 6) as ClayId, v: rng(), pressure: rng(), finger: Math.floor(rng() * 6) }),
      () => engine.post({ kind: 'release', id: any(), finger: rng() < 0.3 ? undefined : Math.floor(rng() * 6) }),
      () => engine.post({ kind: 'ping', id: any(), force: rng() }),
      () => engine.post({ kind: 'ignite', id: any(), on: rng() < 0.7 }),
    ]
    for (let i = 0; i < 350; i++) {
      acts[Math.floor(rng() * acts.length)]!()
      scribe.flush()
      engine.process(l, r)
      expect(l.every(Number.isFinite) && r.every(Number.isFinite), `after ${i}`).toBe(true)
      expect(Math.max(peakOf(l), peakOf(r))).toBeLessThan(0.9)
    }
  }, 60_000)

  test('an obsidian wall spun up into a tone is still heard, and still when it slows down again', () => {
    const shop = createWorkshop(emptyWorld(5))
    const engine = new Engine(48000)
    const scribe = new Scribe((m) => engine.post(m))
    scribe.begin(shop.world)
    shop.subscribe((c) => scribe.note(c, shop))
    shop.setTempo(120)
    const { id } = shop.raise(0, 0, 3, 2)!
    shop.setBeats(id, 4)
    shop.rope(id, 3, 0.4, { pulses: 64, steps: 64 })
    shop.kindle(id, true)
    scribe.flush()
    engine.post({ kind: 'play' })
    const [l, r] = [new Float32Array(24_000), new Float32Array(24_000)]
    // Half a turn in a second … 128 of them, and back.
    for (const speed of [1, 8, 32, 50, 64, 80, 128, 256, 1]) {
      shop.spin(id, speed)
      scribe.flush()
      engine.process(l, r)
      engine.process(l, r)
      expect(peakOf(l), `at ${speed} times its pace`).toBeGreaterThan(0.01)
    }
  })

  test('strikes that follow each other faster than one of them fades do not pile up', () => {
    const air = new Air(48000)
    const mood = { wet: 0, heat: 0, whir: 0 }
    const [L, R, env] = [new Float32Array(BLOCK), new Float32Array(BLOCK), new Float32Array(BLOCK)]
    /** Peak over half a second of strikes so many samples apart. */
    const loudest = (gap: number): number => {
      const voice = makeVoice(air, 3, 440, 1)
      let peak = 0
      for (let t = 0; t < 24_000; t += BLOCK) {
        const hits = new Hits()
        for (let i = 0; i < BLOCK; i++) if ((t + i) % gap === 0) hits.add(i, 1, 0.05, 7)
        L.fill(0)
        R.fill(0)
        voice.render(env, 0, hits, mood, L, R)
        peak = Math.max(peak, peakOf(L), peakOf(R))
      }
      return peak
    }
    const one = loudest(1e9)
    for (const gap of [96, 48, 32, 24, 16, 8]) expect(loudest(gap), `${gap} samples apart`).toBeLessThan(4 * one)
  })

  test('a sound that is no number any more ends the engine, so that another can take over', () => {
    const [l, r] = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
    const master = new Master(new Air(48000))
    l[3] = NaN
    expect(() => master.process(l, r)).toThrow()
  })

  // An idle machine needs a fifth of real time for this. The bound is what must hold even on a busy one.
  test('eight vessels full of marks can be played as they sound', () => {
    const world = STUDIES.crowd!()
    renderWorld(world, 1)
    const t = performance.now()
    renderWorld(world, 3)
    expect((performance.now() - t) / 3000).toBeLessThan(0.9)
  })
})
