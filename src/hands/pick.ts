import { COMB_ANGLE, type Link, type Vessel, type Zone } from '../core/contract.ts'
import { COLLAR, HOVER, OUTLET, type Ray, columnAt, wheelRadius } from '../core/geometry.ts'
import { TAU, type Vec3, clamp } from '../core/math.ts'
import type { Lens, Spot } from './lens.ts'
import { type Stance, axisOf, combPoint, combReach, linkCurve, radiusOf, wallOf } from './stance.ts'

export type Hit =
  | { kind: 'vessel'; id: number; zone: Zone; edge: -1 | 0 | 1; u: number; v: number; angle: number; point: Vec3 }
  | { kind: 'comb'; id: number; v: number }
  | { kind: 'wheel'; id: number; angle: number; radius: number }
  | { kind: 'link'; id: number; t: number }
  | { kind: 'ground'; x: number; z: number }
  | { kind: 'sky' }

export interface Scene {
  readonly stances: readonly Stance[]
  readonly links: readonly Link[]
}

/** How far a finger may miss each thing and still mean it, in CSS pixels. */
const RIM_PX = 14
const EDGE_PX = 14
const OUTSIDE_PX = 10
const COMB_PX = 11
const WHEEL_PX = 10
const LINK_PX = 11
/** Up to here a miss does not count as one. */
const TOUCHING_PX = 4
/** Half the drawn thickness of hairlines. */
const HAIR_PX = 3
const HORIZON = 60

interface Claim {
  hit: Hit
  depth: number
  /** CSS pixels between the finger and the thing it is taken to mean. */
  miss: number
}

export function pick(lens: Lens, scene: Scene, x: number, y: number): Hit {
  const ray = lens.ray(x, y)
  const claims: Claim[] = []
  for (const s of scene.stances) {
    claimBody(lens, s, ray, x, y, claims)
    claimComb(lens, s, ray, x, y, claims)
    claimWheel(lens, s, x, y, claims)
  }
  for (const link of scene.links) claimLink(lens, link, scene.stances, x, y, claims)

  let best: Claim | null = null
  for (const c of claims) if (!best || beats(c, best)) best = c
  if (best) return best.hit
  const floor = lens.floor(x, y)
  if (floor && Math.hypot(floor[0] - lens.eye[0], floor[1] - lens.eye[2]) < HORIZON) return { kind: 'ground', x: floor[0], z: floor[1] }
  return { kind: 'sky' }
}

/** What lies visibly under the finger wins over what is merely near it; among equals, the closer one. */
function beats(a: Claim, b: Claim): boolean {
  const onA = a.miss <= TOUCHING_PX
  const onB = b.miss <= TOUCHING_PX
  if (onA !== onB) return onA
  return onA ? a.depth < b.depth : a.miss < b.miss
}

// ---------------------------------------------------------------------------------------------------------------------
// The wall: a ray against a body of revolution
// ---------------------------------------------------------------------------------------------------------------------

const along = (ray: Ray, t: number): Vec3 => [
  ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t,
]
const heightOn = (s: Stance, y: number): number => clamp((y - s.y) / s.height, 0, 1)

/** Horizontal distance to the wall, negative inside. Above the rim and below the foot the wall is taken to go on straight. */
function clearance(s: Stance, p: Vec3): number {
  const v = heightOn(s, p[1])
  const [x, z] = axisOf(s, v)
  return Math.hypot(p[0] - x, p[2] - z) - radiusOf(s, v)
}

function angleOn(s: Stance, p: Vec3): number {
  const [x, z] = axisOf(s, heightOn(s, p[1]))
  const a = Math.atan2(p[0] - x, p[2] - z) / TAU
  return a - Math.floor(a)
}

/** Stretch of the ray that can meet the vessel at all. */
function windowOn(s: Stance, { origin: o, dir: d }: Ray, endless: boolean, margin: number): [number, number] | null {
  const reach = s.girth + Math.hypot(s.bendX, s.bendZ) + margin
  let a = 0
  let b = Infinity
  if (!endless) {
    if (Math.abs(d[1]) < 1e-9) {
      if (o[1] < s.y || o[1] > s.y + s.height) return null
    } else {
      const p = (s.y - o[1]) / d[1]
      const q = (s.y + s.height - o[1]) / d[1]
      a = Math.max(a, Math.min(p, q))
      b = Math.min(b, Math.max(p, q))
    }
  }
  const x = o[0] - s.x
  const z = o[2] - s.z
  const A = d[0] * d[0] + d[2] * d[2]
  const C = x * x + z * z - reach * reach
  if (A < 1e-9) {
    if (C > 0) return null
  } else {
    const B = x * d[0] + z * d[2]
    const D = B * B - A * C
    if (D <= 0) return null
    const q = Math.sqrt(D)
    a = Math.max(a, (-B - q) / A)
    b = Math.min(b, (-B + q) / A)
  }
  return b > a && Number.isFinite(b) ? [a, b] : null
}

