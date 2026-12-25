import type { Camera, World } from '../core/contract.ts'
import { eyeOf } from '../core/geometry.ts'
import { TAU, type Vec3, clamp, cross, dot, lerp, normalize, scale, smoothstep, sub } from '../core/math.ts'
import { combReach } from './stance.ts'

export interface Shoot {
  /** What the player sees right now. */
  start: Readonly<Camera>
  world: Pick<World, 'vessels'>
  /** Width over height of the screen and of the film. */
  screen: number
  film: number
  seconds: number
}

/** Turns per second: once around the room in three minutes. */
const ORBIT = 0.0055
/** Seconds until the camera has taken up its speed. */
const DEPARTURE = 3
/** Seconds from the player's view to one that holds the whole room. */
const OPENING = 14
/** Share of the half picture the room may take up. */
const FRAME = 0.88
/** How far the camera leans in on its way round, and how long one such breath takes. */
const LEAN_IN = 0.07
const BREATH = 88
const EYE_LEVEL = [0.03, 0.105] as const
/**
 * For a film that is taller than wide: how much higher the camera goes, because seen from above the room is deep instead
 * of flat, and how far it looks over the room's head, as a share of the distance. What is up there is worth more than floor.
 */
const TALL = { pitch: 0.045, up: 0.07 } as const
const MOST_LIFT = 0.19

interface Body {
  x: number
  z: number
  /** With the wheel and the comb. */
  radius: number
  girth: number
  height: number
}

/**
 * The view for every moment of a film: what the player sees when it begins, the whole room a little later, and from then
 * on slowly around it. A closed formula and not the rig that follows the hands: a film has to come out the same each time.
 */
export function createGaze({ start, world, screen, film, seconds }: Shoot): (t: number) => Camera {
  const bodies: Body[] = world.vessels.map((v) => ({ x: v.x, z: v.z, radius: combReach(v), girth: Math.max(...v.profile), height: v.height }))
  const first = widen(pivoted(start, bodies), bodies, screen, film)
  if (bodies.length === 0) return (t) => ({ ...first, target: [...first.target], yaw: first.yaw + travelled(t) })

  const xs = bodies.flatMap((b) => [b.x - b.radius, b.x + b.radius])
  const zs = bodies.flatMap((b) => [b.z - b.radius, b.z + b.radius])
  const tall = smoothstep(1, 0.6, film)
  const whole: Camera = {
    target: [(Math.min(...xs) + Math.max(...xs)) / 2, 0.46 * Math.max(...bodies.map((b) => b.height)), (Math.min(...zs) + Math.max(...zs)) / 2],
    yaw: first.yaw, pitch: clamp(first.pitch + TALL.pitch * tall, ...EYE_LEVEL), distance: 1, fov: widened(first.fov, film, 0.5),
  }
  let needed = 0
  for (let k = 0; k <= 12; k++) needed = Math.max(needed, distanceFor({ ...whole, yaw: first.yaw + travelled((k / 12) * seconds) }, bodies, film))
  whole.distance = clamp(first.distance, needed / (1 - LEAN_IN), 1.7 * needed)
  whole.target[1] += TALL.up * tall * whole.distance
  const opening = Math.min(OPENING, Math.max(2, seconds * 0.45))

  const at = (t: number, lift: number): Camera => {
    const s = clamp(t / opening, 0, 1)
    const k = s * s * s * (s * (s * 6 - 15) + 10)
    return {
      target: [0, 1, 2].map((i) => lerp(first.target[i]!, whole.target[i]!, k)) as Vec3,
      yaw: first.yaw + travelled(t),
      pitch: lerp(first.pitch, whole.pitch, k) + lift * smoothstep(0, 0.16, k) * (1 - smoothstep(0.4, 1, k)),
      distance: first.distance * (whole.distance / first.distance) ** k * (1 - LEAN_IN * Math.sin((Math.PI * t) / BREATH) ** 2 * k),
      fov: lerp(first.fov, whole.fov, k),
    }
  }
  // Drawing back from a close look may lead through whoever stands behind: then over their heads.
  const clearance = ([x, y, z]: Vec3, b: Body): number => Math.max(Math.hypot(x - b.x, z - b.z) - b.girth, y - b.height)
  const room = bodies.map((b) => Math.min(0.25, 0.9 * clearance(eyeOf(first), b)))
  const isFree = (lift: number): boolean => {
    for (let k = 0; k <= 90; k++) {
      const eye = eyeOf(at((k / 90) * opening, lift))
      if (bodies.some((b, i) => clearance(eye, b) < room[i]!)) return false
    }
    return true
  }
  let lift = 0
  while (lift < MOST_LIFT && !isFree(lift)) lift += 0.01
  return (t) => at(t, lift)
}

