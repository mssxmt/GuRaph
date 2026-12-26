import { COMB_ANGLE, PROFILE_N } from '../core/contract.ts'
import { columnAt } from '../core/geometry.ts'
import { TAU, type Vec3, clamp, frac, lerp, smoothstep } from '../core/math.ts'
import { type Stance, axisOf, radiusOf } from '../hands/stance.ts'
import { CORE_V } from './rays.ts'

/** The star hangs on the axis, so a swaying vessel carries it along. */
export function coreOf(s: Stance): Vec3 {
  const [x, z] = axisOf(s, CORE_V)
  return [x, s.y + CORE_V * s.height, z]
}

/**
 * Plates a body is clad in: the beats of its turn, doubled where they are few and taken together where they are many. Loops
 * of different length are bodies of different shape that way, and a joint is a place in time.
 */
export function platesOf(beats: number): number {
  let n = Math.max(1, Math.round(beats))
  while (n < 6) n *= 2
  for (const k of [2, 3]) while (n > 13 && n % k === 0 && n / k >= 6) n /= k
  return n
}
/** How flat the plates are. What spins too fast to be followed is round again, or it would flicker. */
export const flatness = (rate: number): number => 0.92 * (1 - smoothstep(3, 6, Math.abs(rate)))
/** Factor on the round radius at column u. Hands keep to the round one: it runs half way between joint and plate. Shaders repeat it: common.ts plated. */
export function plated(plates: number, flat: number, u: number): number {
  const c = Math.cos(Math.PI / plates)
  return lerp(1, (2 * c) / ((1 + c) * Math.cos(((frac(u * plates) - 0.5) / plates) * TAU)), flat)
}

export function wallAtComb(s: Stance, v: number, relief: number, flat = 0): Vec3 {
  const u = columnAt(COMB_ANGLE, v, s.twist, s.phase)
  const r = radiusOf(s, clamp(v, 0, 1)) * plated(platesOf(s.vessel.beats), flat, u) + relief
  const [x, z] = axisOf(s, v)
  return [x + Math.sin(COMB_ANGLE * TAU) * r, s.y + v * s.height, z + Math.cos(COMB_ANGLE * TAU) * r]
}

/**
 * 1 once the eye has gone into the vessel, 0 outside, and in between while it passes. Right over the mouth it counts as in:
 * looking down from there the inner wall already fills the picture.
 */
export function insideOf(s: Stance, eye: Vec3): number {
  const v = (eye[1] - s.y) / s.height
  if (v <= 0) return 0
  const [x, z] = axisOf(s, Math.min(v, 1))
  const wide = radiusOf(s, Math.min(v, 1))
  const above = (Math.max(v - 1, 0) * s.height) / wide
  // In shares of the radius: as a length the margin was wider than a narrow mouth, and nobody ever got in through one.
  return smoothstep(0, 0.12 + 0.55 * above, 1 - Math.hypot(eye[0] - x, eye[2] - z) / wide) * (1 - smoothstep(0.8, 1.7, above))
}
/** From down here nothing is seen of a vessel but its inner side. */
export const isUnderLip = (s: Stance, eye: Vec3): boolean => insideOf(s, eye) === 1 && eye[1] < s.y + s.height

/** Whether an eye inside a vessel can see anything of another one over its lip. */
export function peepsOver(other: Stance, { at, eye }: { at: Stance; eye: Vec3 }): boolean {
  const [x, z] = axisOf(at, 1)
  const [ox, oz] = axisOf(other, 1)
  const lip = (at.y + at.height - eye[1]) / (radiusOf(at, 1) + Math.hypot(eye[0] - x, eye[2] - z))
  const near = Math.hypot(eye[0] - ox, eye[2] - oz) - other.girth
  return near <= 0 || (other.y + other.height - eye[1]) / near > lip
}

/** The membrane that a fingertip pulls out of the floor. Shaders repeat it: ground.ts moundAt. */
export const TIP = 0.05
export const SKIRT = 0.19
/** Its radius at a share of its height. */
export const spireAt = (v: number): number => TIP * 0.8 + SKIRT * Math.log(1 / clamp(v, 0.03, 1))

export const UNFOLDING = 1.1
/** How far a new vessel has opened, seconds after it left the floor. Swings past the end a little, as clay does. */
export const unfolded = (age: number): number =>
  age <= 0 ? 0 : age >= UNFOLDING ? 1 : 1 - Math.exp(-age / 0.17) * Math.cos(age * 9.5)

/**
 * Radii as they stand, pressed flat or filled by the wind: the shaders never see the stored profile.
 * open: 0 while it is still the spire it was pulled up as, 1 once it is a vessel.
 */
export function outlineOf(s: Stance, open = 1, out: Float32Array = new Float32Array(PROFILE_N)): Float32Array {
  for (let i = 0; i < PROFILE_N; i++) {
    const v = i / (PROFILE_N - 1)
    out[i] = open === 1 ? radiusOf(s, v) : Math.max(0.02, lerp(spireAt(v), radiusOf(s, v), open))
  }
  return out
}
