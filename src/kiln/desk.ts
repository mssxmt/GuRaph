import type { App } from '../app/app.ts'
import type { Vessel } from '../core/contract.ts'
import { press } from './engrave.ts'

/** Seconds of silence after which what was sung or played becomes one step of undo. One evening in a single step could only be kept or lost. */
const BREATHER = 1.2
/** Somebody who hardly ever rests gets a step after so many seconds, at the first gap of that length. */
const [PHRASE, GAP] = [8, 0.15]
/** A vessel raised to be sung or played into: long enough for a line of a song. */
const ROUND = 8

/** The vessel that takes down what somebody sings or plays, and the steps in which that can be taken back. */
export interface Desk {
  /** The vessel touched last, or else the one in the middle of the picture; those that burn come first. Null on an empty floor. */
  pot(): Vessel | null
  /** Grows one that is only there for this. Null when there is no room. */
  raise(): Vessel | null
  /** Something is being written on it. Returns true when that lit it: without a fire nothing would ever come back. */
  write(pot: Vessel): boolean
  /** Something else about it is being changed. */
  bend(): void
  /** For so many seconds nothing was. */
  rest(seconds: number): void
  /** Another piece lies on the floor, and its vessels have the same numbers. Nothing of this may reach them. */
  forget(): void
  /** A vessel that was grown for this and got nothing goes again. */
  close(): void
}

export type Touched = () => number | null

/** The vessel that was touched last. */
export function rememberTouch(app: App): Touched {
  let touched: number | null = null
  app.onFrame(() => void (touched = app.touching ?? touched))
  return () => touched
}

export function openDesk(app: App, touched: Touched, name: string): Desk {
  const { workshop, sound } = app
  let last: number | null = null
  let raised: number | null = null
  let step: { written: boolean; quiet: number; since: number } | null = null
  const begin = (): NonNullable<typeof step> => {
    if (!step) workshop.begin()
    return (step ??= { written: false, quiet: 0, since: performance.now() })
  }
  const commit = (): void => {
    if (!step) return
    if (step.written) raised = null
    step = null
    workshop.commit()
  }
  return {
    pot() {
      const { camera: { target: [x, , z] }, frame: { runtime } } = app
      const away = (v: Vessel): number => Math.hypot(v.x - x, v.z - z) + (runtime.vessels.get(v.id)?.burning ? 0 : 100)
      const pot = workshop.vessel(touched() ?? -1) ?? workshop.vessel(last ?? -1) ?? workshop.world.vessels.toSorted((a, b) => away(a) - away(b))[0] ?? null
      last = pot?.id ?? null
      return pot
    },
    raise() {
      begin()
      const pot = press(workshop, null, { kind: 'sky' }, { planes: [], body: 1, beats: ROUND }, name)
      last = raised = pot?.id ?? null
      return pot
    },
    write(pot) {
      const now = begin()
      const lights = !now.written && !app.frame.runtime.vessels.get(pot.id)?.burning
      if (lights) {
        workshop.kindle(pot.id, true)
        sound.ignite(pot.id, true)
      }
      Object.assign(now, { written: true, quiet: 0 })
      return lights
    },
    bend() {
      begin().quiet = 0
    },
    rest(seconds) {
      if (!step || (raised !== null && !step.written)) return
      step.quiet += seconds
      const isPhrase = step.quiet > GAP && performance.now() - step.since > PHRASE * 1000
      if (step.quiet > BREATHER || isPhrase) commit()
    },
    forget() {
      step = raised = last = null
    },
    close() {
      if (raised !== null && !step?.written) workshop.sink(raised)
      commit()
    },
  }
}
