/** What a finger has been doing since it came down. Pixels and seconds in, meaning out. */
export interface Motion {
  readonly x0: number
  readonly y0: number
  readonly t0: number
  readonly x: number
  readonly y: number
  /** Farthest it has been from where it came down. */
  readonly reach: number
  add(x: number, y: number, t: number): void
  /** CSS pixels per second over the last moments before `now`. Zero for a finger that has come to rest. */
  velocity(now: number, window?: number): [number, number]
  age(now: number): number
}

export function createMotion(x0: number, y0: number, t0: number): Motion {
  let samples: { x: number; y: number; t: number }[] = [{ x: x0, y: y0, t: t0 }]
  let reach = 0
  return {
    x0, y0, t0,
    get x() {
      return samples[samples.length - 1]!.x
    },
    get y() {
      return samples[samples.length - 1]!.y
    },
    get reach() {
      return reach
    },
    add(x, y, t) {
      reach = Math.max(reach, Math.hypot(x - x0, y - y0))
      samples.push({ x, y, t })
      if (samples.length > 64) samples = samples.filter((s) => t - s.t < 0.3)
    },
    velocity(now, window = 0.09) {
      const last = samples[samples.length - 1]!
      let first = last
      for (let i = samples.length - 1; i >= 0; i--) {
        first = samples[i]!
        if (now - first.t > window) break
      }
      // Measured up to now, not up to the last event: a hand that stops sends no more events.
      const span = Math.max(now, last.t) - first.t
      return span > 1e-4 ? [(last.x - first.x) / span, (last.y - first.y) / span] : [0, 0]
    },
    age: (now) => now - t0,
  }
}

const TAP_PX = 5
const TAP_SECONDS = 0.28
export const isTap = (m: Motion, now: number): boolean => m.reach <= TAP_PX && m.age(now) <= TAP_SECONDS

export interface Shaker {
  /** Returns how often the finger has turned back so far, as long as it keeps shaking. */
  add(x: number, y: number, t: number): number
}

/** Counts turns of a hand that goes to and fro. Slow wandering and trembling do not count. */
export function createShaker(swing = 16, within = 0.5): Shaker {
  let pivot: { x: number; y: number; t: number } | null = null
  let far = { x: 0, y: 0, t: 0 }
  let turns = 0
  return {
    add(x, y, t) {
      if (!pivot) {
        pivot = far = { x, y, t }
        return 0
      }
      const out = Math.hypot(far.x - pivot.x, far.y - pivot.y)
      const now = Math.hypot(x - pivot.x, y - pivot.y)
      const back = out > 0 ? ((far.x - x) * (far.x - pivot.x) + (far.y - y) * (far.y - pivot.y)) / out : 0
      if (out >= swing && back >= swing * 0.6) {
        turns = far.t - pivot.t <= within ? turns + 1 : 1
        pivot = far
        far = { x, y, t }
      } else if (now >= out) far = { x, y, t }
      else if (t - far.t > within) {
        pivot = far = { x, y, t }
        turns = 0
      }
      return turns
    },
  }
}
