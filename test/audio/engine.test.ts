import { describe, expect, test } from 'vitest'
import { COLS, type ClayId, type Vessel, type World } from '../../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld, ring } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { createRng } from '../../src/core/rng.ts'
import { ENGINE_LATENCY, Engine } from '../../src/audio/engine.ts'
import { mirror } from '../../src/audio/messages.ts'
import { renderWorld } from '../../src/audio/offline.ts'

const RATE = 48000
/** Far below what 24 bits can hold. */
const SILENCE = 1e-9
const alone = (draw: (v: Vessel, tooth: (k: number) => number) => void, over: Partial<World> = {}): World => {
  const world: World = { ...fixtureWorld(), links: [], space: 0, bpm: 120, ...over }
  const v = bareVessel(1, '試', 0, 0, 0)
  v.heat = v.wet = 0
  const teeth = teethOf(v, world)
  draw(v, (k) => teeth.v[k]!)
  return { ...world, vessels: [v] }
}
/** Seconds at which the sound first exceeds a share of its peak. */
const onset = (x: Float32Array, share = 0.05, from = 0): number => {
  let peak = 0
  for (let i = from; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!))
  for (let i = from; i < x.length; i++) if (Math.abs(x[i]!) > peak * share) return i / RATE
  return NaN
}
const peakOf = (x: Float32Array, a = 0, b = Infinity): number => {
  let peak = 0
  for (let i = Math.floor(a * RATE); i < Math.min(x.length, b * RATE); i++) peak = Math.max(peak, Math.abs(x[i]!))
  return peak
}

/** How strong one pitch is in a sound. */
const pitchIn = (x: Float32Array, hz: number): number => {
  let [re, im] = [0, 0]
  for (let i = 0; i < x.length; i++) {
    // The window keeps a loud neighbour from leaking in.
    const s = x[i]! * (1 - Math.cos((2 * Math.PI * i) / x.length))
    re += s * Math.cos((2 * Math.PI * hz * i) / RATE)
    im += s * Math.sin((2 * Math.PI * hz * i) / RATE)
  }
  return Math.hypot(re, im) / x.length
}

describe('what is seen is what is heard', () => {
  test('a mark sounds within 3 ms of the moment it reaches the comb', () => {
    for (const clay of [0, 3, 5] as ClayId[])
      for (const u of [0, 0.25, 0.7]) {
        // Four beats at 120 bpm: one turn is two seconds.
        const { left } = renderWorld(alone((v, t) => dab(v.field, clay, u, t(16), 0.9, 0.02)), 2)
        const at = onset(left)
        expect(Math.abs(at - Math.round(u * COLS) / COLS * 2), `clay ${clay} at ${u}`).toBeLessThan(0.003)
      }
  })

  test('twisting the wall delays what stands above the middle and hurries what lies below', () => {
    const at = (k: number): number => {
      const w = alone((v, t) => dab(v.field, 0, 0.5, t(k), 0.9, 0.02))
      w.vessels[0]!.twist = 0.5
      const v = teethOf(w.vessels[0]!, w).v[k]!
      return onset(renderWorld(w, 2).left) - (0.5 + 0.5 * (v - 0.5)) * 2
    }
    expect(Math.abs(at(28))).toBeLessThan(0.003)
    expect(Math.abs(at(5))).toBeLessThan(0.003)
  })

  test('no mark is ever skipped, wherever it falls on the grid of blocks', () => {
    const { left } = renderWorld(alone((v, t) => {
      for (let i = 0; i < 16; i++) dab(v.field, 3, i / 16, t(20), 0.9, 0.006)
    }), 8)
    for (let i = 1; i < 64; i++) expect(peakOf(left, i * 0.125, i * 0.125 + 0.02), `strike ${i}`).toBeGreaterThan(0.05)
  })

  test('a bare wall is silent', () => {
    const { left, right } = renderWorld(alone(() => {}), 2)
    expect(peakOf(left) + peakOf(right)).toBeLessThan(SILENCE)
  })

  test('dents left by fingers make no sound', () => {
    const { left } = renderWorld(alone((v, t) => dab(v.field, 7, 0.2, t(16), 0.9, 0.05)), 2)
    expect(peakOf(left)).toBeLessThan(SILENCE)
  })

  test('nothing sounds before the fire is lit, and the marks stop with the fire', () => {
    const w = alone((v, t) => ring(v.field, 5, t(16), 0.9))
    w.vessels[0]!.kindled = false
    expect(peakOf(renderWorld(w, 1).left)).toBeLessThan(SILENCE)
    w.vessels[0]!.kindled = true
    w.vessels[0]!.burn = 1
    const { left, events } = renderWorld(w, 4)
    expect(peakOf(left, 1, 2)).toBeGreaterThan(0.05)
    expect(peakOf(left, 2.1, 2.12)).toBeLessThan(peakOf(left, 1, 2) * 0.12)
    expect(events.map((e) => e.kind)).toEqual(['ignite', 'out', 'end'])
  })

  test('the downbeat after the last turn is not struck any more', () => {
    const w = alone((v, t) => dab(v.field, 3, 0, t(3), 0.95, 0.01))
    w.vessels[0]!.burn = 2
    const { left } = renderWorld(w, 5)
    expect(peakOf(left, 2, 2.1)).toBeGreaterThan(0.2)
    expect(peakOf(left, 4, 4.03)).toBeLessThan(0.02)
  })
})

