import { COMB_ANGLE, PROFILE_N } from '../core/contract.ts'
import { TAU, type Vec3, clamp } from '../core/math.ts'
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

/** Radii as they stand, pressed flat or filled by the wind: the shaders never see the stored profile. */
export function outlineOf(s: Stance, out: Float32Array = new Float32Array(PROFILE_N)): Float32Array {
  for (let i = 0; i < PROFILE_N; i++) out[i] = radiusOf(s, i / (PROFILE_N - 1))
  return out
}
