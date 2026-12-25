import type { Camera } from '../core/contract.ts'
import { eyeOf } from '../core/geometry.ts'
import { TAU, type Vec3, cross, dot, normalize, sub } from '../core/math.ts'

export interface Spot {
  x: number
  y: number
  /** Pixels per world unit at this depth; 0 behind the camera. */
  scale: number
}

/** World to CSS pixels, by the same lens the view uses. */
export function lens(camera: Camera, width: number, height: number): (p: Vec3) => Spot {
  const eye = eyeOf(camera)
  const forward = normalize(sub(camera.target, eye))
  const right = normalize(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)
  const focal = height / 2 / Math.tan((camera.fov * TAU) / 2)
  return (p) => {
    const d = sub(p, eye)
    const depth = dot(d, forward)
    if (depth < 0.05) return { x: -1e4, y: -1e4, scale: 0 }
    const s = focal / depth
    return { x: width / 2 + dot(d, right) * s, y: height / 2 - dot(d, up) * s, scale: s }
  }
}
