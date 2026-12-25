import type { Vessel, World } from '../../core/contract.ts'
import { TAU, clamp, ease, lerp, smoothstep, turnDelta } from '../../core/math.ts'
import { type Teeth, nearestTooth, teethOf } from '../../core/pitch.ts'
import { snapU, snapV } from '../../core/snap.ts'
import {
  type Bench, type Finger, type Grip, SLOP, type Shown, type VesselHit, brush, contactOf, footprintOf, joinFire, openStep, standing,
  touching, undercoat,
} from '../grip.ts'
import { layingDeed, wordsFor } from '../hints.ts'
import { beatAt, hertz, noteOf, pitchAt, tidy } from '../measure.ts'
import { createMotion } from '../motion.ts'
import type { WallPoint } from '../pick.ts'
import { radiusOf } from '../stance.ts'
import { carrying } from './hand.ts'

/** Sixteenth notes: fine enough for any rhythm a hand can mean, coarse enough to always sound meant. */
const PER_BEAT = 4
/** A touch shorter than this leaves a drop; a longer one is a line. */
const LINE_AFTER = 0.14
const PEN_PX = 15
const CHORD_CENTS = [386, 702] as const

const amountOf = (f: Finger): number => clamp(0.5 + 0.72 * f.pressure, 0.2, 1)

/** Lines above the lowest one of a chord, as distances up the wall: the scale's own idea of a third and a fifth. */
export function chordOffsets(teeth: Teeth, v: number): number[] {
  if (!teeth.n) return [0]
  const root = nearestTooth(teeth, v)
  const picks = new Set([root])
  for (const cents of CHORD_CENTS) {
    const hz = teeth.hz[root]! * 2 ** (cents / 1200)
    let best = -1
    for (let i = root + 1; i < teeth.n; i++)
      if (best < 0 || Math.abs(Math.log(teeth.hz[i]! / hz)) < Math.abs(Math.log(teeth.hz[best]! / hz))) best = i
    if (best > 0) picks.add(best)
  }
  return [...picks].map((i) => teeth.v[i]! - teeth.v[root]!)
}

const figuresOf = (vessel: Vessel, world: World, u: number, v: number): string => {
  const hz = pitchAt(vessel, world, v)
  return `${noteOf(hz)}  ${hertz(hz)}  ${beatAt(u, vessel.beats)}`
}

/** Pixels beyond the silhouette, as world units, from which on the wall gives way. */
const TEAR_REACH = 0.4
const TEAR_PX = 60

/**
 * Clay sticks to the turning wall wherever the finger rests: a drop, then a line, and after one turn a ring.
 * Pulled hard outwards, the lump comes off instead.
 */