describe('the same every time', () => {
  test('a world always gives the same samples', () => {
    const a = renderWorld(fixtureWorld(), 3)
    const b = renderWorld(fixtureWorld(), 3)
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true)
  })

  test('however the buffers are cut', () => {
    const play = (cut: () => number): Float32Array => {
      const engine = new Engine(RATE)
      for (const m of mirror(fixtureWorld())) engine.post(m)
      engine.post({ kind: 'play' })
      const out = new Float32Array(20000)
      const right = new Float32Array(20000)
      for (let i = 0; i < out.length; ) {
        const n = Math.min(cut(), out.length - i)
        engine.process(out.subarray(i, i + n), right.subarray(i, i + n))
        i += n
      }
      return out
    }
    const rng = createRng(4)
    const whole = play(() => 20000)
    expect(play(() => 128)).toEqual(whole)
    expect(play(() => 1 + Math.floor(rng() * 500))).toEqual(whole)
  })
})

describe('hands on the wheel', () => {
  const engineOf = (world: World): { engine: Engine; run: (seconds: number) => Float32Array } => {
    const engine = new Engine(RATE)
    for (const m of mirror(world)) engine.post(m)
    const run = (seconds: number): Float32Array => {
      const l = new Float32Array(Math.round(seconds * RATE))
      engine.process(l, new Float32Array(l.length))
      return l
    }
    return { engine, run }
  }

  test('several fingers on one wall sound together, each until it is lifted', () => {
    const world = alone((v) => void (v.kindled = false))
    const teeth = teethOf(world.vessels[0]!, world)
    const { engine, run } = engineOf(world)
    const chord = [10, 14, 18]
    // Struck first, held after: the last half second is what the fingers themselves keep going.
    const heard = (): number[] => {
      const held = run(2).subarray(1.5 * RATE)
      return chord.map((k) => pitchIn(held, teeth.hz[k]!))
    }
    chord.forEach((k, finger) => engine.post({ kind: 'touch', id: 1, clay: 0, v: teeth.v[k]!, pressure: 0.5, finger }))
    const all = heard()
    for (const level of all) expect(level).toBeGreaterThan(0.005)
    engine.post({ kind: 'release', id: 1, finger: 1 })
    run(4)
    const two = heard()
    expect(two[1]).toBeLessThan(all[1]! * 0.05)
    expect(two[0]).toBeGreaterThan(all[0]! * 0.5)
    expect(two[2]).toBeGreaterThan(all[2]! * 0.5)
    engine.post({ kind: 'release', id: 1 })
    run(8)
    for (const [i, level] of heard().entries()) expect(level).toBeLessThan(all[i]! * 0.05)
  })

  test('a finger sounds as soon as it touches, on a bare and unlit wall too', () => {
    const { engine, run } = engineOf(alone((v) => void (v.kindled = false)))
    run(0.1)
    engine.post({ kind: 'touch', id: 1, clay: 5, v: 0.5, pressure: 0.8 })
    expect(onset(run(0.3))).toBeLessThan(0.006 + ENGINE_LATENCY / RATE)
    engine.post({ kind: 'release', id: 1 })
    run(0.5)
    expect(peakOf(run(0.2))).toBeLessThan(0.001)
  })

  test('a scan makes the wall answer once from foot to rim, even while nothing burns', () => {
    const { engine, run } = engineOf(alone((v, t) => {
      v.kindled = false
      dab(v.field, 5, 0.1, t(3), 0.9, 0.02)
      dab(v.field, 5, 0.8, t(28), 0.9, 0.02)
    }))
    run(0.2)
    engine.post({ kind: 'ping', id: 1, force: 1 })
    const heard = run(1.5)
    const foot = onset(heard)
    expect(foot).toBeLessThan(0.15)
    expect(onset(heard, 0.3, Math.round((foot + 0.4) * RATE))).toBeGreaterThan(0.52)
    expect(peakOf(run(2), 1)).toBeLessThan(0.001)
  })

  test('an empty vessel answers a knock', () => {
    const { engine, run } = engineOf(alone((v) => void (v.kindled = false)))
    run(0.1)
    engine.post({ kind: 'knock', id: 1, v: 0.5, force: 0.8 })
    expect(peakOf(run(0.3))).toBeGreaterThan(0.05)
  })
})

