import { TAU, clamp, turnDelta } from '../../core/math.ts'
import { type Bench, type Finger, type Grip, SLOP, type Shown, contactOf, openStep, touching } from '../grip.ts'
import { wordsFor } from '../hints.ts'
import { tidy, turning } from '../measure.ts'
import { createMotion, isTap } from '../motion.ts'
import { radiusOf } from '../stance.ts'
import { linking } from './edges.ts'

const CALM_SPEEDS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8] as const

/** Slow wheels keep simple ratios to the world, so they stay in time. Fast ones have left time behind and may turn at any speed. */
export function snapSpeed(speed: number): number {
  if (speed < 0.15) return 0
  if (speed > 9) return Number(speed.toPrecision(3))
  return CALM_SPEEDS.reduce((best, s) => (Math.abs(Math.log(s / speed)) < Math.abs(Math.log(best / speed)) ? s : best))
}

/** Turns per second below which a hand has let go without throwing. */
const QUIET = 0.28

/**
 * How fast a wheel turns after a swipe. `flick` is the speed of the hand along the turn, `base` that of a wheel at speed 1.
 * From standstill it takes the speed of the hand. Once it runs, every further swipe multiplies, so that
 * a few of them lead from rhythm into pitch; adding instead would take hundreds.
 */
export function speedAfter(speed: number, flick: number, base: number, free = false): number {
  if (Math.abs(flick) < QUIET) return speed
  const next = flick > 0 ? Math.max(flick / base, speed * (1.35 + 0.75 * flick)) : speed / (1 + 1.6 * -flick)
  const capped = clamp(next, 0, 4096)
  return free ? capped : snapSpeed(capped)
}

/** A palm on the turning wall. It scrubs while it stays, and gives the wheel its own speed when it leaves. */
export function spinning(bench: Bench, id: number, finger: Finger, onWheel: boolean): Grip {
  const { workshop, sound, bodies } = bench
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shown: Partial<Shown> = { over: { vessel: id, zone: onWheel ? 'wheel' : 'body' }, words: wordsFor('spin') }
  const first = workshop.vessel(id)!
  const base = workshop.world.bpm / 60 / first.beats
  let last = finger
  let turned = 0
  let perPixel = 0
  sound.hold(id, true)

  const around = (f: Finger): number | null => {
    const floor = bench.lens.floor(f.x, f.y)
    const v = workshop.vessel(id)
    return floor && v ? Math.atan2(floor[0] - v.x, floor[1] - v.z) / TAU : null
  }
  const letGo = (): void => {
    sound.hold(id, false)
    bodies.loosen(id)
  }
  return {
    shown,
    vessel: id,
    step(f) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      perPixel = 1 / (TAU * radiusOf(stance, onWheel ? 0.4 : at.v) * bench.lens.scale(at.depth))
      const [vx, vy] = motion.velocity(f.t)
      if (!onWheel && at.over > 26 && Math.hypot(vx, vy) < 620) {
        // Led away slowly, the wind goes on to another vessel instead.
        if (turned) sound.scrub(id, -turned)
        letGo()
        return linking(bench, 'wind', id, f, commit)
      }
      const a = onWheel ? around(last) : null
      const b = onWheel ? around(f) : null
      // The wall moves against the angle: pushing left is pushing forwards.
      const turns = a !== null && b !== null ? -turnDelta(a, b) : -(f.x - last.x) * perPixel
      last = f
      if (motion.reach > SLOP && turns !== 0) {
        sound.scrub(id, turns)
        turned += turns
      }
      const [rx, , rz] = bench.lens.right
      bodies.pull(id, rx * vx * 0.00012, rz * vx * 0.00012)
      shown.contact = contactOf(stance, at, 0.11, 'wind', f)
      shown.figures = `${turned >= 0 ? '+' : '−'}${Math.abs(turned * stance.vessel.beats).toFixed(2)} beat`
    },
    end(f) {
      const vessel = workshop.vessel(id)
      letGo()
      if (vessel) {
        const speed = isTap(motion, f.t)
          ? vessel.speed > 0 ? 0 : 1
          : speedAfter(vessel.speed, -motion.velocity(f.t, 0.07)[0] * perPixel, base, f.alt)
        if (speed !== vessel.speed) {
          workshop.spin(id, speed)
          bench.did('spin')
        }
        shown.words = speed === 0 ? '止まる' : `×${tidy(speed)}`
        shown.figures = turning(base * speed)
      }
      commit()
    },
    cancel() {
      letGo()
      commit()
    },
  }
}

/** Wind along the floor hurries the whole world. */
export function hurrying(bench: Bench, finger: Finger): Grip {
  const { workshop } = bench
  const { bpm } = workshop.world
  let commit: (() => void) | null = null
  const shown: Partial<Shown> = { words: wordsFor('tempo') }
  return {
    shown,
    vessel: null,
    step(f) {
      commit ??= openStep(workshop)
      const wanted = bpm + (f.x - finger.x) / 5
      workshop.setTempo(f.alt ? Math.round(wanted * 100) / 100 : Math.round(wanted))
      shown.words = '世界の速さ'
      shown.figures = `♩ ${tidy(workshop.world.bpm)}`
    },
    end() {
      if (commit) bench.did('tempo')
      commit?.()
    },
    cancel() {
      commit?.()
    },
  }
}
