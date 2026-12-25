import type { Vessel, World } from './contract.ts'
import { frac } from './math.ts'
import { nearestTooth, teethOf } from './pitch.ts'

/** Nearest grid line of the loop. u = 0 is the downbeat, so the grid needs no knowledge of the comb. */
export function snapU(u: number, beats: number, perBeat: number): number {
  const lines = Math.max(1, Math.round(beats * perBeat))
  return frac(Math.round(u * lines) / lines)
}

/** Height of the comb tooth that would pick up a mark at v. */
export function snapV(vessel: Pick<Vessel, 'height' | 'shift'>, world: Pick<World, 'scale' | 'root'>, v: number): number {
  const teeth = teethOf(vessel, world)
  return teeth.n ? teeth.v[nearestTooth(teeth, v)]! : v
}
