import { COMB_ANGLE, PROFILE_N, type FrameState, type Link, type Vessel, type VesselRuntime, type Zone } from '../core/contract.ts'
import { HOVER, leanOffset, radiusAt, wheelRadius } from '../core/geometry.ts'
import { TAU, type Vec3, lerp } from '../core/math.ts'

export type Pose = FrameState['poses'] extends Map<number, infer P> ? P : never
export const AT_REST: Readonly<Pose> = { lift: 0, bendX: 0, bendZ: 0, squash: 0 }

/** A vessel as it stands this instant: lean, wind, wobble and lift applied. Everything a finger can hit is derived from it. */
export interface Stance {
  readonly vessel: Vessel
  /** Axis at the foot, on the floor. */
  readonly x: number
  readonly z: number
  /** Height of the foot above the floor. */
  readonly y: number
  readonly height: number
  /** Factor on every radius: what is pressed down gets wider. */
  readonly spread: number
  /** How much the wind fills the belly. */
  readonly wind: number
  readonly bendX: number
  readonly bendZ: number
  readonly twist: number
  readonly phase: number
  readonly burning: boolean
  /** Largest radius. */
  readonly girth: number
}

/** Share of the rim's sideways bend found at height v: a jelly stands still at the foot. */
export const bendAt = (v: number): number => v * v

export function stanceOf(vessel: Vessel, runtime?: VesselRuntime, pose: Readonly<Pose> = AT_REST): Stance {
  const phase = runtime?.phase ?? 0
  const [ox, oz] = leanOffset(vessel.lean, phase)
  const shape = { vessel, spread: 1 + 0.4 * pose.squash, wind: runtime?.gust.girth ?? 0 }
  let girth = 0
  for (let i = 0; i < PROFILE_N; i++) girth = Math.max(girth, radiusOf(shape, i / (PROFILE_N - 1)))
  return {
    ...shape,
    x: vessel.x + ox,
    z: vessel.z + oz,
    y: HOVER + pose.lift,
    height: vessel.height * (1 - pose.squash),
    bendX: pose.bendX,
    bendZ: pose.bendZ,
    twist: vessel.twist + (runtime?.gust.twist ?? 0),
    phase,
    burning: runtime?.burning ?? false,
    // Between two samples the wall stands out a little farther, and a ray that began right there began inside of it.
    girth: girth * 1.002,
  }
}

/** Factor on the stored radius at height v. Wind leaves the foot and the lip as they are. */
export const swellAt = (s: Pick<Stance, 'spread' | 'wind'>, v: number): number => s.spread * Math.max(0.2, 1 + s.wind * Math.sin(v * Math.PI))
export const radiusOf = (s: Pick<Stance, 'vessel' | 'spread' | 'wind'>, v: number): number => radiusAt(s.vessel.profile, v) * swellAt(s, v)
export const axisOf = (s: Stance, v: number): [number, number] => [s.x + s.bendX * bendAt(v), s.z + s.bendZ * bendAt(v)]
/** Horizontal distance to the wall, negative inside. Above the lip and below the foot there is no inside. */
export function clearanceOf(s: Stance, [x, y, z]: Vec3): number {
  const v = (y - s.y) / s.height
  if (v < 0 || v > 1) return Infinity
  const [ax, az] = axisOf(s, v)
  return Math.hypot(x - ax, z - az) - radiusOf(s, v)
}
export function wallOf(s: Stance, angle: number, v: number): Vec3 {
  const r = radiusOf(s, v)
  const [x, z] = axisOf(s, v)
  return [x + Math.sin(angle * TAU) * r, s.y + v * s.height, z + Math.cos(angle * TAU) * r]
}

/** The comb's spine stands clear of the belly and just outside the wheel, whichever is wider. */
export function combReach(vessel: Pick<Vessel, 'profile' | 'beats'>): number {
  let girth = 0
  for (const r of vessel.profile) girth = Math.max(girth, r)
  return Math.max(girth + 0.2, wheelRadius(vessel.beats) + 0.13)
}
/** The comb is planted next to the wheel, so it follows neither a leaning vessel nor a lifted one. */
export function combPoint(vessel: Vessel, y: number): Vec3 {
  const reach = combReach(vessel)
  return [vessel.x + Math.sin(COMB_ANGLE * TAU) * reach, y, vessel.z + Math.cos(COMB_ANGLE * TAU) * reach]
}

const ZONE_HEIGHT: Record<Zone, number> = { mouth: 1, rim: 0.97, body: 0.55, foot: 0.05 }
export const zoneHeight = (zone: Zone): number => ZONE_HEIGHT[zone]

/** Points along an edge as it hangs in the world: trails lie on the floor, water leaps between mouths, wind passes low. */
export function linkCurve(link: Pick<Link, 'kind' | 'path' | 'zone'>, from: Stance, to: Stance, n = 28): Vec3[] {
  if (link.kind === 'fire') {
    const points: Vec3[] = []
    for (let i = 0; i + 1 < link.path.length; i += 2) points.push([link.path[i]!, 0, link.path[i + 1]!])
    return points
  }
  const distance = Math.hypot(to.x - from.x, to.z - from.z)
  let a: Vec3
  let b: Vec3
  let top: number
  if (link.kind === 'water') {
    a = [...mouthOf(from)]
    b = [...mouthOf(to)]
    top = Math.max(a[1], b[1]) + 0.2 + 0.09 * distance
  } else {
    const heading = Math.atan2(to.x - from.x, to.z - from.z) / TAU
    a = wallOf(from, heading, ZONE_HEIGHT.body)
    b = wallOf(to, heading + 0.5, ZONE_HEIGHT[link.zone])
    top = Math.max(a[1], b[1]) + 0.08 + 0.06 * distance
  }
  return arch(a, b, top, n)
}

export function mouthOf(s: Stance): Vec3 {
  const [x, z] = axisOf(s, 1)
  return [x, s.y + s.height, z]
}

/** Parabola through both ends whose middle is as high as asked. */
export function arch(a: Vec3, b: Vec3, top: number, n: number): Vec3[] {
  const control = 2 * top - (a[1] + b[1]) / 2
  const points: Vec3[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const y = (1 - t) * (1 - t) * a[1] + 2 * t * (1 - t) * control + t * t * b[1]
    points.push([lerp(a[0], b[0], t), y, lerp(a[2], b[2], t)])
  }
  return points
}
