import type { Vessel, World } from '../core/contract.ts'
import { UNITS_PER_BEAT, wheelRadius } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'

const MARGIN = 0.35

/** The free place nearest to the middle of the room. Always the same for the same room. */
export function freeSpot(world: World, beats: number): [number, number] {
  const mine = wheelRadius(beats)
  const free = (x: number, z: number): boolean =>
    world.vessels.every((v) => Math.hypot(v.x - x, v.z - z) > mine + wheelRadius(v.beats) + MARGIN)
  for (let i = 0; i < 900; i++) {
    const r = 0.36 * Math.sqrt(i)
    const a = i * 2.399963
    // The room is wider than deep: neighbours to the side can be seen, neighbours behind are hidden.
    const [x, z] = [r * Math.cos(a) * 1.35, r * Math.sin(a) * 0.8]
    if (free(x, z)) return [Math.round(x * 100) / 100, Math.round(z * 100) / 100]
  }
  return [0, 0]
}

const lengthOf = (path: readonly number[]): number => {
  let sum = 0
  for (let i = 2; i + 1 < path.length; i += 2) sum += Math.hypot(path[i]! - path[i - 2]!, path[i + 1]! - path[i - 1]!)
  return sum
}

/**
 * A groove that takes a given number of beats to burn along. Length is time on this floor, so a longer way
 * has to meander; a shorter one than the straight line does not exist.
 */
export function grooveOf(from: Vessel, to: Vessel, beats: number): number[] {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const distance = Math.hypot(dx, dz) || 1
  const [ux, uz] = [dx / distance, dz / distance]
  const start = wheelRadius(from.beats)
  const gap = Math.max(0.1, distance - start - wheelRadius(to.beats))
  const wanted = beats * UNITS_PER_BEAT
  const bends = clamp(Math.ceil((wanted / gap - 1) * 1.1), 1, 7)
  const draw = (swing: number): number[] => {
    const path: number[] = []
    for (let i = 0; i <= 96; i++) {
      const t = i / 96
      const along = start + gap * t
      const side = swing * Math.sin(Math.PI * bends * t) * Math.sin(Math.PI * t) ** 0.35
      path.push(from.x + ux * along - uz * side, from.z + uz * along + ux * side)
    }
    return path
  }
  let lo = 0
  let hi = 8
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2
    if (lengthOf(draw(mid)) < wanted) lo = mid
    else hi = mid
  }
  return draw(lengthOf(draw(0)) >= wanted ? 0 : hi)
}
