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
