import { clamp } from '../core/math.ts'
import { radiusAt } from '../core/geometry.ts'

/** Height of the light core inside a vessel, as a share of its height. */
export const CORE_V = 0.55
export const LUT_N = 512
const STEPS = 1024

/**
 * Where a ray that leaves the core at a given elevation meets the wall. The core sits on the axis of a solid of
 * revolution, so the answer depends on the elevation alone: one texture row per vessel replaces the
 * fixed-point iteration per pixel, which diverges where the wall slopes faster than the ray.
 *
 * Texel i covers sin(elevation) = (i + 0.5) / LUT_N · 2 − 1 and holds
 *   v (>1 through the mouth, <0 into the base) · distance core→wall · wall radius · 0
 */
export function elevationTable(profile: Float32Array, height: number, out = new Float32Array(LUT_N * 4)): Float32Array {
  const rho = new Float32Array(LUT_N).fill(Infinity)
  const at = (v: number): [number, number] => {
    const r = Math.max(1e-3, radiusAt(profile, v))
    const dy = (v - CORE_V) * height
    return [((dy / Math.hypot(dy, r) + 1) / 2) * LUT_N - 0.5, r]
  }
  let [x0, r0] = at(0)
  let v0 = 0
  const foot = x0
  let rim = x0
  for (let j = 1; j <= STEPS; j++) {
    const v1 = j / STEPS
    const [x1, r1] = at(v1)
    const lo = Math.max(0, Math.ceil(Math.min(x0, x1)))
    const hi = Math.min(LUT_N - 1, Math.floor(Math.max(x0, x1)))
    for (let i = lo; i <= hi; i++) {
      const t = x1 === x0 ? 0 : clamp((i - x0) / (x1 - x0), 0, 1)
      const r = r0 + (r1 - r0) * t
      if (r < rho[i]!) {
        rho[i] = r
        out[i * 4] = v0 + (v1 - v0) * t
        out[i * 4 + 1] = Math.hypot((out[i * 4]! - CORE_V) * height, r)
        out[i * 4 + 2] = r
      }
    }
    rim = Math.max(rim, x1)
    x0 = x1
    r0 = r1
    v0 = v1
  }
  const slope = 3 / LUT_N
  for (let i = 0; i < LUT_N; i++) {
    if (rho[i] !== Infinity) continue
    const below = i <= foot + 1 && i < rim
    const v = below ? Math.min(0, (i - foot) * slope) : Math.max(1, 1 + (i - rim) * slope)
    out[i * 4] = v
    out[i * 4 + 1] = height
    out[i * 4 + 2] = radiusAt(profile, clamp(v, 0, 1))
  }
  return out
}

export function sampleElevation(table: Float32Array, sinElevation: number): { v: number; distance: number } {
  const x = clamp(((sinElevation + 1) / 2) * LUT_N - 0.5, 0, LUT_N - 1)
  const i = Math.min(LUT_N - 2, Math.floor(x))
  const t = x - i
  const mix = (k: number): number => table[i * 4 + k]! * (1 - t) + table[(i + 1) * 4 + k]! * t
  return { v: mix(0), distance: mix(1) }
}
