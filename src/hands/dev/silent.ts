import type { Runtime, SoundHost, VesselRuntime, Workshop } from '../../core/contract.ts'
import { lurch } from '../../core/geometry.ts'
import { clamp, ease } from '../../core/math.ts'

export interface SilentHost extends SoundHost {
  /** Every call that would have made or changed a sound. */
  readonly calls: { name: string; args: readonly unknown[] }[]
}

interface Wheel extends VesselRuntime {
  /** Steady turns, before lean makes them lurch. */
  turns: number
  held: boolean
}

/**
 * Stands in for the sound engine: wheels turn, palms stop them, fires burn, and nothing is ever heard.
 * The clock is handed in, so that tests decide when time passes.
 */
export function createSilentHost(now: () => number): SilentHost {
  const calls: SilentHost['calls'] = []
  const wheels = new Map<number, Wheel>()
  let workshop: Workshop | null = null
  let last = now()
  let beat = 0
  let running = false
  const log = (name: string, ...args: unknown[]): void => void calls.push({ name, args })
  const wheel = (id: number): Wheel => {
    let w = wheels.get(id)
    if (!w) {
      const v = workshop?.vessel(id)
      w = {
        turns: v ? (beat * v.speed) / v.beats : 0, held: false, phase: 0, rate: 0, burning: false, glow: 0, turnsLeft: NaN, cooling: 0,
        level: 0, low: 0, mid: 0, high: 0, gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
      }
      wheels.set(id, w)
    }
    return w
  }

  return {
    calls,
    get running() {
      return running
    },
    async start() {
      running = true
    },
    attach(w) {
      workshop = w
      w.subscribe((change) => {
        if (change.kind === 'vessel-removed') wheels.delete(change.id)
        if (change.kind === 'reset') wheels.clear()
      })
    },
    runtime(): Runtime {
      const t = now()
      const dt = clamp(t - last, 0, 0.25)
      last = t
      const world = workshop?.world
      if (world) {
        const beats = (dt * world.bpm) / 60
        beat += beats
        for (const v of world.vessels) {
          const w = wheel(v.id)
          const should = (beat * v.speed) / v.beats
          const base = ((world.bpm / 60) * v.speed) / v.beats
          const before = w.turns
          if (w.held) {
            w.rate = ease(w.rate, 0, 24, dt)
            w.turns += w.rate * dt
          } else {
            // Catch up with the world by the nearest whole turn, never backwards.
            const behind = should - w.turns
            const missing = behind - Math.round(behind)
            w.turns += Math.max(0, base * dt + missing * (1 - Math.exp(-6 * dt)))
            w.rate = dt > 0 ? (w.turns - before) / dt : base
          }
          w.phase = lurch(w.turns + v.offset, v.lean)
          w.glow = ease(w.glow, w.burning ? 1 : 0, 3, dt)
          w.level = w.glow * (0.35 + 0.25 * Math.sin(w.phase * 12.6))
        }
      }
      const burning = [...wheels.values()].some((w) => w.burning)
      return { time: t, beat, playing: burning, vessels: new Map(wheels), embers: [], streams: new Map(), level: burning ? 0.4 : 0 }
    },
    play() {
      log('play')
      for (const v of workshop?.world.vessels ?? []) wheel(v.id).burning = v.kindled
    },
    stop() {
      log('stop')
      for (const w of wheels.values()) w.burning = false
    },
    ignite(id, on) {
      log('ignite', id, on)
      wheel(id).burning = on
    },
    hold(id, held) {
      log('hold', id, held)
      wheel(id).held = held
    },
    scrub(id, turns) {
      log('scrub', id, turns)
      wheel(id).turns += turns
    },
    touch: (...args) => log('touch', ...args),
    release: (id) => log('release', id),
    knock: (...args) => log('knock', ...args),
    ping: (...args) => log('ping', ...args),
    setVolume: (volume) => log('setVolume', volume),
    output: null,
  }
}
