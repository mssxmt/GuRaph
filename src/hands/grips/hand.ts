import type { World } from '../../core/contract.ts'
import { HOVER, columnAt, wheelRadius } from '../../core/geometry.ts'
import { TAU, clamp, turnDelta } from '../../core/math.ts'
import { FOOT_HZ, SCALES, girthGainAt, nearestTooth, octaves, scaleSpec, teethOf } from '../../core/pitch.ts'
import {
  type Bench, type Finger, type Grip, SLOP, type Shown, type VesselHit, brush, contactOf, footprintOf, isBurning, openStep, setAlight,
  standing, touching,
} from '../grip.ts'
import { wordsFor } from '../hints.ts'
import { gain, lateness, signed, tidy } from '../measure.ts'
import { noteName } from '../../trace/units.ts'
import { createMotion, createShaker, isTap } from '../motion.ts'
import { createPalm } from '../palm.ts'
import { type Hit, type WallPoint, rimAxes } from '../pick.ts'
import { axisOf, radiusOf, swellAt } from '../stance.ts'

const GRAB_PX = 54
const FOLD_TURNS = 3

/** Draws x to a value it is almost at. */
export const magnet = (x: number, to: number, reach: number): number => (Math.abs(x - to) < reach ? to : x)

/** The skin is held where it is touched, and goes where the finger goes. Shaken, it folds. */
export function kneading(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, sound, bodies } = bench
  const id = hit.id
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shaker = createShaker()
  const palm = createPalm(bench, id)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' } }
  let last: WallPoint | null = null
  let turnsSeen = 0
  let sinceFold = 0
  let folds = 0
  let turned = 0
  let climbed = 0

  sound.hold(id, true)
  bodies.nudge(id, 0, 0, 0.9)
  const letGo = (): void => {
    palm.lift()
    sound.hold(id, false)
    bodies.loosen(id)
    commit()
  }
  return {
    shown,
    vessel: id,
    step(f, dt) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      const radius = brush(bench.lens, stance, at.depth, GRAB_PX, 0.05)
      shown.contact = contactOf(stance, at, radius, 'hand', f)
      palm.rest(at, radius * 0.6, 0.4 + 0.6 * f.pressure)
      // The wheel needs a moment to stop. Until the finger moves, nothing is dragged along by that; what has slipped
      // on is turned back, so that the finger ends up on what it reached for.
      if (!last || motion.reach <= SLOP) {
        sound.scrub(id, turnDelta(at.u, hit.u) * (1 - Math.exp(-14 * dt)))
        last = at
        return
      }
      const shaken = shaker.add(f.x, f.y, f.t)
      // Shaking is for folding: the more it shakes, the less the to and fro may smear.
      const grip = 1 / (1 + shaken)
      const from = columnAt(last.angle, last.v, stance.twist, stance.phase)
      const du = turnDelta(from, at.u) * grip
      const dv = (at.v - last.v) * grip
      if (Math.abs(du) + Math.abs(dv) > 1e-6) {
        workshop.push(id, { u: from, v: last.v }, du, dv, radius)
        turned += du
        climbed += dv
      }
      last = at

      const scale = bench.lens.scale(at.depth)
      const [rx, , rz] = bench.lens.right
      const sideways = (f.x - finger.x) / scale
      bodies.pull(id, rx * sideways * 0.34, rz * sideways * 0.34)
      bodies.press(id, clamp(((f.y - finger.y) / scale) * 0.12, -0.1, 0.16))

      if (shaken === 0) sinceFold = 0
      else if (shaken !== turnsSeen && ++sinceFold === FOLD_TURNS) {
        sinceFold = 0
        folds++
        workshop.fold(id)
        bodies.nudge(id, 0, 0, 8)
        bench.did('fold')
      }
      turnsSeen = shaken
      shown.words = folds ? `揉む　${2 ** folds} 倍` : wordsFor('knead')
      const { beats, height } = stance.vessel
      shown.figures = folds ? null : `${signed(turned * beats, 2)} 拍  ${signed(climbed * octaves(height) * 12, 1)} 半音`
    },
    end(f) {
      letGo()
      if (!isTap(motion, f.t)) return void bench.did('knead')
      sound.knock(id, hit.v, 0.5 + 0.5 * f.pressure)
      const a = hit.angle * TAU
      bodies.nudge(id, -Math.sin(a) * 1.5, -Math.cos(a) * 1.5, 0.8)
      bench.did('knock')
    },
    cancel: letGo,
  }
}