interface Crossing {
  kind: 'outer' | 'inner' | 'miss'
  t: number
  /** World units between ray and wall at the closest pass. */
  gap: number
  throughMouth: boolean
}

const STEPS = 72

/**
 * Walks along the ray. Solving for the crossing in closed form was rejected: the silhouette is a free curve
 * of 64 radii, and the closest pass is needed as well when the finger is just beside the wall.
 */
function walk(s: Stance, ray: Ray, endless: boolean, margin: number): Crossing | null {
  const window = windowOn(s, ray, endless, margin)
  if (!window) return null
  const [a, b] = window
  const f = (t: number): number => clearance(s, along(ray, t))
  const step = (b - a) / STEPS
  const first = f(a)
  const startsInside = first < 0
  const throughMouth = startsInside && a > 0 && ray.dir[1] < 0 && !endless
  let before = first
  let nearest = a
  let least = first
  for (let i = 1; i <= STEPS; i++) {
    const t = a + step * i
    const now = f(t)
    if (before < 0 !== now < 0) return { kind: startsInside ? 'inner' : 'outer', t: bisect(f, t - step, t), gap: 0, throughMouth }
    if (now < least) {
      least = now
      nearest = t
    }
    before = now
  }
  if (startsInside) {
    // Looking up and out of the mouth meets nothing; looking down ends on the bottom.
    return ray.dir[1] < 0 ? { kind: 'inner', t: b, gap: 0, throughMouth } : null
  }
  const t = lowest(f, Math.max(a, nearest - step), Math.min(b, nearest + step))
  // A grazing ray can enter and leave between two steps.
  if (f(t) < 0) return { kind: 'outer', t: bisect(f, Math.max(a, nearest - step), t), gap: 0, throughMouth }
  return { kind: 'miss', t, gap: f(t), throughMouth }
}

