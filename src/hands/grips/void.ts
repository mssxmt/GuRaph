import { clamp, turnDelta } from '../../core/math.ts'
import { type Bench, type Finger, type Grip, type Shown, type VesselHit, brush, contactOf, openStep, touching } from '../grip.ts'
import { wordsFor } from '../hints.ts'
import { createPalm } from '../palm.ts'
import { type WallPoint, pick } from '../pick.ts'
import { radiusOf } from '../stance.ts'

const BLADE_PX = 24

/** Takes away whatever passes under it. */
export function scraping(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop } = bench
  const { id } = hit
  const palm = createPalm(bench, id)
  const commit = openStep(workshop)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' }, words: wordsFor('scrape') }
  let last: WallPoint | null = null
  let phase = 0

  const cut = (f: Finger, dt: number): void => {
    const now = touching(bench, id, f)
    if (!now) return
    const { stance, at } = now
    const radius = brush(bench.lens, stance, at.depth, BLADE_PX, 0.015)
    shown.contact = contactOf(stance, at, radius, 'void', f)
    if (at.over > 6) {
      palm.lift()
      last = null
      return
    }
    // Felt a little ahead of the blade: what goes is heard once more, and nothing vanishes unnoticed.
    palm.rest(at, radius * 2.5, 0.3 + 0.5 * f.pressure)
    // The wall may run past more than a blade's width between two frames: go over all of it.
    const du = last ? stance.phase - phase + turnDelta(last.angle, at.angle) - stance.twist * (at.v - last.v) : 0
    const dv = last ? at.v - last.v : 0
    const wide = (radius * stance.height) / (6.2832 * radiusOf(stance, at.v))
    const stamps = clamp(Math.ceil(Math.max(Math.abs(du) / (wide * 0.6), Math.abs(dv) / (radius * 0.6))), 1, 28)
    const reach = clamp(du, -1, 1)
    const strength = clamp((dt > 0 ? 26 * dt : 0.4) * (0.5 + f.pressure), 0.05, 1)
    for (let i = 0; i < stamps; i++) {
      const back = i / stamps
      const u = at.u - reach * back
      workshop.scrape(id, { u: u - Math.floor(u), v: clamp(at.v - dv * back, 0, 1) }, radius, stamps > 1 ? 1 : strength)
    }
    last = at
    phase = stance.phase
  }
  cut(finger, 0)
  return {
    shown,
    vessel: id,
    step: cut,
    end() {
      palm.lift()
      bench.did('scrape')
      commit()
    },
    cancel() {
      palm.lift()
      commit()
    },
  }
}

/** An edge is not much wider than this for a finger, in pixels. */
const EDGE_PX = 5

/** Emptiness drawn across the floor: every edge it crosses is gone. */
export function severing(bench: Bench, first: number | null, finger: Finger): Grip {
  const { workshop } = bench
  let commit: (() => void) | null = null
  const shown: Partial<Shown> = { words: wordsFor('cut') }
  const cut = (id: number): void => {
    commit ??= openStep(workshop)
    workshop.cut(id)
    bench.did('cut')
  }
  if (first !== null) cut(first)
  let { x, y } = finger
  return {
    shown,
    vessel: null,
    step(f) {
      // A quick stroke is wider than an edge from one frame to the next.
      const n = Math.max(1, Math.ceil(Math.hypot(f.x - x, f.y - y) / EDGE_PX))
      for (let i = 1; i <= n; i++) {
        const hit = pick(bench.lens, bench.scene, x + ((f.x - x) * i) / n, y + ((f.y - y) * i) / n)
        if (hit.kind === 'link' && workshop.link(hit.id)) cut(hit.id)
      }
      ;({ x, y } = f)
    },
    end: () => commit?.(),
    cancel: () => commit?.(),
  }
}

export const SINK_SECONDS = 1

/** Pressed down for a whole second, a vessel goes back into the floor. Let go earlier and it comes up again. */
export function sinking(bench: Bench, id: number, finger: Finger): Grip {
  const { workshop, sound, bodies } = bench
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'foot' }, words: wordsFor('sink') }
  const { height } = workshop.vessel(id)!
  let gone = false
  const letGo = (): void => {
    if (gone) return
    sound.hold(id, false)
    bodies.loosen(id)
  }
  sound.hold(id, true)
  return {
    shown,
    get vessel() {
      return gone ? null : id
    },
    step(f) {
      if (gone || !workshop.vessel(id)) return
      const p = clamp((f.t - finger.t) / SINK_SECONDS, 0, 1)
      bodies.carry(id, -(height + 0.25) * p ** 1.7, 60)
      shown.figures = `${Math.round(p * 100)} %`
      if (p < 1) return
      gone = true
      sound.hold(id, false)
      bodies.forget(id)
      workshop.sink(id)
      bench.did('sink')
      shown.over = null
      shown.words = '床に還った'
      shown.figures = null
    },
    end: letGo,
    cancel: letGo,
  }
}
