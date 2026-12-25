import type { Contact, Element, Runtime, Workshop } from '../core/contract.ts'
import { angleOf } from '../core/geometry.ts'
import { clamp, frac, lerp, smoothstep, turnDelta } from '../core/math.ts'

export interface Reach {
  vessel: number
  u: number
  v: number
}

export interface Act {
  /** Seconds between the act before and this one. */
  after: number
  /** Where the finger is when it happens. Without it the finger stays where it was. */
  at?: Reach
  run(): void
}

export interface Gesture {
  element: Element
  /** World units. */
  radius: number
  acts: readonly Act[]
}

export interface Ghost {
  /** Queued behind everything asked for earlier. Resolves when the last act is done. */
  perform(gesture: Gesture): Promise<void>
  /** Call often, with the seconds that have passed. */
  step(dt: number): void
  /** The finger, for as long as there is one. */
  contact(runtime: Runtime): Contact | null
  /** The player has put a hand on something: finish at once, and wait. */
  yield(): void
  resume(): void
  readonly working: boolean
  /** True while the clay is being changed by this finger and not by somebody else. */
  readonly acting: boolean
}

const APPROACH = 0.28
const LEAVE = 0.35

interface Job extends Gesture {
  clock: number
  next: number
  due: number
  done(): void
  failed(error: unknown): void
}

/**
 * Turns an instruction into a finger that travels over the wall. The clay changes where the finger is and when it
 * gets there, so what the machine does can be watched, and one instruction is one step of undo.
 */
export function createGhost(workshop: Workshop): Ghost {
  const queue: Job[] = []
  let job: Job | null = null
  let waiting = false
  let acting = false
  let reach: Reach | null = null
  let from: Reach | null = null
  let press = 0
  /** Seconds since the last act of the last job: the finger lingers a moment before it goes. */
  let idle = Infinity
  let element: Element = 'hand'
  let radius = 0.1

  function start(): void {
    job = queue.shift() ?? null
    if (!job) return
    ;({ element, radius } = job)
    from = reach
    job.due = APPROACH + (job.acts[0]?.after ?? 0)
    workshop.begin()
  }

  function act(): void {
    const j = job!
    const a = j.acts[j.next++]!
    if (a.at) from = reach = { ...a.at }
    acting = true
    try {
      a.run()
    } catch (error) {
      end(error)
      return
    } finally {
      acting = false
    }
    if (j.next < j.acts.length) j.due += Math.max(0, j.acts[j.next]!.after)
    else end()
  }

  function end(error?: unknown): void {
    const j = job!
    job = null
    idle = 0
    workshop.commit()
    if (error === undefined) j.done()
    else j.failed(error)
  }

  const ghost: Ghost = {
    get working() {
      return job !== null || queue.length > 0
    },
    get acting() {
      return acting
    },
    perform(gesture) {
      return new Promise((resolve, reject) => {
        queue.push({ ...gesture, clock: 0, next: 0, due: 0, done: resolve, failed: reject })
      })
    },
    step(dt) {
      if (!job && !waiting) start()
      if (!job) {
        idle += dt
        press = Math.max(0, 1 - idle / LEAVE) * 0.6
        if (idle > LEAVE) reach = from = null
        return
      }
      job.clock += dt
      while (job && job.clock >= job.due) act()
    },
    yield() {
      waiting = true
      // The player's own step of undo must not swallow half of somebody else's.
      while (job) act()
    },
    resume() {
      waiting = false
    },
    contact(runtime) {
      const upcoming = job?.acts.slice(job.next).find((a) => a.at)?.at
      const target = upcoming ?? reach
      if (!target) return null
      let at = target
      if (job && upcoming) {
        const before = job.next === 0 ? 0 : job.due - (job.acts[job.next]?.after ?? 0)
        const t = smoothstep(0, 1, clamp((job.clock - before) / Math.max(1e-3, job.due - before), 0, 1))
        press = lerp(0.35, 1, Math.abs(2 * t - 1))
        if (from && from.vessel === target.vessel)
          at = { vessel: target.vessel, u: frac(from.u + turnDelta(from.u, target.u) * t), v: lerp(from.v, target.v, t) }
      }
      const vessel = workshop.vessel(at.vessel)
      const now = runtime.vessels.get(at.vessel)
      if (!vessel || !now) return null
      const angle = angleOf(at.u, at.v, vessel.twist + now.gust.twist, now.phase)
      return { vessel: at.vessel, angle, v: at.v, radius, pressure: press, element }
    },
  }
  return ghost
}
