import type { Camera } from '../core/contract.ts'
import { type Ray, cameraRay, eyeOf } from '../core/geometry.ts'
import { TAU, type Vec3, cross, dot, normalize, sub } from '../core/math.ts'

export interface Spot {
  x: number
  y: number
  /** World units in front of the eye along the view axis; negative behind it. */
  depth: number
}

/** The picture as fingers know it: CSS pixels on one side, world units on the other. */
export interface Lens {
  readonly camera: Camera
  readonly width: number
  readonly height: number
  readonly eye: Vec3
  readonly forward: Vec3
  readonly right: Vec3
  ray(x: number, y: number): Ray
  spot(p: Vec3): Spot
  /** CSS pixels covered by one world unit at that depth. */
  scale(depth: number): number
  /** Where the floor is under this pixel. Null at or above the horizon. */
  floor(x: number, y: number): [number, number] | null
  /** World height gained by dragging this many pixels up, for something standing at that depth. */
  rise(pixels: number, depth: number): number
}

export function createLens(camera: Camera, width: number, height: number): Lens {
  const eye = eyeOf(camera)
  const forward = normalize(sub(camera.target, eye))
  const right = normalize(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)
  const spread = Math.tan((camera.fov * TAU) / 2)
  const aspect = width / height
  const scale = (depth: number): number => height / (2 * spread * Math.max(1e-3, depth))
  const ray = (x: number, y: number): Ray => cameraRay(camera, aspect, (x / width) * 2 - 1, 1 - (y / height) * 2)
  // Seen from straight above, height is invisible and a drag would mean infinitely much of it.
  const upright = Math.max(0.35, Math.cos(camera.pitch * TAU))
  return {
    camera, width, height, eye, forward, right, ray, scale,
    spot(p) {
      const d = sub(p, eye)
      const depth = dot(d, forward)
      const s = scale(Math.abs(depth))
      return { x: width / 2 + dot(d, right) * s, y: height / 2 - dot(d, up) * s, depth }
    },
    floor(x, y) {
      const { origin, dir } = ray(x, y)
      if (dir[1] > -1e-4) return null
      const t = -origin[1] / dir[1]
      return [origin[0] + dir[0] * t, origin[2] + dir[2] * t]
    },
    rise: (pixels, depth) => pixels / (scale(depth) * upright),
  }
}
