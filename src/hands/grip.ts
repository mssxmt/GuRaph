import {
  COLS, type ClayId, type Contact, type Element, type FrameState, ROWS, type Runtime, type SoundHost, type Vessel, type Workshop,
} from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'
import type { Bodies } from './bodies.ts'
import type { Deed } from './hints.ts'
import type { Lens } from './lens.ts'
import { type Hit, type Scene, type WallPoint, trackWall } from './pick.ts'
import type { Rig } from './rig.ts'
import type { Scans } from './scans.ts'
import type { Stance } from './stance.ts'
import type { Held } from './tray.ts'

export interface Finger {
  /** CSS pixels. */
  x: number
  y: number
  /** Seconds since the page opened. */
  t: number
  /** 0..1; a mouse always presses with 0.5. */
  pressure: number
  shift: boolean
  alt: boolean
}

export type VesselHit = Extract<Hit, { kind: 'vessel' }>

/** What a hand at work shows of itself. */
export interface Shown {
  contact: Contact | null
  draft: FrameState['draft']
  mound: FrameState['mound']
  over: FrameState['hover']
  words: string | null
  figures: string | null
}

/** One stroke, from the moment the finger comes down until it is lifted. */
export interface Grip {
  readonly shown: Partial<Shown>
  /** The vessel in the hand; nobody else should touch it meanwhile. */
  readonly vessel: number | null
  /** Once per frame, and once more just before the end. Returns the stroke it has turned into, if it has. */
  step(finger: Finger, dt: number): Grip | void
  end(finger: Finger): void
  /** Escape, or the finger was lost. */
  cancel(): void
}

/** Everything a stroke may use. The getters always speak of the current frame. */
export interface Bench {
  readonly workshop: Workshop
  readonly sound: SoundHost
  readonly bodies: Bodies
  readonly rig: Rig
  readonly scans: Scans
  readonly held: Readonly<Held>
  readonly lens: Lens
  readonly scene: Scene
  readonly runtime: Runtime
  /** Darkness of the room as it is shown. */
  readonly dusk: number
  stance(id: number): Stance | null
  after(seconds: number, work: () => void): void
  did(deed: Deed): void
}

/** Pixels a finger may tremble before it is taken to move. */
export const SLOP = 4

const unfinished = new Map<() => void, (() => void) | undefined>()

/** Everything until the returned function is called is one step of undo. Calling it again does nothing. `cut` is told when somebody else has closed it. */
export function openStep(workshop: Workshop, cut?: () => void): () => void {
  workshop.begin()
  const close = (): void => {
    if (unfinished.delete(close)) workshop.commit()
  }
  unfinished.set(close, cut)
  return close
}

/**
 * Closes whatever is open. A stroke that failed while it was being made has nobody left who would,
 * and as long as anything is open nothing can be taken back.
 */
export function closeSteps(): void {
  for (const [close, cut] of [...unfinished]) {
    close()
    cut?.()
  }
}

/**
 * Brushes keep their size on the screen, as fingers do: coming closer makes the same finger finer.
 * As a share of the wall's height, which is what the verbs expect.
 */
export const brush = (lens: Lens, s: Stance, depth: number, pixels: number, least = 0.02, most = 0.34): number =>
  clamp(pixels / (lens.scale(depth) * s.vessel.height), least, most)

export function touching(bench: Bench, id: number, finger: Finger): { stance: Stance; at: WallPoint } | null {
  const stance = bench.stance(id)
  return stance && { stance, at: trackWall(bench.lens, stance, finger.x, finger.y) }
}

export function contactOf(s: Stance, at: WallPoint, radius: number, element: Element, finger: Finger, clay?: ClayId): Contact {
  return { vessel: s.vessel.id, angle: at.angle, v: at.v, radius: radius * s.vessel.height, pressure: finger.pressure, element, clay }
}

/** Remembers a band of one clay, so that a mark can be tried again and again within one stroke. */
export function undercoat(workshop: Workshop, vessel: Vessel, clay: ClayId, v0 = 0, v1 = 1): () => void {
  const row0 = clamp(Math.floor(v0 * ROWS), 0, ROWS - 1)
  const row1 = clamp(Math.ceil(v1 * ROWS), row0 + 1, ROWS)
  const data = vessel.field.slice((clay * ROWS + row0) * COLS, (clay * ROWS + row1) * COLS)
  const area = { u0: 0, u1: 1, v0: row0 / ROWS, v1: row1 / ROWS }
  return () => workshop.imprint(vessel.id, clay, { data, cols: COLS, rows: row1 - row0, mode: 'replace', area })
}

/** A new vessel joins in at once when there is already a fire in the room; otherwise it waits to be lit. */
export function joinFire(bench: Bench, id: number): void {
  const { runtime, workshop, sound } = bench
  if (!runtime.playing && ![...runtime.vessels.values()].some((v) => v.burning)) return
  workshop.kindle(id, true)
  sound.ignite(id, true)
}

export function setAlight(bench: Bench, id: number, on: boolean): void {
  bench.workshop.kindle(id, on)
  bench.sound.ignite(id, on)
}

export const isBurning = (bench: Bench, id: number): boolean => bench.runtime.vessels.get(id)?.burning ?? false

// ---------------------------------------------------------------------------------------------------------------------
// Where vessels may stand
// ---------------------------------------------------------------------------------------------------------------------

export interface Footprint {
  id: number
  x: number
  z: number
  radius: number
}

export function footprintOf(vessel: Vessel): Footprint {
  let girth = 0
  for (const r of vessel.profile) girth = Math.max(girth, r)
  return { id: vessel.id, x: vessel.x, z: vessel.z, radius: Math.max(girth, wheelRadius(vessel.beats)) }
}

const SPACING = 0.06

/**
 * Wheels repel each other like magnets, so vessels can be pushed around without ever overlapping by accident.
 * Pushed past the middle of another one, a vessel jumps on top of it: that means they are to become one.
 */
export function standing(x: number, z: number, radius: number, others: readonly Footprint[]): { x: number; z: number; onto: number | null } {
  for (const o of others) if (Math.hypot(x - o.x, z - o.z) < 0.5 * o.radius) return { x: o.x, z: o.z, onto: o.id }
  for (let round = 0; round < 6; round++) {
    let moved = false
    for (const o of others) {
      const dx = x - o.x
      const dz = z - o.z
      const d = Math.hypot(dx, dz)
      const apart = radius + o.radius + SPACING
      if (d >= apart - 1e-6) continue
      const k = d > 1e-6 ? apart / d : 0
      x = o.x + (k ? dx * k : apart)
      z = o.z + dz * k
      moved = true
    }
    if (!moved) break
  }
  return { x, z, onto: null }
}