/** The silhouette follows the finger: drawing along it draws the vessel. */
export function shaping(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, bodies } = bench
  const id = hit.id
  const side = hit.edge || 1
  const commit = openStep(workshop)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'body' }, words: wordsFor('shape') }
  let changed = 0
  const letGo = (): void => {
    bodies.loosen(id)
    if (changed > 0.01) bench.did('shape')
    commit()
  }
  /** How wide the wall is where the finger is, and how wide the finger would have it. */
  const span = (f: Finger) => {
    const now = touching(bench, id, f)
    if (!now) return null
    const { stance, at } = now
    const [ax, az] = axisOf(stance, at.v)
    const axis = bench.lens.spot([ax, stance.y + at.v * stance.height, az])
    return { stance, at, depth: axis.depth, have: radiusOf(stance, at.v), reach: (side * (f.x - axis.x)) / bench.lens.scale(axis.depth) }
  }
  const start = span(finger)
  const slack = start ? start.reach - start.have : 0
  return {
    shown,
    vessel: id,
    step(f) {
      const now = span(f)
      if (!now) return
      const { stance, at } = now
      const dr = clamp((now.reach - slack - now.have) / swellAt(stance, at.v), -0.25, 0.25)
      const width = clamp(80 / (bench.lens.scale(now.depth) * stance.vessel.height), 0.05, 0.3)
      if (Math.abs(dr) > 1e-4) {
        workshop.shape(id, at.v, dr, width)
        changed += Math.abs(dr)
      }
      const [rx, , rz] = bench.lens.right
      bodies.pull(id, rx * side * dr * 1.4, rz * side * dr * 1.4)
      shown.contact = contactOf(stance, at, width * 0.6, 'hand', f)
      shown.figures = gain(girthGainAt(stance.vessel.profile, at.v))
    },
    end: letGo,
    cancel: letGo,
  }
}

/** The lip: sideways it wrings the vessel, upwards it draws it out. The first pixels decide which. */
export function wringing(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop, sound, bodies } = bench
  const id = hit.id
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'rim' } }
  const { twist, height } = workshop.vessel(id)!
  let way: 'twist' | 'stretch' | null = null
  const letGo = (): void => {
    bodies.loosen(id)
    if (way) bench.did(way)
    commit()
  }
  return {
    shown,
    vessel: id,
    step(f) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      const { lens } = bench
      motion.add(f.x, f.y, f.t)
      shown.contact = { ...contactOf(stance, at, 0.05, 'hand', f), v: 1 }
      const dx = f.x - finger.x
      const dy = f.y - finger.y
      if (!way) {
        if (motion.reach <= SLOP + 1) return
        way = Math.abs(dx) > Math.abs(dy) ? 'twist' : 'stretch'
        shown.words = wordsFor(way)
      }
      const depth = lens.spot([stance.x, stance.y + stance.height, stance.z]).depth
      if (way === 'twist') {
        // The far lip runs the other way.
        const facing = Math.atan2(lens.eye[0] - stance.x, lens.eye[2] - stance.z)
        const front = Math.cos(hit.angle * TAU - facing) >= 0 ? 1 : -1
        // Half of the shear happens above the waist, so the lip itself keeps up with the finger.
        const turned = twist + (front * 2 * dx) / (TAU * radiusOf(stance, 1) * lens.scale(depth))
        workshop.setTwist(id, f.alt ? turned : magnet(turned, 0, 0.035))
        shown.figures = `捻 ${signed(stance.vessel.twist, 2)} 回`
      } else {
        const tall = height + lens.rise(-dy, depth)
        workshop.setHeight(id, f.alt ? tall : magnet(tall, 2, 0.05))
        shown.figures = `${octaves(stance.vessel.height).toFixed(1)} oct`
      }
    },
    end(f) {
      letGo()
      if (isTap(motion, f.t)) sound.knock(id, 1, 0.4 + 0.5 * f.pressure)
    },
    cancel: letGo,
  }
}

/** Upward speed, in pixels per second, from which on a vessel leaves the floor. */
const FLING = 1000
const CALM = 420
/** Seconds over which the speed of a flick is measured. */
const WINDOW = 0.07

/** Where the vessel in the hand came from, when it did not stand on the floor before. */
type Origin = { deed: 'tear' } | { deed: 'copy'; of: number } | null