function bisect(f: (t: number) => number, lo: number, hi: number): number {
  const sign = f(lo) < 0
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2
    if (f(mid) < 0 === sign) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

export function lowest(f: (t: number) => number, lo: number, hi: number): number {
  for (let i = 0; i < 24; i++) {
    const p = lo + (hi - lo) / 3
    const q = hi - (hi - lo) / 3
    if (f(p) < f(q)) hi = q
    else lo = p
  }
  return (lo + hi) / 2
}

export interface WallPoint {
  angle: number
  v: number
  /** Column under the finger, in turns. */
  u: number
  /** CSS pixels the finger is outside the silhouette; 0 while it is on the wall. */
  over: number
  side: -1 | 1
  depth: number
}

/**
 * Where on the wall a finger is once it has hold of the vessel. Unlike pick() this never lets go: beside the silhouette
 * it stays on the grazing line, above the rim and below the foot it slides along the end of the wall.
 */
export function trackWall(lens: Lens, s: Stance, x: number, y: number): WallPoint {
  const ray = lens.ray(x, y)
  const crossing = walk(s, ray, true, 0)
  let t: number
  let over = 0
  if (crossing && crossing.kind !== 'miss') t = crossing.t
  else {
    const { origin: o, dir: d } = ray
    const A = d[0] * d[0] + d[2] * d[2]
    const abeam = A < 1e-9 ? 0 : Math.max(0, -((o[0] - s.x) * d[0] + (o[2] - s.z) * d[2]) / A)
    const f = (q: number): number => clearance(s, along(ray, q))
    const half = s.girth * 1.2
    t = abeam
    for (let i = 0; i <= 24; i++) {
      const q = Math.max(0, abeam - half + (2 * half * i) / 24)
      if (f(q) < f(t)) t = q
    }
    t = lowest(f, Math.max(0, t - half / 12), t + half / 12)
    over = f(t)
  }
  const p = along(ray, t)
  const v = heightOn(s, p[1])
  const angle = angleOn(s, p)
  const depth = lens.spot(p).depth
  const [ax, az] = axisOf(s, v)
  return {
    angle, v, u: columnAt(angle, v, s.twist, s.phase), depth,
    over: Math.max(0, over) * lens.scale(depth),
    side: x >= lens.spot([ax, p[1], az]).x ? 1 : -1,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Rings on the screen: the rim and the edge of the wheel
// ---------------------------------------------------------------------------------------------------------------------

const RING_N = 48

interface Ring {
  spots: Spot[]
  /** Centre and half axes of its picture. */
  cx: number
  cy: number
  a: number
  b: number
}

function ringOf(lens: Lens, x: number, z: number, y: number, r: number): Ring | null {
  const spots: Spot[] = []
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (let i = 0; i < RING_N; i++) {
    const a = (i / RING_N) * TAU
    const spot = lens.spot([x + Math.sin(a) * r, y, z + Math.cos(a) * r])
    // From inside or right next to the ring its picture is no longer an ellipse.
    if (spot.depth < 0.05) return null
    spots.push(spot)
    left = Math.min(left, spot.x)
    right = Math.max(right, spot.x)
    top = Math.min(top, spot.y)
    bottom = Math.max(bottom, spot.y)
  }
  return { spots, cx: (left + right) / 2, cy: (top + bottom) / 2, a: (right - left) / 2, b: (bottom - top) / 2 }
}

interface Near {
  distance: number
  depth: number
  angle: number
}

function nearRing(ring: Ring, x: number, y: number, visible: (angle: number) => boolean = () => true): Near {
  const near: Near = { distance: Infinity, depth: Infinity, angle: 0 }
  for (let i = 0; i < RING_N; i++) {
    if (!visible((i + 0.5) / RING_N)) continue
    const p = ring.spots[i]!
    const q = ring.spots[(i + 1) % RING_N]!
    const [distance, t] = toSegment(x, y, p, q)
    if (distance >= near.distance) continue
    near.distance = distance
    near.depth = p.depth + (q.depth - p.depth) * t
    near.angle = ((i + t) / RING_N) % 1
  }
  return near
}

function toSegment(x: number, y: number, p: Spot, q: Spot): [distance: number, t: number] {
  const dx = q.x - p.x
  const dy = q.y - p.y
  const l = dx * dx + dy * dy
  const t = l > 0 ? clamp(((x - p.x) * dx + (y - p.y) * dy) / l, 0, 1) : 0
  return [Math.hypot(x - p.x - dx * t, y - p.y - dy * t), t]
}

// ---------------------------------------------------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------------------------------------------------

function claimBody(lens: Lens, s: Stance, ray: Ray, x: number, y: number, claims: Claim[]): void {
  const waist = lens.spot([s.x, s.y + s.height / 2, s.z]).depth
  if (waist < -s.girth) return
  const px = lens.scale(waist)
  const crossing = walk(s, ray, false, OUTSIDE_PX / px)
  const hits = crossing !== null && crossing.kind !== 'miss'
  const rim = rimZone(lens, s, x, y)

  const claim = (zone: Zone, edge: -1 | 0 | 1, angle: number, v: number, point: Vec3, depth: number, miss: number): void => {
    const u = columnAt(angle, v, s.twist, s.phase)
    claims.push({ hit: { kind: 'vessel', id: s.vessel.id, zone, edge, u, v, angle, point }, depth, miss })
  }

  if (rim) {
    if (rim.zone === 'mouth' && crossing?.kind === 'inner') {
      const p = along(ray, crossing.t)
      claim('mouth', 0, angleOn(s, p), heightOn(s, p[1]), p, rim.depth, 0)
    } else {
      claim(rim.zone, 0, rim.angle, 1, wallOf(s, rim.angle, 1), rim.depth, hits ? 0 : rim.distance)
    }
    return
  }
  if (!crossing) return
  const p = along(ray, crossing.t)
  const v = heightOn(s, p[1])
  const angle = angleOn(s, p)
  const depth = lens.spot(p).depth
  if (crossing.throughMouth) return claim('mouth', 0, angle, v, p, depth, 0)
  if (crossing.kind === 'inner') return claim('body', 0, angle, v, p, depth, 0)

  const miss = crossing.gap * lens.scale(depth)
  if (miss > OUTSIDE_PX) return
  // What looks like a handle is one, no less and no more: whatever these two take of the wall is taken from the bass and the treble.
  if (v < clamp(12 / (s.height * px), OUTLET, 0.18)) return claim('foot', 0, angle, v, p, depth, miss)
  if (v > COLLAR) return claim('rim', 0, angle, v, p, depth, miss)
  claim('body', edgeAt(lens, s, v, x), angle, v, p, depth, miss)
}

/** Which side of the silhouette the finger is on, if it is on it. */
function edgeAt(lens: Lens, s: Stance, v: number, x: number): -1 | 0 | 1 {
  const [ax, az] = axisOf(s, v)
  const r = radiusOf(s, v)
  const dx = lens.eye[0] - ax
  const dz = lens.eye[2] - az
  const distance = Math.hypot(dx, dz)
  if (distance <= r * 1.02) return 0
  const facing = Math.atan2(dx, dz) / TAU
  // Sight lines graze a round wall in front of its widest point, not at it.
  const graze = Math.acos(r / distance) / TAU
  const y = s.y + v * s.height
  const left = lens.spot([ax + Math.sin((facing - graze) * TAU) * r, y, az + Math.cos((facing - graze) * TAU) * r])
  const right = lens.spot([ax + Math.sin((facing + graze) * TAU) * r, y, az + Math.cos((facing + graze) * TAU) * r])
  const band = clamp(0.08 * (right.x - left.x), 6, EDGE_PX)
  return right.x - x < band ? 1 : x - left.x < band ? -1 : 0
}

function rimZone(
  lens: Lens, s: Stance, x: number, y: number,
): { zone: 'mouth' | 'rim'; angle: number; depth: number; distance: number } | null {
  const [ax, az] = axisOf(s, 1)
  const height = s.y + s.height
  const ring = ringOf(lens, ax, az, height, radiusOf(s, 1))
  if (!ring) return null
  const fromAbove = lens.eye[1] >= height
  const facing = Math.atan2(lens.eye[0] - ax, lens.eye[2] - az)
  // Seen from below, the near lip hides the far one.
  const near = nearRing(ring, x, y, fromAbove ? undefined : (angle) => Math.cos(angle * TAU - facing) > 0)
  if (inMouth(ring, x, y, fromAbove)) return { zone: 'mouth', ...near }
  if (near.distance <= RIM_PX || inside(ring, x, y)) return { zone: 'rim', ...near }
  return null
}

/**
 * The opening, minus a band that belongs to the lip. A mouth seen edge-on or from afar is only a sliver, so its target
 * never gets thinner than a fingertip: it grows into the empty air above, where the light rises, and not into the lip.
 */
function inMouth({ cx, cy, a, b }: Ring, x: number, y: number, fromAbove: boolean): boolean {
  const width = Math.max(a * 0.55, a - RIM_PX)
  const across = (x - cx) / width
  if (Math.abs(across) >= 1) return false
  if (!fromAbove) {
    const lip = cy - b * Math.sqrt(1 - ((x - cx) / a) ** 2)
    return y < lip - 7 && y > lip - 27
  }
  const open = b - Math.min(RIM_PX, 0.42 * b)
  const tall = Math.max(open, 8)
  return across ** 2 + ((y - (cy - (tall - open))) / tall) ** 2 < 1
}

function inside(ring: Ring, x: number, y: number): boolean {
  let odd = false
  for (let i = 0; i < RING_N; i++) {
    const p = ring.spots[i]!
    const q = ring.spots[(i + 1) % RING_N]!
    if (p.y > y !== q.y > y && x < p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y)) odd = !odd
  }
  return odd
}

function claimComb(lens: Lens, s: Stance, ray: Ray, x: number, y: number, claims: Claim[]): void {
  const { vessel } = s
  const top = HOVER + vessel.height
  const foot = lens.spot(combPoint(vessel, 0))
  const head = lens.spot(combPoint(vessel, top + 0.06))
  if (foot.depth < 0.05 || head.depth < 0.05) return
  const height = (t: number): number => clamp((t * (top + 0.06) - HOVER) / vessel.height, 0, 1)
  const [distance, t] = toSegment(x, y, foot, head)
  if (distance <= COMB_PX) {
    const depth = foot.depth + (head.depth - foot.depth) * t
    claims.push({ hit: { kind: 'comb', id: vessel.id, v: height(t) }, depth, miss: Math.max(0, distance - HAIR_PX) })
    return
  }
  // The teeth fill the upright strip between spine and wall.
  const sin = Math.sin(COMB_ANGLE * TAU)
  const cos = Math.cos(COMB_ANGLE * TAU)
  const facing = ray.dir[0] * cos - ray.dir[2] * sin
  if (Math.abs(facing) < 0.05) return
  const q = ((vessel.x - ray.origin[0]) * cos - (vessel.z - ray.origin[2]) * sin) / facing
  if (q <= 0) return
  const p = along(ray, q)
  const v = (p[1] - HOVER) / vessel.height
  if (v < 0 || v > 1) return
  const out = (p[0] - vessel.x) * sin + (p[2] - vessel.z) * cos
  const depth = lens.spot(p).depth
  // The outline is a handle as far as this, and seen from above it lies a little outside of the wall at the comb.
  if (out < radiusOf(s, v) + 12 / lens.scale(depth) || out > combReach(vessel)) return
  claims.push({ hit: { kind: 'comb', id: vessel.id, v }, depth, miss: 0 })
}

function claimWheel(lens: Lens, s: Stance, x: number, y: number, claims: Claim[]): void {
  const { vessel } = s
  const r = wheelRadius(vessel.beats)
  const floor = lens.floor(x, y)
  const ring = ringOf(lens, vessel.x, vessel.z, 0, r)
  const near = ring && nearRing(ring, x, y)
  if (near && near.distance <= WHEEL_PX) {
    const radius = floor ? Math.hypot(floor[0] - vessel.x, floor[1] - vessel.z) : r
    claims.push({
      hit: { kind: 'wheel', id: vessel.id, angle: near.angle, radius }, depth: near.depth, miss: Math.max(0, near.distance - HAIR_PX),
    })
    return
  }
  if (!floor || Math.hypot(floor[0] - vessel.x, floor[1] - vessel.z) > r) return
  const point: Vec3 = [floor[0], 0, floor[1]]
  const a = Math.atan2(floor[0] - vessel.x, floor[1] - vessel.z) / TAU
  const angle = a - Math.floor(a)
  claims.push({
    hit: { kind: 'vessel', id: vessel.id, zone: 'foot', edge: 0, u: columnAt(angle, 0, s.twist, s.phase), v: 0, angle, point },
    depth: lens.spot(point).depth, miss: 0,
  })
}

/**
 * On the picture, the way out over the rim of a wheel and the way along it, as unit vectors. Pixels and not metres decide
 * what a finger meant: seen from low down, its slightest tremble towards the player is a long way over the floor.
 */
export function rimAxes(lens: Lens, { x, z, beats }: Pick<Vessel, 'x' | 'z' | 'beats'>, angle: number): Record<'out' | 'along', [number, number]> {
  const [sin, cos] = [Math.sin(angle * TAU), Math.cos(angle * TAU)]
  const r = wheelRadius(beats)
  const from = lens.spot([x + sin * r, 0, z + cos * r])
  const toward = (dx: number, dz: number): [number, number] => {
    const to = lens.spot([x + sin * r + dx * 0.05, 0, z + cos * r + dz * 0.05])
    const d = Math.hypot(to.x - from.x, to.y - from.y) || 1
    return [(to.x - from.x) / d, (to.y - from.y) / d]
  }
  return { out: toward(sin, cos), along: toward(cos, -sin) }
}

function claimLink(lens: Lens, link: Link, stances: readonly Stance[], x: number, y: number, claims: Claim[]): void {
  const from = stances.find((s) => s.vessel.id === link.from)
  const to = stances.find((s) => s.vessel.id === link.to)
  if (!from || !to) return
  const points = linkCurve(link, from, to)
  // Both ends of an arc sit on mouths and walls, which have more important things to be touched for.
  const margin = link.kind === 'fire' ? 0 : 0.14
  const lengths = [0]
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!
    const q = points[i]!
    lengths.push(lengths[i - 1]! + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]))
  }
  const total = lengths[lengths.length - 1]! || 1
  let best: Claim | null = null
  let previous = points.length ? lens.spot(points[0]!) : null
  for (let i = 1; i < points.length; i++) {
    const spot = lens.spot(points[i]!)
    const p = previous!
    previous = spot
    if (p.depth < 0.05 || spot.depth < 0.05) continue
    const [distance, t] = toSegment(x, y, p, spot)
    const share = (lengths[i - 1]! + (lengths[i]! - lengths[i - 1]!) * t) / total
    if (distance > LINK_PX || share < margin || share > 1 - margin) continue
    const miss = Math.max(0, distance - HAIR_PX)
    if (!best || miss < best.miss) best = { hit: { kind: 'link', id: link.id, t: share }, depth: p.depth + (spot.depth - p.depth) * t, miss }
  }
  if (best) claims.push(best)
}
