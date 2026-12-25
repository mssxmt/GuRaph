import type { ClayId, World } from '../core/contract.ts'
import { defaultProfile } from '../core/geometry.ts'
import { teethOf } from '../core/pitch.ts'
import { createWorkshop, emptyWorld } from '../core/workshop.ts'

const GLASS: ClayId = 0
const JADE: ClayId = 1
const OBSIDIAN: ClayId = 3
const SMOKE: ClayId = 4

/** Sixteenths of the eight beats, teeth of the comb (ritsu on D, five to the octave), thickness. */
const BELLS: readonly (readonly [number, number, number])[] = [
  [0, 18, 0.9], [6, 19, 0.7], [12, 21, 0.82], [16, 20, 0.6], [18, 26, 0.34], [22, 23, 0.86], [27, 17, 0.7], [30, 25, 0.3],
]

/**
 * What a newcomer finds in the white room: one vessel with a slow pattern already on it, waiting for the fire.
 * An empty room was rejected: the first touch has to be answered with music, not with a tool.
 */
export function openingWorld(): World {
  const workshop = createWorkshop({ ...emptyWorld(), bpm: 84, scale: 'ritsu', root: 2, space: 0.6 })
  const { id } = workshop.raise(0, 0, JADE, 2)!
  const vessel = workshop.vessel(id)!
  // Raised by hand every vessel comes out different; the first impression is not left to chance.
  vessel.profile.set(defaultProfile())
  workshop.rename(id, '薄氷')
  workshop.setBeats(id, 8)
  workshop.dampen(id, 0.62)
  const tooth = teethOf(vessel, workshop.world).v

  for (const [k, amount] of [[5, 0.62], [8, 0.5], [11, 0.42]] as const)
    for (let i = 0; i < 8; i++) {
      const swell = (j: number): number => amount * (0.82 + 0.18 * Math.sin(((j / 8) * 2 + k * 0.19) * Math.PI))
      workshop.lay(id, JADE, { u: i / 8, v: tooth[k]! }, { u: (i + 1) / 8, v: tooth[k]! }, { amount: swell(i), tail: 0 })
    }
  for (const [step, k, amount] of BELLS) {
    const at = { u: step / 32, v: tooth[k]! }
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
