import { COMB_ANGLE, PROFILE_N } from '../core/contract.ts'
import { TAU, type Vec3, clamp, lerp, smoothstep } from '../core/math.ts'
import { type Stance, axisOf, radiusOf } from '../hands/stance.ts'
import { CORE_V } from './rays.ts'

/** The star hangs on the axis, so a swaying vessel carries it along. */
export function coreOf(s: Stance): Vec3 {
  const [x, z] = axisOf(s, CORE_V)
  return [x, s.y + CORE_V * s.height, z]
}

export function wallAtComb(s: Stance, v: number, relief: number): Vec3 {
  const r = radiusOf(s, clamp(v, 0, 1)) + relief
  const [x, z] = axisOf(s, v)
  return [x + Math.sin(COMB_ANGLE * TAU) * r, s.y + v * s.height, z + Math.cos(COMB_ANGLE * TAU) * r]
}

/** 1 once the eye has gone into the vessel, through the wall or over the lip; 0 outside, and in between while it passes. */
export function insideOf(s: Stance, eye: Vec3): number {
  const v = (eye[1] - s.y) / s.height
  if (v <= 0 || v >= 1.05) return 0
  const [x, z] = axisOf(s, v)
  const room = radiusOf(s, clamp(v, 0, 1)) - Math.hypot(eye[0] - x, eye[2] - z)
  return smoothstep(0, 0.07, room) * (1 - smoothstep(0.97, 1.05, v))
}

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