export function laying(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, sound, bodies } = bench
  const { id } = hit
  const { clay, mark } = bench.held
  const vessel = workshop.vessel(id)!
  const commit = openStep(workshop)
  const takeBack = undercoat(workshop, vessel, clay)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' } }

  const start = finger.alt ? hit.u : snapU(hit.u, vessel.beats, PER_BEAT)
  const offsets = mark === 'comb' ? chordOffsets(teethOf(vessel, workshop.world), hit.v) : [0]
  const lay = (u0: number, v0: number, u1: number, v1: number, options: { amount: number; tail?: number; width?: number }): void => {
    const from = { u: start + u0, v: v0 }
    const to = { u: start + u1, v: v1 }
    if (offsets.length > 1) workshop.comb(id, clay, from, to, offsets, options)
    else workshop.lay(id, clay, from, to, options)
  }

  // Turns from the first mark, growing in reading order and never wrapping.
  let head = turnDelta(start, hit.u)
  const lead = head
  let drawn = 0
  let low = 0
  let high = 0
  let closed = false
  let pen = finger.alt ? hit.v : snapV(vessel, workshop.world, hit.v)
  let last: WallPoint | null = null
  let phase = bench.stance(id)?.phase ?? 0
  let amount = amountOf(finger)
  let outside = 0

  lay(0, pen, 0, pen, { amount })
  sound.touch(id, clay, pen, finger.pressure)

  const letGo = (): void => {
    sound.release(id)
    bodies.loosen(id)
  }
  return {
    shown,
    vessel: id,
    step(f, dt) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      if (last) head += stance.phase - phase + turnDelta(last.angle, at.angle) - stance.twist * (at.v - last.v)
      phase = stance.phase
      last = at
      amount = amountOf(f)
      const before = pen
      pen = ease(pen, f.alt ? at.v : snapV(stance.vessel, workshop.world, at.v), 30, dt)
      if (Math.abs(pen - before) < 1e-5) pen = before
      shown.contact = { ...contactOf(stance, at, brush(bench.lens, stance, at.depth, PEN_PX, 0.012), 'earth', f), v: pen }
      shown.figures = figuresOf(stance.vessel, workshop.world, start + head, pen)
      shown.words = wordsFor(layingDeed(mark))

      if (at.over > 10) {
        // The wall holds on to its clay and bends after the hand, until it cannot.
        const reach = at.over / bench.lens.scale(at.depth)
        const [rx, , rz] = bench.lens.right
        bodies.pull(id, rx * at.side * reach * 0.8, rz * at.side * reach * 0.8)
        outside += dt
        if (reach > TEAR_REACH && at.over > TEAR_PX && outside > 0.09) {
          letGo()
          takeBack()
          const floor = bench.lens.floor(f.x, f.y) ?? [vessel.x + rx * at.side * 2, vessel.z + rz * at.side * 2]
          const piece = workshop.tear(id, { u: at.u, v: at.v }, 0.17, floor[0], floor[1])
          bodies.nudge(id, -rx * at.side * 3, -rz * at.side * 3, 1)
          if (piece) {
            joinFire(bench, piece.id)
            return carrying(bench, piece.id, f, commit, true)
          }
          commit()
          return idle
        }
        shown.words = wordsFor('tear')
        sound.touch(id, clay, pen, f.pressure * 0.6)
        return
      }
      if (outside > 0) bodies.loosen(id)
      outside = 0
      sound.touch(id, clay, pen, f.pressure)
      if (motion.age(f.t) < LINE_AFTER && motion.reach < SLOP + 4) return

      // When the first mark snapped ahead of the finger, the line waits for the finger to get there.
      const goal = head < 0 && head >= lead - 0.004 ? 0 : head
      if (closed) {
        // Only a change of height leaves anything to draw.
        drawn = low = high = goal
        closed = Math.abs(pen - before) < 1e-4
        shown.words = '輪になった　鳴り続ける'
        return
      }
      const speed = Math.abs(bench.runtime.vessels.get(id)?.rate ?? 0)
      const limit = (speed * 5 + 1.2) * dt + Math.abs(goal - drawn) * 0.4
      let left = clamp(goal - drawn, -limit, limit)
      while (Math.abs(left) > 1e-5 && !closed) {
        const piece = clamp(left, -0.2, 0.2)
        // A hand never presses quite evenly; a ring that does sounds like a test tone.
        const firm = 0.93 + 0.07 * Math.sin((start + drawn) * 47 + pen * 60)
        lay(drawn, before, drawn + piece, pen, { amount: amount * firm, tail: 0 })
        drawn += piece
        left -= piece
        low = Math.min(low, drawn)
        high = Math.max(high, drawn)
        closed = high - low >= 1
      }
    },
    end() {
      letGo()
      // A line that simply stops would click off; it dies away like a drop does.
      if (high > 0.02 && !closed && high - low < 1) lay(high, pen, high, pen, { amount: amount * 0.95, width: 0.03 })
      bench.did(layingDeed(mark))
      commit()
    },
    cancel() {
      letGo()
      takeBack()
      commit()
    },
  }
}

const idle: Grip = { shown: {}, vessel: null, step() {}, end() {}, cancel() {} }

/** A cord rolled once around the wall. Pulling sideways twists more knots into it. */
export function rolling(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, sound } = bench
  const { id } = hit
  const { clay } = bench.held
  const vessel = workshop.vessel(id)!
  const commit = openStep(workshop)
  const steps = clamp(Math.round(vessel.beats * PER_BEAT), 4, 64)
  const first = clamp(Math.round(vessel.beats), 2, steps)
  const rotate = Math.round((finger.alt ? hit.u : snapU(hit.u, vessel.beats, PER_BEAT)) * steps)
  const v = finger.alt ? hit.v : snapV(vessel, workshop.world, hit.v)
  const takeBack = undercoat(workshop, vessel, clay, v - 0.07, v + 0.07)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' }, words: wordsFor('rope') }
  let pulses = 0
  const roll = (n: number, f: Finger): void => {
    if (n === pulses) return
    if (pulses) takeBack()
    pulses = n
    workshop.rope(id, clay, v, { pulses, steps, rotate, accent: 0.35 }, { amount: amountOf(f) })
    sound.touch(id, clay, v, f.pressure)
    shown.figures = `E(${pulses},${steps})  ${noteOf(pitchAt(vessel, workshop.world, v))}`
  }
  roll(first, finger)
  return {
    shown,
    vessel: id,
    step(f) {
      const now = touching(bench, id, f)
      if (!now) return
      roll(clamp(first + Math.round((f.x - finger.x) / 24), 1, steps), f)
      shown.contact = { ...contactOf(now.stance, now.at, brush(bench.lens, now.stance, now.at.depth, PEN_PX, 0.012), 'earth', f), v }
    },
    end() {
      sound.release(id)
      bench.did('rope')
      commit()
    },
    cancel() {
      sound.release(id)
      takeBack()
      commit()
    },
  }
}

