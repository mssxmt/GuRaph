import { clamp, ease } from '../core/math.ts'
import { AT_REST, type Pose } from './stance.ts'

/** The softness of vessels: they bend towards the hand, wobble when let go, and fall when thrown. */
export interface Bodies {
  readonly poses: Map<number, Pose>
  poseOf(id: number): Readonly<Pose>
  /** A hand draws the rim this far sideways. Lasts until loosened. */
  pull(id: number, x: number, z: number): void
  /** Pressed flat by this share of its height. Lasts until loosened. */
  press(id: number, squash: number): void
  /** The hand is gone; it swings back on its own. */
  loosen(id: number): void
  /** A push that passes: sideways in world units per second, and downwards. */
  nudge(id: number, x: number, z: number, squash?: number): void
  /** Held at this height above its place; below zero it sinks into the floor. */
  carry(id: number, lift: number, rate?: number): void
  /** Swung up into the air, about to be thrown. */
  raise(id: number, lift: number): void
  /** Let go in mid-air with this upward speed. Reports the speed it lands with. */
  toss(id: number, up: number, landed: (speed: number) => void): void
  /** Comes down from this high above its place and docks, braked by the ring it is going to float on. */
  arrive(id: number, from: number): void
  /** How high it will be this many seconds from now, on its way up or down from a throw. Null for everything else. */
  flight(id: number, ahead: number): number | null
  /** In someone's hand or in the air. */
  aloft(id: number): boolean
  forget(id: number): void
  step(dt: number): void
}

export const GRAVITY = 15
const BEND_LIMIT = 0.42
/** The ring holds harder the closer it gets: always the same share of the way in the same time. */
const DOCKING_RATE = 1.9
const TICK = 1 / 240

interface Spring {
  x: number
  v: number
  goal: number
}
interface Body {
  bendX: Spring
  bendZ: Spring
  squash: Spring
  lift: number
  rise: number
  mode: 'standing' | 'carried' | 'falling' | 'docking'
  carryTo: number
  carryRate: number
  thrown: boolean
  landed: ((speed: number) => void) | null
}

const spring = (): Spring => ({ x: 0, v: 0, goal: 0 })

/** Underdamped on purpose: wet clay, not machinery. */
function swing(s: Spring, stiffness: number, damping: number, dt: number): void {
  s.v += (-stiffness * (s.x - s.goal) - damping * s.v) * dt
  s.x += s.v * dt
}

export function createBodies(): Bodies {
  const bodies = new Map<number, Body>()
  const poses = new Map<number, Pose>()
  const of = (id: number): Body => {
    let b = bodies.get(id)
    if (!b) {
      b = {
        bendX: spring(), bendZ: spring(), squash: spring(), lift: 0, rise: 0, mode: 'standing', carryTo: 0, carryRate: 18, thrown: false, landed: null,
      }
      bodies.set(id, b)
    }
    return b
  }

  return {
    poses,
    poseOf: (id) => poses.get(id) ?? AT_REST,
    pull(id, x, z) {
      const b = of(id)
      const l = Math.hypot(x, z)
      // Gives easily at first and then resists, so it can be tugged hard without snapping flat.
      const k = l > 1e-6 ? (BEND_LIMIT * Math.tanh(l / BEND_LIMIT)) / l : 0
      b.bendX.goal = x * k
      b.bendZ.goal = z * k
    },
    press(id, squash) {
      of(id).squash.goal = clamp(squash, -0.2, 0.6)
    },
    loosen(id) {
      const b = of(id)
      b.bendX.goal = b.bendZ.goal = b.squash.goal = 0
      if (b.mode === 'carried') {
        b.mode = 'falling'
        b.landed = null
      }
    },
    nudge(id, x, z, squash = 0) {
      const b = of(id)
      b.bendX.v += x
      b.bendZ.v += z
      b.squash.v += squash
    },
    carry(id, lift, rate = 18) {
      const b = of(id)
      b.mode = 'carried'
      b.carryTo = lift
      b.carryRate = rate
      b.thrown = false
      b.landed = null
    },
    raise(id, lift) {
      this.carry(id, lift, 40)
      of(id).thrown = true
    },
    toss(id, up, landed) {
      const b = of(id)
      b.mode = 'falling'
      b.rise = up
      b.thrown = true
      b.landed = landed
    },
    arrive(id, from) {
      const b = of(id)
      b.mode = 'docking'
      b.lift = from
      b.landed = null
    },
    flight(id, ahead) {
      const b = bodies.get(id)
      if (!b?.thrown) return null
      return Math.max(0, b.lift + b.rise * ahead - (b.mode === 'falling' ? (GRAVITY * ahead * ahead) / 2 : 0))
    },
    aloft(id) {
      const b = bodies.get(id)
      return b !== undefined && b.mode !== 'standing'
    },
    forget(id) {
      const landed = bodies.get(id)?.landed
      bodies.delete(id)
      poses.delete(id)
      // Whoever threw it is still waiting to finish the stroke.
      landed?.(0)
    },
    step(dt) {
      for (const [id, b] of bodies) {
        for (let left = Math.min(dt, 0.1); left > 1e-6; left -= TICK) {
          const h = Math.min(TICK, left)
          swing(b.bendX, 170, 8.5, h)
          swing(b.bendZ, 170, 8.5, h)
          swing(b.squash, 260, 11, h)
          if (b.mode === 'carried') {
            const next = ease(b.lift, b.carryTo, b.carryRate, h)
            b.rise = (next - b.lift) / h
            b.lift = next
          } else if (b.mode === 'docking') {
            b.lift = ease(b.lift, 0, DOCKING_RATE, h)
            if (b.lift < 0.012) {
              b.mode = 'standing'
              b.lift = 0
              b.squash.v += 0.5
            }
          } else if (b.mode === 'falling') {
            // Out of the floor it is pushed, not dropped.
            if (b.lift < 0) b.rise = Math.max(b.rise, 1.2)
            b.rise -= GRAVITY * h
            const next = b.lift + b.rise * h
            if (b.lift >= 0 ? next <= 0 && b.rise < 0 : next >= 0) {
              const speed = Math.abs(b.rise)
              b.mode = 'standing'
              b.thrown = false
              b.lift = b.rise = 0
              b.squash.v += clamp(speed * 0.55, 0, 6)
              const landed = b.landed
              b.landed = null
              landed?.(speed)
            } else b.lift = next
          }
        }
        b.bendX.x = clamp(b.bendX.x, -0.7, 0.7)
        b.bendZ.x = clamp(b.bendZ.x, -0.7, 0.7)
        b.squash.x = clamp(b.squash.x, -0.25, 0.6)

        const still =
          b.mode === 'standing' &&
          [b.bendX, b.bendZ, b.squash].every((s) => s.goal === 0 && Math.abs(s.x) < 4e-4 && Math.abs(s.v) < 4e-3)
        if (still) {
          bodies.delete(id)
          poses.delete(id)
        } else poses.set(id, { lift: b.lift, bendX: b.bendX.x, bendZ: b.bendZ.x, squash: b.squash.x })
      }
    },
  }
}
