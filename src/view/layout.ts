import { COMB_ANGLE, PROFILE_N, type Vessel, type VesselRuntime } from '../core/contract.ts'
import { HOVER, leanOffset, radiusAt, wheelRadius } from '../core/geometry.ts'
import { TAU, type Vec3, clamp } from '../core/math.ts'
import { CORE_V } from './rays.ts'

/** Where the parts of a vessel stand. Hands and overlays that point at them should ask here instead of measuring again. */
export interface Standing {
  x: number
  z: number
  /** Height of the foot above the undisturbed floor. */
  foot: number
  height: number
  twist: number
  phase: number
  profile: Float32Array
}

export interface Pose {
  lift: number
  bendX: number
  bendZ: number
  squash: number
}

export const REST: Pose = { lift: 0, bendX: 0, bendZ: 0, squash: 0 }

export const maxRadius = (profile: Float32Array): number => profile.reduce((a, b) => Math.max(a, b), 0)

/** Distance of the comb's post from the axis of the wheel: just outside the ring, never inside the belly. */
export const combDistance = (vessel: Vessel): number =>
  Math.max(wheelRadius(vessel.beats) + 0.13, maxRadius(vessel.profile) + 0.2)

export function combFoot(vessel: Vessel): [number, number] {
  const d = combDistance(vessel)
  return [vessel.x + Math.sin(COMB_ANGLE * TAU) * d, vessel.z + Math.cos(COMB_ANGLE * TAU) * d]
}

const swollen = new Map<number, Float32Array>()

/** Wind on the belly swells it without touching the stored profile. */
function windProfile(vessel: Vessel, girth: number): Float32Array {
  if (Math.abs(girth) < 1e-3) return vessel.profile
  let p = swollen.get(vessel.id)
  if (!p) swollen.set(vessel.id, (p = new Float32Array(PROFILE_N)))
  for (let i = 0; i < PROFILE_N; i++) p[i] = vessel.profile[i]! * Math.max(0.2, 1 + girth * Math.sin((i / (PROFILE_N - 1)) * Math.PI))
  return p
}

export function standing(vessel: Vessel, run: VesselRuntime | undefined, pose: Pose = REST): Standing {
  const phase = run?.phase ?? vessel.offset
  const [ox, oz] = leanOffset(vessel.lean, phase)
  return {
    x: vessel.x + ox,
    z: vessel.z + oz,
    foot: HOVER + pose.lift,
    height: vessel.height,
    twist: vessel.twist + (run?.gust.twist ?? 0),
    phase,
    profile: windProfile(vessel, run?.gust.girth ?? 0),
  }
}

export const coreOf = (s: Standing): Vec3 => [s.x, s.foot + CORE_V * s.height, s.z]

export function wallAtComb(s: Standing, v: number, relief: number): Vec3 {
  const r = radiusAt(s.profile, clamp(v, 0, 1)) + relief
  return [s.x + Math.sin(COMB_ANGLE * TAU) * r, s.foot + v * s.height, s.z + Math.cos(COMB_ANGLE * TAU) * r]
}
