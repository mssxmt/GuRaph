import { COLS, COMB_ANGLE, type ClayId, ROWS, type Vessel, type VesselRuntime, type Workshop } from '../core/contract.ts'
import { columnAt } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'
import { nearestTooth, teethOf } from '../core/pitch.ts'
import { heightOf, withinReach } from './engrave-voice.ts'

/** What a keyboard has to say. Forces and knobs go from 0 to 1. */
export type Word =
  | { kind: 'press'; note: number; force: number }
  | { kind: 'lift'; notes: number[] }
  /** Leant on after it has gone down. Null: all of them. */
  | { kind: 'lean'; note: number | null; force: number }
  | { kind: 'turn'; knob: number; at: number }

const [OFF, ON, KEY_LEAN, KNOB, LEAN] = [0x80, 0x90, 0xa0, 0xb0, 0xd0]
const [PEDAL, SILENCE, AS_NEW] = [64, 120, 121]
/** From here on it is told how to play, and has to let everything go first. */
const ALL_UP = 123
/** Numbers that are not up to whoever built the keyboard, and never those of a knob: banks of sounds, pedals, what is set up by number (and to what, 6 and 38), and what the keyboard itself is told. */
const TAKEN = [[0, 0], [6, 6], [32, 32], [38, 38], [64, 69], [96, 101], [120, 127]] as const

/** Follows the keys and the pedal of a keyboard. */
export class Keybed {
  private readonly down = new Set<number>()
  /** Up again, but the pedal still holds them. */
  private readonly held = new Set<number>()
  private pedal = false

  hear(message: ArrayLike<number>): Word | null {
    const [kind, a, b] = [message[0]! & 0xf0, message[1] ?? 0, message[2] ?? 0]
    if (kind === ON && b > 0) {
      this.down.add(a)
      this.held.delete(a)
      return { kind: 'press', note: a, force: b / 127 }
    }
    if (kind === OFF || kind === ON) {
      this.down.delete(a)
      if (!this.pedal) return { kind: 'lift', notes: [a] }
      this.held.add(a)
      return null
    }
    if (kind === KEY_LEAN) return { kind: 'lean', note: a, force: b / 127 }
    if (kind === LEAN) return { kind: 'lean', note: null, force: a / 127 }
    if (kind !== KNOB) return null
    if (a === PEDAL) {
      this.pedal = b >= 64
      return this.pedal ? null : this.release(this.held)
    }
    if (a === SILENCE || a >= ALL_UP) return this.leave()
    if (a === AS_NEW) {
      this.pedal = false
      return this.release(this.held)
    }
    return TAKEN.some(([from, to]) => a >= from && a <= to) ? null : { kind: 'turn', knob: a, at: b / 127 }
  }

  /** Whatever is down comes up. */
  leave(): Word | null {
    return this.release(this.down, this.held)
  }

  private release(...sets: Set<number>[]): Word | null {
    const notes = sets.flatMap((s) => [...s])
    for (const s of sets) s.clear()
    return notes.length > 0 ? { kind: 'lift', notes } : null
  }
}

/** Columns that are left free behind the comb: what is written there now must not be read before the wall has gone around. */
const BEHIND = 5
/** Columns before its own beginning at which a key that is held for a whole turn stops writing. */
const GAP = 16
/** Seconds a mark is long at least. */
const LEAST = 0.05
/** Seconds after which a key that has come up is given up, because the wheel does not turn. */
const PATIENCE = 1

export interface Key {
  readonly note: number
  readonly vessel: number
  readonly clay: ClayId
  readonly v: number
  force: number
  /** Seconds. */
  readonly pressed: number
  lifted: number | null
  /** It set the wheel going, so there is nothing before it. */
  readonly first: boolean
  /** Where the wheel stood when it went down, how far it has been written, and where it stood when it came up; in the direction it went then. */
  way: 1 | -1
  from: number | null
  laid: number
  until: number
}

/** Presses keys into walls that move past. Times are in seconds, on the clock of the frames. */
export class Punch {
  readonly keys: Key[] = []
  private readonly workshop: Workshop

  constructor(workshop: Workshop) {
    this.workshop = workshop
  }

  /** The pitch goes to the nearest tooth: whatever is played is in tune with the rest of the piece. */
  press(pot: Vessel, note: number, force: number, clay: ClayId, at: number, first = false): Key {
    this.lift([note], at)
    const v = withinReach(pot, heightOf(pot, 440 * 2 ** ((note - 69) / 12)))
    const teeth = teethOf(pot, this.workshop.world)
    const key: Key = {
      note, vessel: pot.id, clay, v: teeth.n > 0 ? teeth.v[nearestTooth(teeth, v)]! : v, force, pressed: at, lifted: null, first, way: 1, from: null, laid: 0, until: Infinity,
    }
    this.keys.push(key)
    return key
  }

  lift(notes: readonly number[], at: number): Key[] {
    const up = this.keys.filter((k) => k.lifted === null && notes.includes(k.note))
    for (const key of up) key.lifted = at
    return up
  }

  /** What has gone past the comb since the last time. `phase` is what is heard at this moment, not what is on its way. */
  write(time: number, wheels: ReadonlyMap<number, Pick<VesselRuntime, 'phase' | 'rate' | 'burning'>>): void {
    for (const key of [...this.keys]) {
      const pot = this.workshop.vessel(key.vessel)
      const wheel = wheels.get(key.vessel)
      const isStuck = !wheel?.burning && key.lifted !== null && time - key.lifted > PATIENCE
      if (!pot || isStuck) this.keys.splice(this.keys.indexOf(key), 1)
      else if (wheel?.burning && this.advance(key, pot, time, wheel)) this.keys.splice(this.keys.indexOf(key), 1)
    }
  }

  /** True when there is nothing more to come. */
  private advance(key: Key, pot: Vessel, time: number, { phase, rate }: Pick<VesselRuntime, 'phase' | 'rate'>): boolean {
    const way = rate < 0 ? -1 : 1
    const stood = (at: number): number => way * (phase - rate * Math.max(0, time - at))
    const now = way * phase
    if (key.from === null) {
      key.way = way
      key.from = key.first ? Math.max(stood(key.pressed), Math.floor(now)) : stood(key.pressed)
      key.laid = key.from
    }
    // A hand rubs the wheel to and fro. What was written stays, the rest of it would be a guess.
    if (key.way !== way) return true
    if (key.lifted !== null && key.until === Infinity) key.until = Math.max(stood(key.lifted), key.from + LEAST * Math.abs(rate))
    const end = Math.min(key.until, key.from + 1 - GAP / COLS)
    const to = Math.min(end, now - BEHIND / COLS)
    if (to > key.laid || (key.laid === key.from && to >= key.from)) {
      const at = (s: number): { u: number; v: number } => ({ u: columnAt(COMB_ANGLE, key.v, pot.twist, way * s), v: key.v })
      this.workshop.lay(pot.id, key.clay, at(key.laid), at(to), { amount: clamp(0.24 + 0.76 * key.force ** 0.8, 0, 1), width: 4 / COLS, tail: 1, height: 3 / ROWS })
      key.laid = to
    }
    return key.lifted !== null && key.laid >= end - 1e-9
  }
}
