import { type Vec3, clamp } from '../../core/math.ts'
import { type Bench, type Finger, type Grip, SLOP, type Shown } from '../grip.ts'
import { wordsFor } from '../hints.ts'
import type { Lens } from '../lens.ts'
import { createMotion } from '../motion.ts'
import type { Scene } from '../pick.ts'
import { chargeOf } from '../scans.ts'

/** The vessel the player is looking at: turning the room should turn around it. */
export function focusOf(lens: Lens, scene: Scene): Vec3 | null {
  let best: Vec3 | null = null
  let least = 0.6
  for (const s of scene.stances) {
    const middle: Vec3 = [s.x, s.y + s.height / 2, s.z]
    const spot = lens.spot(middle)
    if (spot.depth < 0.2) continue
    const off = Math.hypot(spot.x - lens.width / 2, spot.y - lens.height / 2) / lens.height
    if (off >= least) continue
    least = off
    best = middle
  }
  return best
}

export function looking(bench: Bench, finger: Finger): Grip {
  const { rig } = bench
  const focus = focusOf(bench.lens, bench.scene)
  if (focus) rig.pivot(focus)
  let last = finger
  let turned = 0
  const stop = (): void => {
    rig.release()
    if (turned > 40) bench.did('look')
  }
  return {
    shown: {},
    vessel: null,
    step(f) {
      const dx = f.x - last.x
      const dy = f.y - last.y
      last = f
      turned += Math.hypot(dx, dy)
      rig.orbit(dx, dy)
    },
    end: stop,
    cancel: stop,
  }
}

/** Resting on the floor winds up a scan; moving on does whatever this hand does to floors. */
export function resting(bench: Bench, x: number, z: number, finger: Finger, inner: Grip): Grip {
  const { scans } = bench
  const motion = createMotion(finger.x, finger.y, finger.t)
  let seconds = 0
  const shown: Partial<Shown> = { words: wordsFor('scan') }
  return {
    get shown() {
      if (chargeOf(seconds) === 0) return inner.shown
      return { ...inner.shown, ...shown, figures: `scan ${chargeOf(seconds).toFixed(2)}` }
    },
    vessel: null,
    step(f, dt) {
      motion.add(f.x, f.y, f.t)
      if (motion.reach <= SLOP) {
        seconds = motion.age(f.t)
        scans.charge(x, z, seconds)
        return
      }
      seconds = 0
      scans.drop()
      return inner.step(f, dt)
    },
    end(f) {
      if (seconds > 0 && scans.send()) {
        bench.did('scan')
        inner.cancel()
      } else inner.end(f)
    },
    cancel() {
      scans.drop()
      inner.cancel()
    },
  }
}

/** A finger that comes down where only a tap has a meaning, until it moves and may become something else. */
export function tapping(finger: Finger, tapped: (finger: Finger) => void, moved: ((finger: Finger) => Grip) | null, shown: Partial<Shown> = {}, vessel: number | null = null): Grip {
  const motion = createMotion(finger.x, finger.y, finger.t)
  return {
    shown,
    vessel,
    step(f) {
      motion.add(f.x, f.y, f.t)
      if (moved && motion.reach > SLOP + 2) return moved(f)
    },
    end(f) {
      // Longer than a tap elsewhere: nothing else can be meant here, and fire deserves a deliberate hand.
      if (motion.reach <= SLOP + 2 && motion.age(f.t) < 0.9) tapped(f)
    },
    cancel() {},
  }
}

/** Straight-line share of a drag, for values that follow the hand: this many pixels are worth 1. */
export const pull = (pixels: number, perUnit: number): number => pixels / perUnit
export const unit = (x: number): number => clamp(x, 0, 1)
