import { CLAY_SPECS, type ClayId, type Contact, type Element, type FrameState, type Runtime } from '../core/contract.ts'
import { ease, turnDelta } from '../core/math.ts'

export const MAX_TOUCHES = 8
/** Order of the parts of a vessel in V7 and V8 of the shaders. */
export const PARTS = ['mouth', 'rim', 'body', 'foot', 'comb', 'wheel'] as const

/** How the light of a finger behaves: scattered from skin, coherent from a machine, or taken away. */
export const GLEAM = { skin: 0, laser: 1, shadow: 2 } as const

export interface Touch {
  vessel: number
  angle: number
  v: number
  radius: number
  color: readonly [number, number, number]
  gleam: number
  /** How far the wall gives way, in shares of its full depth. Swings back past the rest position when let go. */
  press: number
  glow: number
  /** Seconds the finger has been, or was, on the clay. */
  age: number
  held: boolean
  whose: string
  speed: number
}

const TONES: Record<Exclude<Element, 'earth'>, readonly [number, number, number]> = {
  hand: [1, 0.84, 0.66],
  water: [0.42, 0.86, 1],
  fire: [1, 0.4, 0.1],
  wind: [0.74, 0.92, 1],
  void: [0.56, 0.62, 1],
}
/** A hue that no clay has, so that somebody else's finger is never taken for one's own. */
const LASER = [1, 0.07, 0.24] as const

const STIFFNESS = 1000
const DAMPING = 28
/** Two contacts of one hand belong to the same stroke when they are no further apart than this. */
const SAME_STROKE = 0.35

/**
 * Fingers come and go between two frames; clay does not. This keeps each of them long enough to spring back and to cool.
 */
export class Fingers {
  readonly touches: Touch[] = []
  private readonly eager = new Map<number, Float32Array>()

  step(contacts: readonly Contact[], runtime: Runtime, clay: ClayId, dt: number): void {
    const free = new Set(this.touches)
    for (const c of contacts) {
      const whose = c.by ?? ''
      let touch: Touch | undefined
      for (const t of free)
        if (t.held && t.vessel === c.vessel && t.whose === whose && Math.abs(turnDelta(t.angle, c.angle)) + Math.abs(t.v - c.v) < SAME_STROKE) touch = t
      if (touch) free.delete(touch)
      else {
        if (this.touches.length >= MAX_TOUCHES) this.touches.shift()
        touch = { vessel: c.vessel, angle: 0, v: 0, radius: 0, color: TONES.hand, gleam: 0, press: 0, glow: 0, age: 0, held: true, whose, speed: 0 }
        this.touches.push(touch)
      }
      touch.angle = c.angle
      touch.v = c.v
      touch.radius = c.radius
      touch.gleam = whose ? GLEAM.laser : c.element === 'void' ? GLEAM.shadow : GLEAM.skin
      touch.color = whose ? LASER : c.element === 'earth' ? CLAY_SPECS[c.clay ?? clay]!.light : TONES[c.element]
      touch.age += dt
      this.spring(touch, c.pressure, dt)
      touch.glow = ease(touch.glow, 0.35 + 0.65 * c.pressure, 26, dt)
    }
    for (const t of free) {
      t.held = false
      // What was warmed stays on the wall and travels on with it.
      t.angle -= (runtime.vessels.get(t.vessel)?.rate ?? 0) * dt
      this.spring(t, 0, dt)
      t.glow = ease(t.glow, 0, 4.2, dt)
    }
    for (let i = this.touches.length - 1; i >= 0; i--) {
      const t = this.touches[i]!
      if (!t.held && t.glow < 0.004 && Math.abs(t.press) < 0.004) this.touches.splice(i, 1)
    }
  }

  private spring(t: Touch, target: number, dt: number): void {
    // Small steps: at a slow frame the spring would otherwise gain energy and fling the wall away.
    const steps = Math.max(1, Math.ceil(dt / 0.006))
    const h = dt / steps
    const damping = t.held ? 2 * Math.sqrt(STIFFNESS) : DAMPING
    for (let i = 0; i < steps; i++) {
      t.speed += (STIFFNESS * (target - t.press) - damping * t.speed) * h
      t.press += t.speed * h
    }
  }

  /** How much each part of a vessel (see PARTS) leans towards a hand that is near, 0..1. */
  eagerness(vessel: number, hover: FrameState['hover'], dt: number): Float32Array {
    let e = this.eager.get(vessel)
    if (!e) this.eager.set(vessel, (e = new Float32Array(PARTS.length)))
    PARTS.forEach((part, i) => {
      const near = hover?.vessel === vessel && hover.zone === part
      e[i] = ease(e[i]!, near ? 1 : 0, near ? 14 : 6, dt)
    })
    return e
  }

  forget(vessel: number): void {
    this.eager.delete(vessel)
    for (let i = this.touches.length - 1; i >= 0; i--) if (this.touches[i]!.vessel === vessel) this.touches.splice(i, 1)
  }
}