/** The whole room in a tall picture: from as far back as it takes, vessels are grains, and past the far end of the drawing they are gone. So the lens gets wider instead. */
export const widened = (fov: number, aspect: number, share: number): number => fov * clamp(1.6 / aspect, 1, 3) ** share

const travelled = (t: number): number => ORBIT * (t - DEPARTURE * (1 - Math.exp(-t / DEPARTURE)))

/** The same picture, turning around what is in the middle of it instead of a point in front of or behind it. */
function pivoted(start: Readonly<Camera>, bodies: readonly Body[]): Camera {
  const eye = eyeOf(start as Camera)
  const forward = normalize(sub(start.target, eye))
  let best = start.distance
  let least = Infinity
  for (const b of bodies) {
    const to = sub([b.x, b.height / 2, b.z], eye)
    const depth = dot(to, forward)
    if (depth <= 0.2) continue
    const aside = Math.hypot(...sub(to, scale(forward, depth))) - b.radius
    if (aside / depth < least) {
      least = aside / depth
      best = depth
    }
  }
  return { ...start, target: [0, 1, 2].map((i) => eye[i]! + forward[i]! * best) as Vec3, distance: best }
}

/** A narrower picture has to be taken from further away. Only as far as it takes to keep everybody who was visible. */
function widen(camera: Camera, bodies: readonly Body[], screen: number, film: number): Camera {
  if (film >= screen) return camera
  const seen = bodies.filter((b) => {
    const at = lands(camera, screen, [b.x, b.height / 2, b.z])
    return at !== null && Math.abs(at[0]) < 1 && Math.abs(at[1]) < 1.3
  })
  if (seen.length === 0) return camera
  return { ...camera, distance: clamp(distanceFor(camera, seen, film), camera.distance, (camera.distance * screen) / film) }
}

/** Where a point comes to lie in the picture, -1 … 1 from edge to edge. Null behind the camera. */
export function lands(c: Camera, aspect: number, p: Vec3): [number, number] | null {
  const eye = eyeOf(c)
  const forward = normalize(sub(c.target, eye))
  const right = normalize(cross(forward, [0, 1, 0]))
  const d = sub(p, eye)
  const depth = dot(d, forward)
  if (depth < 0.05) return null
  const h = depth * Math.tan((c.fov * TAU) / 2)
  return [dot(d, right) / (h * aspect), dot(d, cross(right, forward)) / h]
}

/** The least distance from which all of these points are within that share of the picture. */
export function fit(from: (distance: number) => Camera, points: readonly Vec3[], aspect: number, share: number): number {
  const fits = (distance: number): boolean => {
    const c = from(distance)
    return points.every((p) => {
      const at = lands(c, aspect, p)
      return at !== null && Math.abs(at[0]) <= share && Math.abs(at[1]) <= share
    })
  }
  let lo = 0.1
  let hi = 120
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) hi = mid
    else lo = mid
  }
  return hi
}

export const circle = (x: number, y: number, z: number, radius: number, n = 12): Vec3[] =>
  Array.from({ length: n }, (_, k) => [x + Math.sin((k / n) * TAU) * radius, y, z + Math.cos((k / n) * TAU) * radius])

/** The least distance from the same direction at which all of these are in the picture. */
function distanceFor(camera: Camera, bodies: readonly Body[], aspect: number): number {
  const points = bodies.flatMap((b) => [-0.12, b.height + 0.1].flatMap((y) => circle(b.x, y, b.z, b.radius)))
  return fit((distance) => ({ ...camera, distance }), points, aspect, FRAME)
}
