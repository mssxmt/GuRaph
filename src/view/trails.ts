import { frac } from '../core/math.ts'

/** A groove as it is cut: evenly spaced points with their direction. */
export interface Trail {
  /** x, z, direction x, direction z — per point. */
  points: Float32Array
  n: number
  length: number
}

const DENSE = 0.02

/** The way through all given points, without corners: a drawn path is a chain of straight pieces. */
export function trailOf(path: readonly number[], spacing = 0.07): Trail | null {
  const p: [number, number][] = []
  for (let i = 0; i + 1 < path.length; i += 2) {
    const last = p[p.length - 1]
    if (!last || Math.hypot(path[i]! - last[0], path[i + 1]! - last[1]) > 1e-3) p.push([path[i]!, path[i + 1]!])
  }
  if (p.length < 2) return null
  const line: [number, number][] = [p[0]!]
  for (let i = 0; i + 1 < p.length; i++) {
    const b = p[i]!
    const c = p[i + 1]!
    const a = p[i - 1] ?? [2 * b[0] - c[0], 2 * b[1] - c[1]]
    const d = p[i + 2] ?? [2 * c[0] - b[0], 2 * c[1] - b[1]]
    const steps = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / DENSE))
    for (let k = 1; k <= steps; k++) line.push(between(a, b, c, d, k / steps))
  }
  const way = [0]
  for (let i = 1; i < line.length; i++) way.push(way[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]))
  const length = way[way.length - 1]!
  const n = Math.max(2, Math.round(length / spacing) + 1)
  const points = new Float32Array(n * 4)
  let j = 0
  for (let i = 0; i < n; i++) {
    const s = (i / (n - 1)) * length
    while (j + 2 < line.length && way[j + 1]! < s) j++
    const [x0, z0] = line[j]!
    const [x1, z1] = line[j + 1]!
    const t = (s - way[j]!) / Math.max(1e-6, way[j + 1]! - way[j]!)
    points[i * 4] = x0 + (x1 - x0) * t
    points[i * 4 + 1] = z0 + (z1 - z0) * t
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 4
    const b = Math.min(n - 1, i + 1) * 4
    const dx = points[b]! - points[a]!
    const dz = points[b + 1]! - points[a + 1]!
    const l = Math.hypot(dx, dz) || 1
    points[i * 4 + 2] = dx / l
    points[i * 4 + 3] = dz / l
  }
  return { points, n, length }
}

/** Centripetal Catmull–Rom: the uniform kind ties loops where points lie at uneven distances. */
function between(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], t: number): [number, number] {
  const gap = (p: readonly number[], q: readonly number[]): number => Math.max(1e-4, Math.sqrt(Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!)))
  const t1 = gap(a, b)
  const t2 = t1 + gap(b, c)
  const t3 = t2 + gap(c, d)
  const u = t1 + (t2 - t1) * t
  const out: [number, number] = [0, 0]
  for (const k of [0, 1] as const) {
    const mix = (p: number, q: number, from: number, to: number): number => ((to - u) * p + (u - from) * q) / (to - from)
    const ab = mix(a[k]!, b[k]!, 0, t1)
    const bc = mix(b[k]!, c[k]!, t1, t2)
    const cd = mix(c[k]!, d[k]!, t2, t3)
    out[k] = mix(mix(ab, bc, 0, t2), mix(bc, cd, t1, t3), t1, t2)
  }
  return out
}

/** Point at a share of the way. */
export function along(trail: Trail, t: number): [number, number] {
  const x = Math.min(1, Math.max(0, t)) * (trail.n - 1)
  const i = Math.min(trail.n - 2, Math.floor(x))
  const f = x - i
  const { points } = trail
  return [
    points[i * 4]! + (points[i * 4 + 4]! - points[i * 4]!) * f,
    points[i * 4 + 1]! + (points[i * 4 + 5]! - points[i * 4 + 1]!) * f,
  ]
}

/** One fire that has gone down a groove. */
export interface Head {
  /** Share of the way it has come. */
  at: number
  /** Seconds since it arrived or went out; 0 while it burns. */
  gone: number
}

/** Seconds until nothing glows any more. */
export const COLD = 5
/** How far an ember can move between two frames, as a share of the way, and still be the same one. */
const STEP = 0.34

/** The sound only knows where the embers are now. What they leave behind has to be remembered here. */
export function followHeads(heads: Head[], embers: readonly number[], dt: number): void {
  const waiting = [...embers].sort((a, b) => b - a)
  for (const h of [...heads].sort((a, b) => b.at - a.at)) {
    if (h.gone > 0) {
      h.gone += dt
      continue
    }
    const i = waiting.findIndex((t) => t >= h.at - 1e-3 && t - h.at < STEP)
    if (i >= 0) h.at = waiting.splice(i, 1)[0]!
    else {
      if (h.at > 0.9) h.at = 1
      h.gone = Math.max(dt, 1e-3)
    }
  }
  for (const t of waiting) heads.push({ at: t, gone: 0 })
  for (let i = heads.length - 1; i >= 0; i--) if (heads[i]!.gone > COLD) heads.splice(i, 1)
  // The shaders keep two apart: the oldest traces go first.
  heads.sort((a, b) => a.gone - b.gone || a.at - b.at)
  heads.length = Math.min(heads.length, 2)
}

export const hash = (n: number): number => frac(Math.sin(n * 127.1) * 43758.5453)
