import type { App } from '../app/app.ts'
import type { Vessel } from '../core/contract.ts'
import { openStep } from '../hands/grip.ts'
import { asItIs, press } from './engrave.ts'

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
  /** The same, among those that keep what is written on them. */
  sheet(): Vessel | null
  /** Grows one that is only there for this. Null when there is no room. */
  raise(): Vessel | null
  /** Something is being written on it. Returns true when it did not burn: without a fire nothing would ever come back, so now it does. */
  write(pot: Vessel): boolean
  /** Something else about it is being changed. */
  bend(): void
  /** For so many seconds nothing was. */
  rest(seconds: number): void
  /** Another piece lies on the floor, and its vessels have the same numbers. Nothing of this may reach them. */
  forget(): void
  /** A vessel that was grown for this goes again if nobody has done anything to it. */
  close(): void
}

/** What they have to know who write on a vessel without pointing at one. */
export interface Floor {
  /** The vessel that was touched last. */
  touched: number | null
  /** Vessels that a camera writes. Every turn takes everything off their walls, whoever has put it there. */
  readonly scanned: Set<Vessel>
}

export function watchFloor(app: App): Floor {
  const floor: Floor = { touched: null, scanned: new Set() }
  app.onFrame(() => void (floor.touched = app.touching ?? floor.touched))
  return floor
}

/** `cut` is told when what was written lately is about to be taken back: nothing that began before may be written after that. */
export function openDesk(app: App, floor: Floor, name: string, cut: () => void): Desk {
  const { workshop, sound, hands } = app
  let last: number | null = null
  let raised: { id: number; isUnused(): boolean } | null = null
  /** Idle: a vessel has been grown in it, and nothing else has happened. */
  let step: { idle: boolean; quiet: number; since: number; close(): void } | null = null
  const lose = (): void => {
    step = null
    cut()
  }
  const begin = (): NonNullable<typeof step> => (step ??= { idle: false, quiet: 0, since: performance.now(), close: openStep(workshop, lose) })
  const commit = (): void => {
    const done = step
    step = null
    done?.close()
  }
  // Whatever hands do before the first note would all be one single step otherwise.
  const unsubscribe = workshop.subscribe((change) => {
    if (step?.idle && !(change.kind === 'field' && change.passing)) commit()
  })
  function choose(suits: (v: Vessel) => boolean): Vessel | null {
    const { camera: { target: [x, , z] }, frame: { runtime } } = app
    const away = (v: Vessel): number => Math.hypot(v.x - x, v.z - z) + (runtime.vessels.get(v.id)?.burning ? 0 : 100)
    const near = workshop.world.vessels.toSorted((a, b) => away(a) - away(b))
    const pot = [workshop.vessel(floor.touched ?? -1), workshop.vessel(last ?? -1), ...near].find((v) => v && suits(v)) ?? null
    // A knob may turn a vessel that is being scanned. What is played next still belongs where the last of it went.
    if (!pot || !floor.scanned.has(pot)) last = pot?.id ?? null
    return pot
  }
  return {
    pot: () => choose(() => true),
    sheet: () => choose((v) => !floor.scanned.has(v)),
    raise() {
      const now = begin()
      const pot = press(workshop, null, { kind: 'sky' }, { planes: [], body: 1, beats: ROUND }, name)
      last = pot?.id ?? null
      raised = pot && { id: pot.id, isUnused: asItIs(workshop, pot) }
      now.idle = pot !== null
      // Beside a vessel that is being scanned it may well stand outside the picture.
      if (floor.scanned.size > 0) hands.beholdAll()
      return pot
    },
    write(pot) {
      Object.assign(begin(), { idle: false, quiet: 0 })
      // Asked every time: it may burn out, be put out or be another one before there is a rest. Nobody plays in order not to be written down,
      // so that comes before a hand that has just put it out. What was lit a moment ago is lit again for some frames, which does nothing.
      const lights = !app.frame.runtime.vessels.get(pot.id)?.burning
      if (lights) {
        if (!pot.kindled) workshop.kindle(pot.id, true)
        sound.ignite(pot.id, true)
      }
      return lights
    },
    bend() {
      const now = begin()
      now.idle = false
      // A worn knob never stands still, and would keep a whole evening in one step.
      if (performance.now() - now.since < PHRASE * 1000) now.quiet = 0
    },
    rest(seconds) {
      if (!step || step.idle) return
      step.quiet += seconds
      const isPhrase = step.quiet > GAP && performance.now() - step.since > PHRASE * 1000
      if (step.quiet > BREATHER || isPhrase) commit()
    },
    forget() {
      commit()
      last = null
    },
    close() {
      unsubscribe()
      if (raised?.isUnused()) workshop.sink(raised.id)
      commit()
    },
  }
}
