import type { ClayId, World } from '../core/contract.ts'
import { nearestTooth, octaves, teethOf } from '../core/pitch.ts'
import { SEED, unknown } from '../core/tools/form.ts'
import { createWorkshop, emptyWorld } from '../core/workshop.ts'

const GLASS: ClayId = 0
const JADE: ClayId = 1
const OBSIDIAN: ClayId = 3
const SMOKE: ClayId = 4

/** Sixteenths of the eight beats, cents above C1, thickness. The F and the C are the point: without them it is a scale of five, and those already belong to somewhere. */
const BELLS: readonly (readonly [number, number, number])[] = [
  [0, 4500, 0.9], [6, 4800, 0.7], [12, 5200, 0.82], [16, 5000, 0.6], [18, 6500, 0.34], [22, 5700, 0.86], [27, 4100, 0.7], [30, 6400, 0.3],
]

/**
 * What a newcomer finds in the white room: one vessel with a slow pattern already on it, waiting for the fire.
 * An empty room was rejected: the first touch has to be answered with music, not with a tool.
 */
export function openingWorld(): World {
  const workshop = createWorkshop({ ...emptyWorld(), bpm: 84, scale: 'dorian', root: 2, space: 0.6 })
  const { id } = workshop.raise(0, 0, JADE, 2)!
  const vessel = workshop.vessel(id)!
  // Raised by hand every vessel comes out different; the first impression is not left to chance.
  vessel.profile.set(unknown(SEED, 0.24))
  workshop.rename(id, 'VEGA')
  workshop.setBeats(id, 8)
  workshop.dampen(id, 0.62)
  const teeth = teethOf(vessel, workshop.world)
  const heightOf = (cents: number): number => teeth.v[nearestTooth(teeth, cents / 1200 / octaves(vessel.height))]!

  for (const [k, amount] of [[1400, 0.62], [2100, 0.5], [2800, 0.42]] as const)
    for (let i = 0; i < 8; i++) {
      const swell = (j: number): number => amount * (0.82 + 0.18 * Math.sin(((j / 8) * 2 + k * 0.0006) * Math.PI))
      workshop.lay(id, JADE, { u: i / 8, v: heightOf(k) }, { u: (i + 1) / 8, v: heightOf(k) }, { amount: swell(i), tail: 0 })
    }
  for (const [step, k, amount] of BELLS) {
    const at = { u: step / 32, v: heightOf(k) }
    workshop.lay(id, GLASS, at, at, { amount, width: 0.034 })
  }
  for (const [step, amount] of [[0, 0.55], [20, 0.34]] as const) {
    const at = { u: step / 32, v: 0.05 }
    workshop.lay(id, OBSIDIAN, at, at, { amount, width: 0.05, height: 0.03 })
  }
  for (let i = 0; i < 26; i++) {
    const at = { u: (i * 0.618034) % 1, v: 0.87 + 0.09 * ((i * 0.7548777) % 1) }
    workshop.lay(id, SMOKE, at, at, { amount: 0.28 + 0.2 * ((i * 0.5698) % 1), width: 0.007 })
  }
  workshop.kindle(id, false)
  return workshop.world
}
