import type { Runtime, World } from '../core/contract.ts'

/** Where the floor floats while nothing burns: at the edge of the atmosphere, with the first stars out. */
export const AT_REST = 0.66

/**
 * Darkness the room is heading for: what the player asked for, or what the fires ask for. The first one carries the
 * floor almost out of the air, every further one a little more; looking on goes all the way.
 */
export function duskWanted(world: Pick<World, 'dusk'>, runtime: Pick<Runtime, 'vessels'>, watching = false): number {
  if (world.dusk !== null) return world.dusk
  let fire = 0
  for (const v of runtime.vessels.values()) fire += v.glow
  return AT_REST + (1 - AT_REST) * (1 - Math.exp(-(watching ? 4 : 1.6) * fire))
}

export interface Dusk {
  readonly value: number
  step(dt: number, wanted: number, byHand: boolean): number
}

/**
 * Night falls like something heavy being lowered: it starts gently, takes two or three seconds and stops exactly.
 * An exponential was rejected, it starts with a jerk. Under a hand it has to follow at once.
 */
export function createDusk(start: number): Dusk {
  let value = start
  let speed = 0
  return {
    get value() {
      return value
    },
    step(dt, wanted, byHand) {
      const w = byHand ? 14 : 2.5
      // Exact solution of the critically damped spring, so that a slow frame cannot make it overshoot.
      const off = value - wanted
      const push = speed + w * off
      const fade = Math.exp(-w * dt)
      value = wanted + (off + push * dt) * fade
      speed = (speed - w * push * dt) * fade
      if (Math.abs(value - wanted) < 1e-4 && Math.abs(speed) < 1e-4) {
        value = wanted
        speed = 0
      }
      return value
    },
  }
}