/** Carrying a vessel over the floor, onto another one, or up into the air and letting it fall. */
export function carrying(bench: Bench, id: number, finger: Finger, commit = openStep(bench.workshop), origin: Origin = null): Grip {
  const { workshop, sound, bodies } = bench
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'foot' }, words: wordsFor(origin?.deed ?? 'move') }
  const first = workshop.vessel(id)!
  const floor = bench.lens.floor(finger.x, finger.y)
  const offset = floor ? [first.x - floor[0], first.z - floor[1]] as const : [0, 0] as const
  /** Where it was put down last, the earliest first. The speed lags behind the finger by its window, and so does this. */
  const rests = [{ x: first.x, z: first.z, px: finger.x, py: finger.y, t: finger.t }]
  let onto: number | null = null
  let airborne = false

  const depthOf = (x: number, z: number): number => bench.lens.spot([x, HOVER, z]).depth
  /** Put back where it was taken from, a copy has never been. */
  const home = (under: number | null): boolean => origin?.deed === 'copy' && under === origin.of

  function land(speed: number): void {
    const vessel = workshop.vessel(id)
    const force = clamp((speed - 1.6) / 6.6, 0, 1)
    if (!vessel || force < 0.05) {
      if (vessel) sound.knock(id, 0.05, clamp(speed / 6, 0.1, 0.6))
      sound.hold(id, false)
      return commit()
    }
    // A breath of stillness at the moment of impact is what makes it a blow.
    bodies.press(id, 0.18 + 0.26 * force)
    bench.after(0.075, () => {
      const stance = bench.stance(id)
      if (stance) {
        const facing = Math.atan2(bench.lens.eye[0] - stance.x, bench.lens.eye[2] - stance.z) / TAU
        workshop.shatter(id, force, { u: columnAt(facing, 0.12, stance.twist, stance.phase), v: 0.12 })
        bench.did('throw')
      }
      bodies.loosen(id)
      sound.hold(id, false)
      commit()
      bench.after(0.85, () => bodies.nudge(id, 0, 0, -3 * force))
    })
  }

  return {
    shown,
    vessel: id,
    step(f, dt) {
      const vessel = workshop.vessel(id)
      if (!vessel) return
      const { lens } = bench
      motion.add(f.x, f.y, f.t)
      if (motion.reach <= SLOP && !origin) return
      const [vx, vy] = motion.velocity(f.t, WINDOW)
      while (!airborne && rests.length > 1 && rests[1]!.t <= f.t - WINDOW) rests.shift()
      const calm = rests[0]!
      if (!airborne && -vy > FLING && -vy > 1.4 * Math.abs(vx)) {
        // Going up the picture also means going away over the floor. Take back what the flick has already moved.
        airborne = true
        onto = null
        sound.hold(id, true)
      }
      if (airborne) {
        const depth = depthOf(calm.x, calm.z)
        const aside = (f.x - calm.px) / lens.scale(depth)
        workshop.move(id, calm.x + lens.right[0] * aside, calm.z + lens.right[2] * aside)
        const lift = clamp(lens.rise(calm.py - f.y, depth), 0, 3.6)
        bodies.raise(id, lift)
        bodies.pull(id, 0, 0)
        shown.words = wordsFor('throw')
        shown.figures = `${lift.toFixed(2)} m`
        return
      }
      const ground = lens.floor(f.x, f.y)
      // Close to the horizon a pixel is worth many metres.
      if (!ground || Math.hypot(ground[0] - lens.eye[0], ground[1] - lens.eye[2]) > 34) return
      const others = workshop.world.vessels.filter((v) => v.id !== id).map(footprintOf)
      const spot = standing(ground[0] + offset[0], ground[1] + offset[1], footprintOf(vessel).radius, others)
      const dx = spot.x - vessel.x
      const dz = spot.z - vessel.z
      if (Math.abs(dx) + Math.abs(dz) > 1e-5) workshop.move(id, spot.x, spot.z)
      onto = spot.onto
      const under = onto === null ? undefined : workshop.vessel(onto)
      // On top of the other one it would stick out of the picture, and the eye cannot follow: the ground under the finger
      // would slip away. Half sunk into it, the two already look like the one they are about to become.
      bodies.carry(id, under ? under.height * 0.5 : origin ? 0.3 : 0.07)
      // Jelly: the rim trails behind.
      if (dt > 0) bodies.pull(id, (-dx / dt) * 0.045, (-dz / dt) * 0.045)
      if (Math.hypot(vx, vy) < CALM) rests.push({ x: spot.x, z: spot.z, px: f.x, py: f.y, t: f.t })
      shown.words = under && !home(onto) ? wordsFor('merge') : wordsFor(origin?.deed ?? 'move')
      shown.figures = under ? `${vessel.name} + ${under.name}` : `x ${signed(spot.x, 2)}  z ${signed(spot.z, 2)}`
    },
    end(f) {
      const vessel = workshop.vessel(id)
      if (!vessel) return commit()
      if (isTap(motion, f.t) && !origin) {
        bodies.loosen(id)
        sound.knock(id, 0.04, 0.5 + 0.5 * f.pressure)
        bench.did('knock')
      } else if (home(onto)) {
        workshop.sink(id)
      } else if (airborne) {
        const up = -motion.velocity(f.t, WINDOW)[1] / bench.lens.scale(depthOf(vessel.x, vessel.z))
        return bodies.toss(id, clamp(up, 0, 8), land)
      } else if (onto !== null) {
        const lit = isBurning(bench, id) && !isBurning(bench, onto)
        workshop.merge(onto, id)
        if (lit) setAlight(bench, onto, true)
        bodies.nudge(onto, 0, 0, 7)
        bench.did('merge')
      } else {
        bodies.loosen(id)
        bench.did(origin?.deed ?? 'move')
      }
      commit()
    },
    cancel() {
      bodies.loosen(id)
      if (airborne) sound.hold(id, false)
      commit()
    },
  }
}

