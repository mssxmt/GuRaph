import type { Contact, Element, Runtime, Workshop } from '../core/contract.ts'
import { angleOf } from '../core/geometry.ts'
import { clamp, frac, lerp, smoothstep, turnDelta } from '../core/math.ts'
import { type Palm, type Voice, createPalm } from '../hands/palm.ts'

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
  perform(gesture: Gesture): Promise<boolean>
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
/** A guest plays more softly than the one whose room it is. */
const SOFTLY = 0.5
/** Fire and wind pass over a wall without touching it. */
const TOUCHING: readonly Element[] = ['hand', 'earth', 'water', 'void']

interface Job extends Gesture {
  clock: number
  next: number
  due: number
  done(made: boolean): void
  failed(error: unknown): void
}

/**
 * Turns an instruction into a finger that travels over the wall. The clay changes where the finger is and when it
 * gets there, so what the machine does can be watched, and one instruction is one step of undo. Given a voice, it is
 * heard as well.
 */
export function createGhost(workshop: Workshop, voice?: Voice, unseen: () => boolean = () => false): Ghost {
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
  let palm: { on: number; hand: Palm } | null = null

  /** Where the finger is at this moment, on its way or at rest. */
  function whereabouts(): Reach | null {
    const upcoming = job?.acts.slice(job.next).find((a) => a.at)?.at
    const target = upcoming ?? reach
    if (!target || !job || !upcoming) return target
    const before = job.next === 0 ? 0 : job.due - (job.acts[job.next]?.after ?? 0)
    const t = smoothstep(0, 1, clamp((job.clock - before) / Math.max(1e-3, job.due - before), 0, 1))
    press = lerp(0.35, 1, Math.abs(2 * t - 1))
    if (!from || from.vessel !== target.vessel) return target
    return { vessel: target.vessel, u: frac(from.u + turnDelta(from.u, target.u) * t), v: lerp(from.v, target.v, t) }
  }

  function feel(): void {
    const at = voice && !waiting && TOUCHING.includes(element) ? whereabouts() : null
    const vessel = at && workshop.vessel(at.vessel)
    if (palm && palm.on !== vessel?.id) {
      palm.hand.lift()
      palm = null
    }
    if (!voice || !vessel) return
    palm ??= { on: vessel.id, hand: createPalm({ workshop, sound: voice }, vessel.id) }
    palm.hand.rest(at, radius / vessel.height, SOFTLY * press)
  }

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
    // What it did may have called it off itself.
    if (job !== j) return
    if (j.next < j.acts.length) j.due += Math.max(0, j.acts[j.next]!.after)
    else end()
  }

  function end(error?: unknown): void {
    const j = job!
    job = null
    idle = 0
    const made = workshop.commit()
    if (error === undefined) j.done(made)
    else j.failed(error)
  }

  workshop.subscribe(({ kind }) => {
    if (kind !== 'reset') return
    const gone = [...(job ? [job] : []), ...queue.splice(0)]
    job = null
    reach = from = null
    for (const j of gone) j.failed(new Error('その間に別の作品が開かれたので、やめました'))
  })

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
        while (unseen() && !waiting && (job || queue.length > 0)) {
          if (!job) start()
          while (job) act()
        }
      })
    },
    step(dt) {
      if (!job && !waiting) start()
      if (job) {
        job.clock += dt
        while (job && job.clock >= job.due) act()
      } else {
        idle += dt
        press = Math.max(0, 1 - idle / LEAVE) * 0.6
        if (idle > LEAVE) reach = from = null
      }
      feel()
    },
    yield() {
      waiting = true
      // The player's own step of undo must not swallow half of somebody else's.
      while (job) act()
      feel()
    },
    resume() {
      waiting = false
    },
    contact(runtime) {
      const at = whereabouts()
      if (!at) return null
      const vessel = workshop.vessel(at.vessel)
      const now = runtime.vessels.get(at.vessel)
      if (!vessel || !now) return null
      const angle = angleOf(at.u, at.v, vessel.twist + now.gust.twist, now.phase)
      return { vessel: at.vessel, angle, v: at.v, radius, pressure: press, element }
    },
  }
  return ghost
}