describe('an ear inside a vessel', () => {
  /** A drone on the left and one with a bright partial on the right, both for ever. */
  const pair = (): World => {
    const world: World = { ...fixtureWorld(), links: [], space: 0, bpm: 120 }
    const vessels = [1, 2].map((id): Vessel => ({ ...bareVessel(id, `${id}`, id === 1 ? -4 : 4, 0, 5), wet: 0, heat: 0 }))
    const [low, high] = [teethOf(vessels[0]!, world).v[8]!, teethOf(vessels[1]!, world).v[30]!]
    ring(vessels[0]!.field, 5, low, 0.7)
    ring(vessels[1]!.field, 5, high, 0.7)
    return { ...world, vessels }
  }
  const heard = (attend: (engine: Engine, second: number) => void, seconds = 4): { left: Float32Array; right: Float32Array } => {
    const engine = new Engine(RATE)
    for (const m of mirror(pair())) engine.post(m)
    engine.post({ kind: 'play' })
    const [left, right] = [new Float32Array(seconds * RATE), new Float32Array(seconds * RATE)]
    for (let at = 0; at < left.length; at += RATE / 10) {
      attend(engine, at / RATE)
      engine.process(left.subarray(at, at + RATE / 10), right.subarray(at, at + RATE / 10))
    }
    return { left, right }
  }
  const hz = (k: number, i: 0 | 1): number => teethOf(pair().vessels[i]!, pair()).hz[k]!
  const last = (x: Float32Array): Float32Array => x.subarray(x.length - RATE)

  test('hears the others through its wall: softer, and dull', () => {
    const open = heard(() => {})
    const shut = heard((engine) => engine.post({ kind: 'attend', id: 1 }))
    expect(pitchIn(last(shut.right), hz(30, 1))).toBeLessThan(0.45 * pitchIn(last(open.right), hz(30, 1)))
    // The vessel itself has come to the middle, and is as loud as it was.
    const both = (s: typeof open, pitch: number): number => Math.hypot(pitchIn(last(s.left), pitch), pitchIn(last(s.right), pitch))
    expect(both(shut, hz(8, 0)) / both(open, hz(8, 0))).toBeGreaterThan(0.8)
    expect(both(shut, hz(8, 0)) / both(open, hz(8, 0))).toBeLessThan(1.25)
    expect(pitchIn(last(shut.right), hz(8, 0)) / pitchIn(last(shut.left), hz(8, 0))).toBeGreaterThan(0.85)
  })

  test('and everything as before once it is out again', () => {
    const open = heard(() => {})
    const back = heard((engine, second) => engine.post({ kind: 'attend', id: second < 1.5 ? 1 : null }))
    for (const [k, i] of [[8, 0], [30, 1]] as const) expect(pitchIn(last(back.left), hz(k, i)) / pitchIn(last(open.left), hz(k, i))).toBeCloseTo(1, 1)
  })

  test('nothing cracks on the way in and out', () => {
    const steps = ({ left }: { left: Float32Array }): number => {
      let most = 0
      for (let i = RATE; i < left.length; i++) most = Math.max(most, Math.abs(left[i]! - left[i - 1]!))
      return most
    }
    expect(steps(heard((engine, second) => engine.post({ kind: 'attend', id: Math.floor(second / 0.7) % 2 ? 2 : null })))).toBeLessThan(1.4 * steps(heard(() => {})))
  })
})

describe('what is taken away', () => {
  /** How sharply the curve breaks: near nothing for the sung clays, a multiple of it where a sound is cut off. */
  const kink = (x: Float32Array): number => {
    let most = 0
    for (let i = 3; i < x.length; i++) most = Math.max(most, Math.abs(x[i]! - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]!))
    return most
  }
  const humming = (clay: ClayId): { engine: Engine; run: (seconds: number) => Float32Array } => {
    const engine = new Engine(RATE)
    for (const m of mirror(alone((v, t) => ring(v.field, clay, t(16), 0.7)))) engine.post(m)
    engine.post({ kind: 'play' })
    return {
      engine,
      run(seconds) {
        const l = new Float32Array(Math.round(seconds * RATE))
        engine.process(l, new Float32Array(l.length))
        return l
      },
    }
  }

  test.each([['jade', 1], ['copper', 2]] as const)('fades instead of breaking off: %s', (_, clay) => {
    for (const farewell of [{ kind: 'sunk', id: 1 }, { kind: 'reset' }] as const) {
      const { engine, run } = humming(clay)
      run(1)
      const before = run(0.5)
      expect(peakOf(before)).toBeGreaterThan(0.01)
      engine.post(farewell)
      expect(kink(run(0.5))).toBeLessThan(2 * kink(before))
      expect(peakOf(run(0.1))).toBeLessThan(1e-4)
    }
  })

  test('makes room at once for another vessel of the same number', () => {
    const { engine, run } = humming(1)
    run(1)
    engine.post({ kind: 'reset' })
    for (const m of mirror(alone((v, t) => ring(v.field, 2, t(3), 0.7)))) engine.post(m)
    engine.post({ kind: 'play' })
    expect(engine.given().get(1)).toBe(0)
    run(0.5)
    expect(peakOf(run(0.5))).toBeGreaterThan(0.01)
    expect([...engine.given().keys()]).toEqual([1])
  })
})