/** Pulls a second one out of a vessel. Nothing is made before the hand moves, or a mere touch would leave a twin behind. */
export function copying(bench: Bench, id: number, finger: Finger): Grip {
  const motion = createMotion(finger.x, finger.y, finger.t)
  let carried: Grip | null = null
  return {
    get shown() {
      return carried?.shown ?? { over: { vessel: id, zone: 'foot' }, words: wordsFor('copy') }
    },
    get vessel() {
      return carried?.vessel ?? id
    },
    step(f, dt) {
      motion.add(f.x, f.y, f.t)
      if (!carried && motion.reach > SLOP) {
        const { workshop } = bench
        const { x, z } = workshop.vessel(id)!
        const commit = openStep(workshop)
        const twin = workshop.copy(id, x, z)
        if (twin && isBurning(bench, id)) setAlight(bench, twin.id, true)
        carried = twin ? carrying(bench, twin.id, finger, commit, { deed: 'copy', of: id }) : carrying(bench, id, finger, commit)
      }
      carried?.step(f, dt)
    },
    end(f) {
      if (carried) carried.end(f)
      else bench.sound.knock(id, 0.04, 0.5 + 0.5 * f.pressure)
    },
    cancel: () => carried?.cancel(),
  }
}

/** Off centre: the wheel hurries through one half of every turn and drags through the other. */
export function leaning(bench: Bench, id: number, finger: Finger): Grip {
  const { workshop } = bench
  const commit = openStep(workshop)
  const { lean } = workshop.vessel(id)!
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'foot' }, words: wordsFor('lean') }
  return {
    shown,
    vessel: id,
    step(f) {
      const x = lean + (f.x - finger.x) / 150
      workshop.setLean(id, f.alt ? x : magnet(x, 0, 0.04))
      const now = workshop.vessel(id)
      if (now) shown.figures = `芯 ${now.lean.toFixed(2)}`
    },
    end() {
      bench.did('lean')
      commit()
    },
    cancel: commit,
  }
}

/** Every degree of the scale in cents above C1, from the lowest shift upwards. */
function ladder(world: World): number[] {
  return Array.from(teethOf({ height: 9, shift: -36 }, world).hz, (hz) => 1200 * Math.log2(hz / FOOT_HZ))
}

/** The comb slides along the wall and catches tooth by tooth. */
export function sliding(bench: Bench, hit: Extract<Hit, { kind: 'comb' }>, finger: Finger): Grip {
  const { workshop, sound } = bench
  const { id } = hit
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const vessel = workshop.vessel(id)!
  const { shift, height } = vessel
  const teeth = teethOf(vessel, workshop.world)
  const steps = ladder(workshop.world)
  const held = teeth.n ? 1200 * Math.log2(teeth.hz[nearestTooth(teeth, hit.v)]! / FOOT_HZ) : 0
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'comb' } }
  return {
    shown,
    vessel: id,
    step(f) {
      motion.add(f.x, f.y, f.t)
      const now = workshop.vessel(id)
      if (!now || motion.reach <= SLOP) return
      const depth = bench.lens.spot([now.x, HOVER + hit.v * height, now.z]).depth
      const wanted = held + (bench.lens.rise(finger.y - f.y, depth) / height) * octaves(height) * 1200
      const caught = f.alt ? wanted : steps.reduce((best, c) => (Math.abs(c - wanted) < Math.abs(best - wanted) ? c : best), held)
      const before = now.shift
      workshop.transpose(id, shift + (caught - held) / 100)
      if (now.shift !== before) sound.knock(id, hit.v, 0.16)
      shown.words = wordsFor('transpose')
      shown.figures = `${signed(now.shift - shift, 0)} 半音  ${noteName(FOOT_HZ * 2 ** (now.shift / 12))} –`
    },
    end(f) {
      if (isTap(motion, f.t)) {
        const i = SCALES.findIndex((s) => s.id === workshop.world.scale)
        workshop.tune(SCALES[(i + 1) % SCALES.length]!.id)
        shown.words = scaleSpec(workshop.world.scale).name
        shown.figures = null
        bench.did('tune')
      } else bench.did('transpose')
      commit()
    },
    cancel: commit,
  }
}

