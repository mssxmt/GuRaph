import { COLS, type ClayId, ROWS, type ScaleId, type Vessel, type Workshop, type World } from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { footprintOf, standing } from '../hands/grip.ts'
import type { Hit } from '../hands/pick.ts'
import { freeSpot } from '../link/paths.ts'

export interface Tuning {
  scale: ScaleId
  root: number
}

/** The wall something is to be written on. */
export interface Wall extends Tuning {
  bpm: number
  height: number
  shift: number
  /** The vessel whose wall it is. Without one, a new one will be made to measure. */
  vessel: {
    beats: number
    profile: Float32Array
    /** It carries no marks yet, so it can still change its length and its silhouette. */
    bare: boolean
  } | null
  /** Nothing in the room is written yet, so it may still be tuned and take on a tempo. */
  open: boolean
}

/** What a sound or a picture has become: relief for the whole wall, and what the vessel should be like to go with it. */
export interface Relief {
  /** One plane per clay that is used. */
  planes: { clay: ClayId; data: Float32Array<ArrayBuffer> }[]
  /** What most of it is made of. */
  body: ClayId
  beats?: number
  profile?: number[]
  tuning?: Tuning
  tempo?: number
}

/** A vessel of the usual height; what comes in needs all seven octaves. */
const TALL = 2
/** The glaze of a new vessel makes everything ring on. What was dry outside should not drown here. */
const DRY = 0.12

export const isBare = (vessel: Vessel): boolean => !vessel.field.some((x) => x !== 0)

/**
 * Whether a vessel with a bare wall is still what it was when this was called: its shape, its fire, its place and its knots.
 * Counting who has done something to it was tried and forgot the hands. Whatever leaves nothing behind does not matter.
 */
export function asItIs(workshop: Workshop, pot: Vessel): () => boolean {
  const look = (): string => JSON.stringify([{ ...pot, field: null, profile: [...pot.profile] }, workshop.world.links.filter((l) => l.from === pot.id || l.to === pot.id)])
  const before = look()
  // By its number alone it could be another one that was raised in its place.
  return () => workshop.vessel(pot.id) === pot && look() === before && isBare(pot)
}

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
  const own = vessel && { beats: vessel.beats, profile: vessel.profile.slice(), bare: isBare(vessel) }
  return { bpm, scale, root, height, shift, vessel: own, open: vessels.every(isBare) }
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
      if (world.vessels.every(isBare)) {
        if (relief.tuning) workshop.tune(relief.tuning.scale, relief.tuning.root)
        if (relief.tempo) workshop.setTempo(relief.tempo)
      }
      if (relief.beats) workshop.setBeats(pot.id, relief.beats)
      if (relief.profile) workshop.setProfile(pot.id, relief.profile)
      workshop.dampen(pot.id, DRY)
    }
    for (const { clay, data } of relief.planes) workshop.imprint(pot.id, clay, { data, cols: COLS, rows: ROWS, mode: 'max' })
    return pot
  } finally {
    workshop.commit()
  }
}

function raise(workshop: Workshop, at: Hit, { beats = 4, body }: Relief): Vessel | null {
  const { world } = workshop
  if (at.kind !== 'ground') return workshop.raise(...freeSpot(world, beats), body, TALL)
  const { x, z } = standing(at.x, at.z, wheelRadius(beats), world.vessels.map(footprintOf))
  return workshop.raise(x, z, body, TALL)
}

/** Without the ending, and without what file names use for spaces. */
export const nameOf = (file: string): string => file.normalize('NFC').replace(/\.[^.]*$/, '').replace(/[\s_\-–—]+/g, ' ').trim().slice(0, 12).trim()
