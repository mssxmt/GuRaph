import { clamp } from '../../core/math.ts'
import { type Bench, type Finger, type Grip, type Shown, type VesselHit, brush, contactOf, openStep, touching } from '../grip.ts'
import { wordsFor } from '../hints.ts'
import { createMotion } from '../motion.ts'
import { linking } from './edges.ts'

const PALM_PX = 48
/** Pixels beyond the silhouette at which stroking has become pouring. */
const LEAVES_PX = 22

/** Wet hands: relief spreads along the turn, and the wall gets wetter. Stroking down lets the water run off. */
export function smoothing(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, sound } = bench
  const { id } = hit
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' }, words: wordsFor('smooth') }
  let y = finger.y
  let stroked = 0
  return {
    shown,
    vessel: id,
    step(f, dt) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      if (at.over > LEAVES_PX) return linking(bench, 'water', id, f, commit)
      const radius = brush(bench.lens, stance, at.depth, PALM_PX, 0.04)
      shown.contact = contactOf(stance, at, radius, 'water', f)
      const [vx, vy] = motion.velocity(f.t)
      // A hand passing through on its way to another vessel should leave no trace.
      const settled = clamp((motion.age(f.t) - 0.05) / 0.25, 0, 1) * (Math.hypot(vx, vy) > 900 ? 0.15 : 1)
      const strength = clamp(7 * dt * settled * (0.5 + f.pressure), 0, 1)
      if (strength > 0) {
        workshop.smooth(id, { u: at.u, v: at.v }, radius, strength)
        const wetter = dt * 0.1 * settled + (y - f.y) / 420
        workshop.dampen(id, clamp(stance.vessel.wet + wetter, 0, 1))
        stroked += dt
      }
      y = f.y
      sound.touch(id, stance.vessel.body, at.v, 0.12 * f.pressure)
      shown.figures = `wet ${stance.vessel.wet.toFixed(2)}`
    },
    end() {
      sound.release(id)
      if (stroked > 0.1) bench.did('smooth')
      commit()
    },
    cancel() {
      sound.release(id)
      commit()
    },
  }
}

/** Rubbing the floor: away from you and to the right it gets wetter, back again it dries. */
export function wetting(bench: Bench, finger: Finger): Grip {
  const { workshop } = bench
  const { space } = workshop.world
  let commit: (() => void) | null = null
  const shown: Partial<Shown> = { words: wordsFor('space') }
  const done = (): void => commit?.()
  return {
    shown,
    vessel: null,
    step(f) {
      commit ??= openStep(workshop)
      workshop.setSpace(clamp(space + (f.x - finger.x - (f.y - finger.y)) / 620, 0, 1))
      shown.figures = `space ${workshop.world.space.toFixed(2)}`
    },
    end() {
      if (commit) bench.did('space')
      done()
    },
    cancel: done,
  }
}
