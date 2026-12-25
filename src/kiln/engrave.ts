import { COLS, type ClayId, ROWS, type Vessel, type Workshop, type World } from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { footprintOf, standing } from '../hands/grip.ts'
import type { Hit } from '../hands/pick.ts'
import { freeSpot } from '../link/paths.ts'
import type { Tuning, Wall } from './engrave-audio.ts'

/** What a sound or a picture has become: relief for the whole wall, and what a wall without marks takes on with it. */
export interface Relief {
  planes: { clay: ClayId; data: Float32Array }[]
  body: ClayId
  beats: number
  profile: number[] | null
  tuning?: Tuning | null
}

/** A vessel of the usual height; what comes in needs all seven octaves. */
const TALL = 2
/** The glaze of a new vessel makes everything ring on. What was dry outside should not drown here. */
const DRY = 0.12

export const isBare = (vessel: Vessel): boolean => !vessel.field.some((x) => x !== 0)

/** The vessel that is meant, or null when a new one has to be made. */
export function vesselAt(world: World, at: Hit): Vessel | null {
  if (at.kind === 'vessel' || at.kind === 'comb' || at.kind === 'wheel') return world.vessels.find((v) => v.id === at.id) ?? null
  if (at.kind !== 'ground') return null
  // At the foot of a vessel there is no room for a second one.
  const { onto } = standing(at.x, at.z, 0, world.vessels.map(footprintOf))
  return world.vessels.find((v) => v.id === onto) ?? null
}

/** What has to be known about the wall before anything can be written on it. */
export function wallOf({ bpm, scale, root, vessels }: World, vessel: Vessel | null): Wall {
  const { height, shift } = vessel ?? { height: TALL, shift: 0 }
  const wall = { bpm, scale, root, height, shift, open: vessels.every(isBare) }
  return vessel && !isBare(vessel) ? { ...wall, beats: vessel.beats, profile: vessel.profile.slice() } : wall
}

/** Presses it into the wall, all in one step of undo. Null when the floor is full. */
export function press(workshop: Workshop, vessel: Vessel | null, at: Hit, relief: Relief, name = ''): Vessel | null {
  const { world } = workshop
  workshop.begin()
  try {
    const pot = vessel ?? raise(workshop, at, relief)
    if (!pot) return null
    if (!vessel && name) workshop.rename(pot.id, name)
    if (isBare(pot)) {
      if (relief.tuning && world.vessels.every(isBare)) workshop.tune(relief.tuning.scale, relief.tuning.root)
      workshop.setBeats(pot.id, relief.beats)
      if (relief.profile) workshop.setProfile(pot.id, relief.profile)
      workshop.dampen(pot.id, DRY)
    }
    for (const { clay, data } of relief.planes) workshop.imprint(pot.id, clay, { data, cols: COLS, rows: ROWS, mode: 'max' })
    return pot
  } finally {
    workshop.commit()
  }
}

function raise(workshop: Workshop, at: Hit, { beats, body }: Relief): Vessel | null {
  const { world } = workshop
  if (at.kind !== 'ground') return workshop.raise(...freeSpot(world, beats), body, TALL)
  const { x, z } = standing(at.x, at.z, wheelRadius(beats), world.vessels.map(footprintOf))
  return workshop.raise(x, z, body, TALL)
}

/** Without the ending, and without what file names use for spaces. */
export const nameOf = (file: string): string => file.normalize('NFC').replace(/\.[^.]*$/, '').replace(/[\s_\-–—]+/g, ' ').trim().slice(0, 12).trim()
