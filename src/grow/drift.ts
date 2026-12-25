import { CLAYS, CLAY_SPECS, COLS, ROWS, type Runtime, type Vessel, type Workshop } from '../core/contract.ts'
import { clamp } from '../core/math.ts'
import type { Act, Gesture, Ghost } from '../link/ghost.ts'
import { Kit, clayId } from '../pieces/kit.ts'
import { Dice } from './dice.ts'
import { harmonyOf, sow } from './grow.ts'

export interface Drift {
  on: boolean
  /** 0 smooth … 1 rough. */
  mood: number
  step(dt: number, runtime: Runtime, touching: number | null): void
}

/** Between two changes, in seconds. */
const PATIENCE = [6, 12] as const
/** Between two changes of key. */
const LOYALTY = [100, 190] as const

/** How much of the wall is covered. */
function cover({ field }: Vessel): number {
  let n = 0
  // Every seventh cell is plenty for a share.
  for (let i = 0; i < CLAYS * ROWS * COLS; i += 7) if (field[i]! > 0.08) n++
  return n
}

const eased = (t: number): number => t * t * (3 - 2 * t)

/**
 * The room left to itself. A hand that belongs to nobody changes one thing at a time, always at the start of a bar:
 * while a vessel burns it only bends what is there, and what is cold may be written anew, so that the next fire
 * finds something else. Nothing it does is out of the player's reach; every change is one step of undo.
 */