/** A blade skipping on the turning wall. The longer the pull the longer the burst, the faster the pull the tighter it closes up. */
export function chattering(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, sound } = bench
  const { id } = hit
  const { clay } = bench.held
  const vessel = workshop.vessel(id)!
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const start = finger.alt ? hit.u : snapU(hit.u, vessel.beats, PER_BEAT)
  const v = finger.alt ? hit.v : snapV(vessel, workshop.world, hit.v)
  const takeBack = undercoat(workshop, vessel, clay)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' }, words: wordsFor('chatter') }
  let pace = 0
  let drawn = ''
  const cut = (length: number, climb: number, back: boolean, f: Finger): void => {
    const tight = lerp(1, 0.74, smoothstep(200, 1700, pace))
    const count = clamp(Math.round(length * vessel.beats * 6 + pace / 260), 3, 40)
    const ratio = back ? 1 / tight : tight
    const key = [Math.round(length * 256), count, ratio.toFixed(2), climb.toFixed(3), back].join()
    if (key === drawn) return
    if (drawn) takeBack()
    drawn = key
    workshop.chatter(id, clay, { u: back ? start - length : start, v }, { count, length, ratio, climb }, { amount: amountOf(f) })
    shown.figures = `${count} hits  ${tidy(length * vessel.beats)} beat  ×${ratio.toFixed(2)}`
  }
  cut(clamp(0.5 / vessel.beats, 0.03, 0.5), 0, false, finger)
  sound.touch(id, clay, v, finger.pressure)
  return {
    shown,
    vessel: id,
    step(f) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      shown.contact = contactOf(stance, at, brush(bench.lens, stance, at.depth, PEN_PX, 0.012), 'earth', f)
      sound.touch(id, clay, at.v, f.pressure)
      if (motion.reach <= SLOP) return
      const [vx, vy] = motion.velocity(f.t)
      pace = Math.max(pace * 0.985, Math.hypot(vx, vy))
      const dx = f.x - finger.x
      const around = Math.abs(dx) / (TAU * radiusOf(stance, v) * bench.lens.scale(at.depth))
      const climb = Math.abs(f.y - finger.y) > 12 ? (f.alt ? at.v : snapV(vessel, workshop.world, at.v)) - v : 0
      cut(clamp(around, Math.min(0.5, 0.25 / vessel.beats), 0.75), climb, dx < -SLOP, f)
    },
    end() {
      sound.release(id)
      bench.did('chatter')
      commit()
    },
    cancel() {
      sound.release(id)
      takeBack()
      commit()
    },
  }
}

const LEAST_MOUND = 0.34

/** The floor sticks to the finger and rises with it. Let go high enough, it is a vessel. */
export function scooping(bench: Bench, x: number, z: number, finger: Finger): Grip {
  const { workshop, sound, bodies } = bench
  const { clay } = bench.held
  const depth = bench.lens.spot([x, 0, z]).depth
  const mound = { x, z, height: 0.03, clay }
  const shown: Partial<Shown> = { mound, words: wordsFor('raise') }
  return {
    shown,
    vessel: null,
    step(f) {
      mound.height = clamp(bench.lens.rise(finger.y - f.y, depth), 0.03, 3.4)
      shown.figures = `${mound.height.toFixed(2)} m`
    },
    end() {
      if (mound.height < LEAST_MOUND) return
      const place = standing(x, z, 1.02, workshop.world.vessels.map(footprintOf))
      const commit = openStep(workshop)
      const at = place.onto === null ? place : aside(bench, x, z)
      const vessel = workshop.raise(at.x, at.z, clay, clamp(mound.height, 0.6, 3.4))
      if (vessel) {
        joinFire(bench, vessel.id)
        bodies.nudge(vessel.id, 0, 0, -4)
        sound.knock(vessel.id, 0.3, 0.5)
        bench.did('raise')
      } else shown.words = 'もう置けない　十二まで'
      commit()
    },
    cancel() {},
  }
}

/** Raised right on top of another vessel, the new one steps to the side of it. */
function aside(bench: Bench, x: number, z: number): { x: number; z: number } {
  const others = bench.workshop.world.vessels.map(footprintOf)
  for (let i = 0; i < 24; i++) {
    const a = i * 2.399963
    const spot = standing(x + Math.sin(a) * (1.2 + i * 0.2), z + Math.cos(a) * (1.2 + i * 0.2), 1.02, others)
    if (spot.onto === null) return spot
  }
  return { x: x + 3, z }
}