export const BEATS: readonly number[] = [0.25, 0.5, ...Array.from({ length: 32 }, (_, i) => i + 1)]
export const beatsFor = (radius: number): number =>
  BEATS.reduce((best, b) => (Math.abs(wheelRadius(b) - radius) < Math.abs(wheelRadius(best) - radius) ? b : best))

/** Loops of a beat and more slip by quarters of a beat, stutters by sixteenths of themselves. */
const slip = (offset: number, beats: number): number => {
  const grid = beats < 1 ? 16 : 4 * beats
  return Math.round(offset * grid) / grid
}

/**
 * The rim of the wheel. Away from the vessel it widens, and a wider wheel takes more beats to go round. Along the turn
 * it slips against the beat, and everything on the wall comes in earlier or later. The first pixels decide which.
 */
export function wheeling(bench: Bench, hit: Extract<Hit, { kind: 'wheel' }>, finger: Finger): Grip {
  const { workshop, sound } = bench
  const { id } = hit
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'wheel' }, words: wordsFor('beats') }
  const vessel = workshop.vessel(id)!
  const { beats: first, offset } = vessel
  const polar = (f: Finger): { r: number; a: number } | null => {
    const floor = bench.lens.floor(f.x, f.y)
    if (!floor) return null
    const [x, z] = [floor[0] - vessel.x, floor[1] - vessel.z]
    return { r: Math.hypot(x, z), a: Math.atan2(x, z) / TAU }
  }
  const slack = wheelRadius(first) - (polar(finger)?.r ?? hit.radius)
  let way: 'beats' | 'late' | null = null
  let last = polar(finger)
  let turned = 0
  return {
    shown,
    vessel: id,
    step(f) {
      motion.add(f.x, f.y, f.t)
      const now = workshop.vessel(id)
      const at = polar(f)
      if (!now || !at) return
      if (!way) {
        if (motion.reach <= SLOP) return
        const { out, along } = rimAxes(bench.lens, vessel, hit.angle)
        const [dx, dy] = [f.x - finger.x, f.y - finger.y]
        way = Math.abs(dx * out[0] + dy * out[1]) >= Math.abs(dx * along[0] + dy * along[1]) ? 'beats' : 'late'
      }
      if (way === 'beats') {
        const beats = beatsFor(at.r + slack)
        if (beats !== now.beats) {
          workshop.setBeats(id, beats)
          sound.knock(id, 0.02, 0.14)
        }
        shown.words = `${tidy(now.beats)} 拍`
        shown.figures = `${((now.beats * 60) / workshop.world.bpm).toFixed(2)} 秒/回`
        return
      }
      turned += last ? turnDelta(last.a, at.a) : 0
      last = at
      // The wall moves against the angle, so what is pulled along with the turn arrives at the comb later.
      const to = f.alt ? offset - turned : slip(offset - turned, now.beats)
      if (Math.abs(turnDelta(now.offset, to)) > 1e-6) {
        workshop.setOffset(id, to)
        if (!f.alt) sound.knock(id, 0.02, 0.1)
      }
      const late = lateness(now)
      shown.words = late ? `頭が ${tidy(Math.abs(late))} 拍 ${late > 0 ? '遅れる' : '早まる'}` : '頭がそろう'
      shown.figures = `${((Math.abs(late) * 60) / workshop.world.bpm).toFixed(2)} 秒`
    },
    end() {
      const now = workshop.vessel(id)
      if (way && now && (now.beats !== first || now.offset !== offset)) bench.did(way)
      commit()
    },
    cancel: commit,
  }
}
