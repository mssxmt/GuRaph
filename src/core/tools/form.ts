import { PROFILE_N } from '../contract.ts'
import { clamp } from '../math.ts'

export const GIRTH_MIN = 0.08
export const GIRTH_MAX = 1.6

/** Pull the wall in or out at height v. What bulges here is taken from the neighbours, so it feels like one mass. */
export function reshape(profile: Float32Array, v: number, dr: number, width: number): void {
  const w = Math.max(0.03, width)
  for (let i = 0; i < PROFILE_N; i++) {
    const d = (i / (PROFILE_N - 1) - v) / w
    const pull = Math.exp(-0.5 * d * d)
    const give = Math.exp(-0.5 * (d / 2.4) ** 2) - pull
    profile[i] = clamp(profile[i]! + dr * (pull - 0.22 * give), GIRTH_MIN, GIRTH_MAX)
  }
}

/** A smooth curve through a few radii. Cubic rather than linear: a crease would be heard as a notch in the EQ. */
export function silhouette(radii: readonly number[]): Float32Array {
  const last = radii.length - 1
  const at = (i: number): number => radii[clamp(i, 0, last)]!
  return Float32Array.from({ length: PROFILE_N }, (_, i) => {
    const x = (i / (PROFILE_N - 1)) * last
    const k = Math.min(last - 1, Math.floor(x))
    const t = x - k
    const [a, b, c, d] = [at(k - 1), at(k), at(k + 1), at(k + 2)]
    const r = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
    return clamp(r, GIRTH_MIN, GIRTH_MAX)
  })
}

const ridge = (v: number, at: number, wide: number): number => Math.exp(-(((v - at) / wide) ** 2))
/**
 * Widths of bodies nobody has a word for; `a` from 0 to 1 is what makes one differ from the next. Rejected, because everybody
 * has a word for them: two lobes (a gourd), several plates (a pagoda), a plate near the top (a hat).
 */
const BODIES: readonly ((v: number, a: number) => number)[] = [
  (v, a) => 0.6 + 0.24 * Math.sin(Math.PI * v ** (0.7 + 0.6 * a)),
  (v, a) => 0.34 + 0.26 * Math.sin(Math.PI * v) ** 1.4 + 0.42 * ridge(v, 0.42 + 0.12 * a, 0.03),
  (v, a) => 0.2 + 0.74 * Math.abs(v / (0.44 + 0.12 * a) - 1) ** 1.2,
  (_, a) => 0.36 + 0.1 * a,
]
export const SEED = 0
/** `kind` counts through the bodies there are, however large it is. */
export function unknown(kind: number, a: number, girth = 1): Float32Array {
  const body = BODIES[Math.floor(kind) % BODIES.length]!
  return Float32Array.from({ length: PROFILE_N }, (_, i) => clamp(girth * body(i / (PROFILE_N - 1), a), GIRTH_MIN, GIRTH_MAX))
}
