import { UNITS_PER_BEAT } from '../core/geometry.ts'
import type { Dice } from './dice.ts'

export interface Stand {
  /** Of the wheel it turns on. */
  radius: number
  /** -1 at the back … 1 in front. */
  depth: number
}
/** A trail of fire: the two may not stand further apart than it burns. */
export interface Tether {
  from: number
  to: number
  beats: number
}
export type Spot = [x: number, z: number]

const GAP = 0.34
const NARROWEST = 0.12
const EDGE = 8.4

/** Finds room for everyone. Null when the trails are too short for a crowd like this. */
export function settle(dice: Dice, stands: readonly Stand[], tethers: readonly Tether[]): Spot[] | null {
  let best: Spot[] | null = null
  let least = Infinity
  for (let round = 0; round < 28; round++) {
    const spots = relax(dice, stands, tethers)
    const cost = judge(spots, stands, tethers)
    if (cost < least) [best, least] = [spots, cost]
  }
  return least < Infinity ? best : null
}

function relax(dice: Dice, stands: readonly Stand[], tethers: readonly Tether[]): Spot[] {
  const spots = stands.map(({ depth }): Spot => [dice.between(-5, 5), depth * 3 + dice.between(-1, 1)])
  const shift = (a: number, b: number, by: number): void => {
    const [p, q] = [spots[a]!, spots[b]!]
    const [dx, dz] = [q[0] - p[0] || 1e-3, q[1] - p[1]]
    const d = Math.hypot(dx, dz)
    p[0] -= (dx / d) * by * 0.5
    p[1] -= (dz / d) * by * 0.5
    q[0] += (dx / d) * by * 0.5
    q[1] += (dz / d) * by * 0.5
  }
  const apart = (a: number, b: number): number => Math.hypot(spots[a]![0] - spots[b]![0], spots[a]![1] - spots[b]![1])
  for (let i = 0; i < 260; i++) {
    const calm = 1 - i / 260
    spots.forEach((p, k) => {
      p[0] *= 1 - 0.012 * calm
      p[1] += (stands[k]!.depth * 3 - p[1]) * 0.03 * calm
    })
    for (const { from, to, beats } of tethers) {
      const most = stands[from]!.radius + stands[to]!.radius + beats * UNITS_PER_BEAT * 0.9
      const d = apart(from, to)
      if (d > most) shift(from, to, (most - d) * 0.8)
    }
    for (let a = 0; a < spots.length; a++)
      for (let b = a + 1; b < spots.length; b++) {
        const least = stands[a]!.radius + stands[b]!.radius + GAP
        const d = apart(a, b)
        if (d < least) shift(a, b, least - d)
      }
  }
  return spots.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100])
}

/** Infinity if it does not work at all; otherwise how much of it is hidden, and how far one has to step back to see it. */
function judge(spots: readonly Spot[], stands: readonly Stand[], tethers: readonly Tether[]): number {
  let cost = 0
  for (const [a, p] of spots.entries()) {
    const out = Math.hypot(...p)
    if (out > EDGE) return Infinity
    cost += 0.05 * out
    for (let b = a + 1; b < spots.length; b++) {
      const q = spots[b]!
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) < stands[a]!.radius + stands[b]!.radius + NARROWEST) return Infinity
      cost += Math.max(0, 1 - Math.abs(p[0] - q[0]) / 1.5)
    }
  }
  for (const { from, to, beats } of tethers) {
    const [p, q] = [spots[from]!, spots[to]!]
    const way = Math.hypot(p[0] - q[0], p[1] - q[1]) - stands[from]!.radius - stands[to]!.radius
    if (way > beats * UNITS_PER_BEAT * 0.98) return Infinity
  }
  return cost
}