export function createDrift(workshop: Workshop, ghost: Ghost, seed: number): Drift {
  const { world } = workshop
  const kit = new Kit(workshop)
  const dice = new Dice(seed)
  /** What each wall carried when it was first seen, so that it neither fills up nor runs dry. */
  const once = new Map<number, number>()
  let wait = 0
  let loyal = dice.between(...LOYALTY)
  let bar = -1

  const along = (id: number, steps: number, seconds: number, from: readonly [number, number], to: readonly [number, number], run: (t: number, u: number, v: number) => void): Act[] =>
    Array.from({ length: steps }, (_, i) => {
      const t = (i + 1) / steps
      const [u, v] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
      return { after: seconds / steps, at: { vessel: id, u: ((u % 1) + 1) % 1, v }, run: () => run(t, u, v) }
    })

  /** Two or three marks more, on the chord. */
  function add(v: Vessel, mood: number): Gesture {
    const harmony = harmonyOf(world)
    const clay = CLAY_SPECS[v.body]!.key
    const chord = dice.pick(harmony.chords)
    const tone = (floor: number): number => kit.tooth(v, harmony.fold(dice.pick(chord), floor))
    const spot = (tooth: number, at: number): Act['at'] => ({ vessel: v.id, u: (at / v.beats) % 1, v: kit.height(v, tooth) })
    const acts: Act[] = []
    const count = clay === 'jade' ? 1 : dice.whole(1, 3)
    for (let i = 0; i < count; i++) {
      const at = Math.floor(dice.between(0, v.beats) * 4) / 4
      const force = dice.between(0.45, 0.85)
      if (clay === 'glass') {
        const t = tone(dice.pick([3700, 4900]))
        acts.push({ after: 0.5, at: spot(t, at), run: () => kit.stroke(v, 'glass', at, t, Math.min(1.8, v.beats / 2), force) })
      } else if (clay === 'jade') {
        const t = tone(dice.pick([2400, 3600]))
        const long = v.beats * dice.between(0.3, 0.5)
        acts.push({ after: 0.8, at: spot(t, at), run: () => kit.swell(v, 'jade', at, t, long, (x) => 0.4 * Math.sin(Math.PI * x) ** 1.4) })
      } else if (clay === 'copper') {
        const t = tone(1050)
        acts.push({ after: 0.5, at: spot(t, at), run: () => kit.stroke(v, 'copper', at, t, 0.75, 0.8) })
      } else if (clay === 'obsidian') {
        const t = kit.tooth(v, dice.pick([3000, 3900, 4700, 7500]))
        const steps = Math.max(4, Math.round(v.beats * 4))
        const pulses = dice.whole(1, Math.max(2, Math.round(steps / 5)))
        acts.push({ after: 0.5, at: spot(t, at), run: () => kit.cord(v, 'obsidian', t, pulses, steps, 0.5, dice.whole(0, steps), 0.6, { width: 0.012 }) })
      } else if (clay === 'volt') {
        const t = tone(dice.pick([2700, 3900]))
        acts.push(
          mood > 0.5 && dice.chance(0.5)
            ? { after: 0.5, at: spot(t, at), run: () => kit.burst(v, 'volt', at, t, 1, dice.whole(7, 20), 0.6, dice.between(0.84, 1.08), dice.between(-20, 20)) }
            : { after: 0.5, at: spot(t, at), run: () => kit.stroke(v, 'volt', at, t, 0.3, 0.6) },
        )
      } else {
        acts.push({ after: 0.5, at: spot(20, at), run: () => kit.dust(v, 'smoke', 8, { at, beats: v.beats / 3, low: kit.tooth(v, 5400), high: kit.tooth(v, 8400) }, [0.1, 0.3]) })
      }
    }
    return { element: 'earth', radius: 0.09, acts }
  }

  /** A stretch of the wall goes quiet. */
  function clear(v: Vessel): Gesture {
    const u = dice.between(0, 1)
    const at = dice.between(0.25, 0.8)
    const long = dice.between(0.2, 0.5)
    return {
      element: 'void', radius: 0.12,
      acts: along(v.id, 14, 1.8, [u, at], [u + long, at + dice.between(-0.15, 0.15)], (_, x, y) => workshop.scrape(v.id, { u: x, v: y }, 0.09, 0.7)),
    }
  }

  /** What is there is dragged a little aside: later, higher, lower. */
  function bend(v: Vessel): Gesture {
    const u = dice.between(0, 1)
    const at = dice.between(0.3, 0.75)
    const [du, dv] = [dice.pick([0, 0, 1, -1]) / 4 / v.beats, dice.pick([-1, 1, 1]) * dice.between(0.03, 0.08)]
    const steps = 12
    return {
      element: 'hand', radius: 0.16,
      acts: along(v.id, steps, 2.2, [u, at], [u + du, at + dv], (_, x, y) => workshop.push(v.id, { u: x, v: y }, du / steps, dv / steps, 0.22)),
    }
  }

  /** The body itself: how wet, how hot, how far twisted, where it bulges. */
  function turn(v: Vessel, mood: number): Gesture {
    const start = { twist: v.twist, wet: v.wet, heat: v.heat }
    const goal = {
      twist: clamp(v.twist + dice.between(-0.14, 0.14) * (1 + mood), -1, 1),
      wet: clamp(v.wet + dice.between(-0.22, 0.22), 0.04, 0.95),
      heat: clamp(v.heat + dice.between(-0.2, 0.2), 0, 0.15 + 0.85 * mood),
    }
    const what = dice.pick(['twist', 'wet', 'heat', 'girth', 'girth'] as const)
    const at = dice.between(0.2, 0.9)
    const grow = dice.pick([-1, 1]) * dice.between(0.08, 0.2)
    const set = { twist: workshop.setTwist, wet: workshop.dampen, heat: workshop.heat }
    const steps = 24
    return {
      element: what === 'wet' ? 'water' : what === 'heat' ? 'fire' : 'hand', radius: 0.18,
      acts: along(v.id, steps, 4, [0.1, at], [0.9, at], (t) => {
        if (what === 'girth') workshop.shape(v.id, at, grow / steps, 0.16)
        else set[what](v.id, start[what] + (goal[what] - start[what]) * eased(t))
      }),
    }
  }

  /** Cold vessels are written anew while nobody can hear it. */
  function renew(v: Vessel, mood: number): Gesture {
    return {
      element: 'earth', radius: 0.14,
      acts: [
        ...along(v.id, 12, 1.6, [0, 0.15], [0.98, 0.85], () => {}),
        { after: 0, run: () => (sow(workshop, v, dice.whole(1, 1e9), mood), void once.set(v.id, cover(v))) },
      ],
    }
  }

  function next(runtime: Runtime, mood: number, touching: number | null): Gesture | null {
    const free = world.vessels.filter((v) => v.id !== touching)
    if (free.length === 0) return null
    const lit = (v: Vessel): boolean => runtime.vessels.get(v.id)?.burning ?? false
    const poured = (v: Vessel): boolean => world.links.some((l) => l.kind === 'water' && l.to === v.id)
    const v = dice.weighed(free.map((v) => [v, v.body === clayId('smoke') ? 0.5 : 1] as const))
    if (!lit(v) && !poured(v)) return renew(v, mood)
    const full = cover(v) / Math.max(1, once.get(v.id) ?? 1)
    // A wall that others are heard through needs its openings: it is bent, but neither filled nor emptied.
    if (poured(v)) return dice.chance(0.5) ? bend(v) : turn(v, mood)
    const broken = mood > 0.55 && (v.body === clayId('obsidian') || v.body === clayId('volt')) ? 0.5 * mood : 0
    return dice.weighed<() => Gesture>([
      [() => add(v, mood), full > 1.3 ? 0 : full < 0.7 ? 4 : 1],
      [() => clear(v), full > 1.3 ? 4 : full < 0.7 ? 0 : 0.7],
      [() => bend(v), 1.2],
      [() => turn(v, mood), 1.2],
      [() => ({ element: 'hand', radius: 0.2, acts: [{ after: 0.4, at: { vessel: v.id, u: dice.between(0, 1), v: 0.5 }, run: () => void workshop.shatter(v.id, 0.2 + 0.3 * mood, undefined, dice.whole(1, 1e6)) }] }), broken],
    ])()
  }

  const drift: Drift = {
    on: false,
    mood: 0.4,
    step(dt, runtime, touching) {
      if (!drift.on || !runtime.playing || ghost.working) return
      for (const v of world.vessels) if (!once.has(v.id)) once.set(v.id, cover(v))
      wait -= dt
      loyal -= dt
      const now = Math.floor(runtime.beat / 4)
      const onTheBar = now !== bar
      bar = now
      if (wait > 0 || !onTheBar) return
      wait = dice.between(...PATIENCE) * (1 - 0.4 * drift.mood)
      if (loyal <= 0) {
        loyal = dice.between(...LOYALTY)
        // Every comb changes key at once and the marks stay where they are, so nothing has to be written for it.
        const root = (world.root + dice.pick([5, 7, 10, 3, 9])) % 12
        void ghost.perform({ element: 'wind', radius: 0.1, acts: [{ after: 0, run: () => workshop.tune(world.scale, root) }] }).catch(() => {})
        return
      }
      const gesture = next(runtime, drift.mood, touching)
      if (gesture) void ghost.perform(gesture).catch(() => {})
    },
  }
  workshop.subscribe(({ kind }) => {
    if (kind !== 'reset') return
    once.clear()
    wait = 0
    loyal = dice.between(...LOYALTY)
    bar = -1
  })
  return drift
}
