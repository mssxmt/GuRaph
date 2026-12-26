import { type Camera, COLS, COMB_ANGLE, PROFILE_N, ROWS, type Vessel } from './contract.ts'
import { TAU, type Vec3, add, clamp, cross, frac, normalize, scale, sub } from './math.ts'

/** How far relief stands out of the wall, in world units at full amount. */
export const RELIEF_CLAY = 0.055
export const RELIEF_GOLD = 0.014
export const RELIEF_PRESS = -0.05
/** Gap between the floor and the foot: vessels levitate above their wheels. */
export const HOVER = 0.2
/** Both ends are fitted with metal. By the collar around the mouth a body is wrung and drawn out, by the outlet below it is carried. */
export const COLLAR = 0.945
export const OUTLET = 0.066
/** Radial offset of the whole vessel at lean = 1. */
export const LEAN_OFFSET = 0.14
/** Ground distance an ember covers in one beat. */
export const UNITS_PER_BEAT = 0.5
/** Radius of the wheel under a vessel: longer loops sit on larger wheels. */
export const wheelRadius = (beats: number): number => 0.62 + 0.2 * Math.sqrt(beats)

/** What is left of the width at the very bottom and at the mouth, and how round it draws together: 2 is an egg, 1 a cone. */
const [TIP, MOUTH, ROUND] = [0.05, 0.17, 1.7]
/** 1 half way up, where the wall has the width it was given, less towards both ends. */
const closing = (v: number): number => {
  const end = v < 0.5 ? TIP : MOUTH
  return end + (1 - end) * (1 - Math.abs(2 * clamp(v, 0, 1) - 1) ** ROUND) ** (1 / ROUND)
}

/**
 * Radius of the body at height v, as it is seen and touched. It draws together towards both ends whatever width the wall
 * was given: with an open top on a flat foot every one of them was a pot, and with round shoulders a pot with a lid.
 * Nothing that ends in a point can be put down, so it has to float. Closing the profile itself was rejected, because that
 * is the EQ as well, and the lowest and the highest notes of everything ever made would have fallen silent.
 */
export const radiusAt = (profile: Float32Array, v: number): number => widthAt(profile, v) * closing(v)

/** Width the wall was given at height v, linear between samples: what is heard of it. */
export function widthAt(profile: Float32Array, v: number): number {
  const x = clamp(v, 0, 1) * (PROFILE_N - 1)
  const i = Math.min(PROFILE_N - 2, Math.floor(x))
  const t = x - i
  return profile[i]! * (1 - t) + profile[i + 1]! * t
}

/**
 * The one relation that ties sight and sound together. Pot-frame column u sits at world angle
 *   a = COMB_ANGLE + u + twist · (v − 0.5) − phase
 * so at phase p the comb reads column p (minus the shear at that height): u is simply the position in the loop,
 * and u = 0 is the downbeat whatever the number of beats.
 */
export const angleOf = (u: number, v: number, twist: number, phase: number): number =>
  frac(COMB_ANGLE + u + twist * (v - 0.5) - phase)
export const columnAt = (angle: number, v: number, twist: number, phase: number): number =>
  frac(angle - COMB_ANGLE - twist * (v - 0.5) + phase)

/** Columns that cover the same length on the wall as one row; brushes use it to be round. */
export function colsPerRow(vessel: Pick<Vessel, 'profile' | 'height'>, v: number): number {
  const col = (radiusAt(vessel.profile, v) * TAU) / COLS
  return vessel.height / ROWS / Math.max(1e-4, col)
}

/** Ground offset of a vessel that sits off centre; it circles with the wheel. */
export function leanOffset(lean: number, phase: number): [number, number] {
  const a = -phase * TAU
  return [Math.sin(a) * lean * LEAN_OFFSET, Math.cos(a) * lean * LEAN_OFFSET]
}

/**
 * Phase the player hears and sees, given steady turns t. Leaning makes one half of every turn hurry
 * and the other half drag; the wheel stays monotonic up to lean = 1.
 */
export const lurch = (t: number, lean: number): number => t + (lean * 0.8 * Math.sin(TAU * t)) / TAU

/** The way back from there: how far into its turn a leaning wheel is in time when it stands at this phase. */
export function steady(phase: number, lean: number): number {
  if (lean === 0) return phase
  let t = phase
  for (let i = 0; i < 6; i++) t -= (lurch(t, lean) - phase) / (1 + lean * 0.8 * Math.cos(TAU * t))
  return t
}

/** Point on the bare wall, relief not included. */
export function wallPoint(vessel: Vessel, angle: number, v: number, phase: number): Vec3 {
  const r = radiusAt(vessel.profile, v)
  const [ox, oz] = leanOffset(vessel.lean, phase)
  return [
    vessel.x + ox + Math.sin(angle * TAU) * r,
    HOVER + v * vessel.height,
    vessel.z + oz + Math.cos(angle * TAU) * r,
  ]
}

export function eyeOf(camera: Camera): Vec3 {
  const cp = Math.cos(camera.pitch * TAU)
  return add(camera.target, [
    Math.sin(camera.yaw * TAU) * cp * camera.distance,
    Math.sin(camera.pitch * TAU) * camera.distance,
    Math.cos(camera.yaw * TAU) * cp * camera.distance,
  ])
}

export interface Ray {
  origin: Vec3
  dir: Vec3
}

/** Ray through a point of the viewport given in normalised device coordinates (-1..1, y up). */
export function cameraRay(camera: Camera, aspect: number, ndcX: number, ndcY: number): Ray {
  const origin = eyeOf(camera)
  const forward = normalize(sub(camera.target, origin))
  const right = normalize(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)
  const h = Math.tan((camera.fov * TAU) / 2)
  return {
    origin,
    dir: normalize(add(forward, add(scale(right, ndcX * h * aspect), scale(up, ndcY * h)))),
  }
}

/** A jar that already looks thrown: narrow foot, belly below the middle, gathered neck, open lip. */
export function defaultProfile(girth = 1): Float32Array {
  const p = new Float32Array(PROFILE_N)
  for (let i = 0; i < PROFILE_N; i++) {
    const v = i / (PROFILE_N - 1)
    const belly = Math.sin(Math.pow(v, 0.78) * Math.PI)
    const foot = 0.4 * (1 - v)
    const lip = 0.4 * v + 0.12 * Math.pow(v, 9)
    p[i] = girth * (0.02 + foot + lip + 0.4 * belly)
  }
  return p
}
