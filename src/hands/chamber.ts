import type { Camera, Runtime } from '../core/contract.ts'
import { TAU, clamp, lerp } from '../core/math.ts'

/** The space inside a vessel. */
export interface Chamber {
  x: number
  z: number
  /** Heights of its bottom and of its lip. */
  foot: number
  lip: number
  /** Of the wall at its narrowest, that high above the floor of the room. */
  radiusAt(y: number): number
}

/** Inside a vessel: fields of view, how far from the middle the eye is as a share of the radius, how steeply it may look, and seconds on the way in. */
export const WITHIN = { fov: 0.22, narrow: 0.09, wide: 0.25, back: 0.72, steep: 0.16, passage: 2.6 } as const

/** Above the mouth, looking straight down into it. */
export const overLip = ({ x, z, lip, radiusAt }: Chamber, yaw: number): Camera => ({ target: [x, lip - 0.2, z], yaw, pitch: 0.236, distance: 0.25 + 0.6 * radiusAt(lip), fov: 0.15 })

/** Seconds in which a gust is forgotten. Any sooner, and the next one in a long loop would jerk the eye away from the wall again. */
const MEMORY = 20

/** Remembers how far the wind has lately pressed each belly in: an eye that kept off the wall as it is now would be outside with the next beat. */
export function createPress(): { step(dt: number, runtime: Runtime): void; of(id: number): number } {
  const tightest = new Map<number, number>()
  return {
    step(dt, { vessels }) {
      const fade = Math.exp(-dt / MEMORY)
      for (const [id, { gust }] of vessels) tightest.set(id, Math.min(gust.girth, (tightest.get(id) ?? 0) * fade))
    },
    of: (id) => tightest.get(id) ?? 0,
  }
}

/** What to look past and how steeply: level with the belly, or where the wind presses that in, up through it from the bottom. */
export function seatIn({ foot, lip, radiusAt }: Chamber): { y: number; pitch: number } {
  const [low, middle] = [lerp(foot, lip, 0.24), lerp(foot, lip, 0.5)]
  const isThroat = radiusAt(middle) < 0.5 && radiusAt(low) >= radiusAt(middle)
  return isThroat ? { y: low, pitch: -0.12 } : { y: middle, pitch: -0.02 }
}

/** The near wall is right behind the eye, the star in the middle, and the far wall fills the picture. */
export function confine(c: Camera, { x, z, foot, lip, radiusAt }: Chamber): void {
  const tall = lip - foot
  c.pitch = clamp(c.pitch, -WITHIN.steep, WITHIN.steep)
  const rise = Math.sin(c.pitch * TAU)
  const middle = clamp(c.target[1], foot + 0.15 * tall, lip - 0.1 * tall)
  // Smaller than a room ever is, or the first look at the wall behind would be taken from somewhere outside.
  const reach = Math.min(c.distance, 0.5 * tall)
  let radius = Infinity
  for (let i = 0; i <= 4; i++) radius = Math.min(radius, radiusAt(middle + (rise * reach * i) / 4))
  c.distance = Math.max(0.1, WITHIN.back * radius)
  c.target = [x, clamp(middle, foot + 0.06 * tall - Math.min(0, rise) * c.distance, lip - 0.03 * tall - Math.max(0, rise) * c.distance), z]
}
