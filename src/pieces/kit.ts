import { CLAY_SPECS, type ClayId, type LayOptions, type ScaleId, type Vessel, type Workshop, type World, type Zone } from '../core/contract.ts'
import { nearestTooth, octaves, teethOf } from '../core/pitch.ts'
import { createWorkshop, emptyWorld } from '../core/workshop.ts'
import { type Note, parseLine, spotOf } from '../link/notation.ts'
import { grooveOf } from '../link/paths.ts'

export type ClayName = 'glass' | 'jade' | 'copper' | 'obsidian' | 'smoke' | 'volt'
export const clayId = (name: ClayName): ClayId => CLAY_SPECS.find((c) => c.key === name)!.id

export interface Shape {
  /** Left out, it keeps the title it was raised with. */
  name?: string
  at: readonly [number, number]
  body: ClayName
  beats: number
  height?: number
  /** Radii from foot to rim. */
  outline?: readonly number[]
  wet?: number
  heat?: number
  speed?: number
  twist?: number
  lean?: number
  /** Beats it starts late. */
  late?: number
  /** Semitones. */
  shift?: number
  /** Turns until the fire leaves. */
  burn?: number
  lit?: boolean
}

const STRUCK: readonly ClayName[] = ['glass', 'obsidian']

/** A few words for writing pieces by hand. Everything goes through the workshop, as it would under a finger. */
export class Kit {
  readonly shop: Workshop
  constructor(shop: Workshop) {
    this.shop = shop
  }
  static fresh(world: { title: string; bpm: number; scale: ScaleId; root: number; space: number; seed: number }): Kit {
    const kit = new Kit(createWorkshop({ ...emptyWorld(world.seed), ...world }))
    // Left open on purpose: nobody will undo anything here, and a snapshot per stroke would double the time it takes.
    kit.shop.begin()
    return kit
  }

  get world(): World {
    return this.shop.world
  }

  vessel(s: Shape): Vessel {
    const { shop } = this
    const v = shop.raise(s.at[0], s.at[1], clayId(s.body), s.height ?? 2)!
    if (s.name) shop.rename(v.id, s.name)
    if (s.outline) shop.setProfile(v.id, s.outline)
    shop.setBeats(v.id, s.beats)
    shop.dampen(v.id, s.wet ?? 0.3)
    shop.heat(v.id, s.heat ?? 0)
    shop.spin(v.id, s.speed ?? 1)
    shop.setTwist(v.id, s.twist ?? 0)
    shop.setLean(v.id, s.lean ?? 0)
    if (s.shift) shop.transpose(v.id, s.shift)
    if (s.late) shop.setOffset(v.id, -s.late / s.beats)
    shop.setBurn(v.id, s.burn ?? 0)
    shop.kindle(v.id, s.lit ?? false)
    return v
  }

  /** The tooth nearest to a pitch given in cents above C1, for those who reckon in intervals instead of names. */
  tooth(v: Vessel, cents: number): number {
    const teeth = teethOf(v, this.world)
    return nearestTooth(teeth, (cents / 1200 - v.shift / 12) / octaves(v.height))
  }

  /** Where that tooth stands on the wall. */
  height(v: Vessel, tooth: number): number {
    return teethOf(v, this.world).v[tooth] ?? 0.5
  }

  /** One turn per line, in the notation the AI reads and writes as well. */
  lines(v: Vessel, clay: ClayName, rows: Record<string, string>, options: LayOptions = {}): void {
    const teeth = teethOf(v, this.world)
    for (const [pitch, text] of Object.entries(rows)) {
      const spot = spotOf(/^\d+$/.test(pitch) ? Number(pitch) : pitch, v, this.world, teeth)
      for (const note of parseLine(text)) this.note(v, clay, spot.v, note, spot.v, options)
    }
  }

  /** A single gesture, in beats. `to` slides there. */
  stroke(v: Vessel, clay: ClayName, at: number, pitch: string | number, beats: number, force: number, to = pitch, options: LayOptions = {}): void {
    const teeth = teethOf(v, this.world)
    const [a, b] = [spotOf(pitch, v, this.world, teeth), spotOf(to, v, this.world, teeth)]
    this.note(v, clay, a.v, { u: at / v.beats, length: beats / v.beats, force, ring: false }, b.v, options)
  }

  private note(v: Vessel, clay: ClayName, from: number, note: Note, to: number, options: LayOptions): void {
    const id = clayId(clay)
    const amount = Math.min(1, note.force)
    if (STRUCK.includes(clay) && !note.ring && from === to) {
      const at = { u: note.u, v: from }
      return this.shop.lay(v.id, id, at, at, { amount, width: note.length * 0.9, tail: 1, ...options })
    }
    const pieces = Math.max(1, Math.ceil(note.length / 0.07))
    const length = note.ring ? 1 : note.length * 0.92
    for (let i = 0; i < pieces; i++) {
      const [a, b] = [i / pieces, (i + 1) / pieces]
      this.shop.lay(
        v.id, id, { u: 1 + note.u + length * a, v: from + (to - from) * a }, { u: 1 + note.u + length * b, v: from + (to - from) * b },
        { amount, tail: 0, ...options },
      )
    }
  }

  /** Something that grows and fades along the turn: `shape` gives the thickness at 0..1 of its length. */
  swell(v: Vessel, clay: ClayName, at: number, pitch: string | number, beats: number, shape: (t: number) => number, options: LayOptions = {}): void {
    const spot = spotOf(pitch, v, this.world)
    const pieces = Math.max(4, Math.ceil((beats / v.beats) * 48))
    for (let i = 0; i < pieces; i++) {
      const amount = shape((i + 0.5) / pieces)
      if (amount < 0.02) continue
      const u = (t: number): number => 1 + (at + beats * t) / v.beats
      this.shop.lay(v.id, clayId(clay), { u: u(i / pieces), v: spot.v }, { u: u((i + 1) / pieces), v: spot.v }, { amount, tail: 0, ...options })
    }
  }

  /** Grains scattered over an area by two irrational steps: never a pattern, never a clump. */
  dust(v: Vessel, clay: ClayName, count: number, area: { at?: number; beats?: number; low: string | number; high: string | number }, force: readonly [number, number], options: LayOptions = {}): void {
    const teeth = teethOf(v, this.world)
    const [lo, hi] = [spotOf(area.low, v, this.world, teeth).v, spotOf(area.high, v, this.world, teeth).v]
    for (let i = 0; i < count; i++) {
      const u = ((area.at ?? 0) + (area.beats ?? v.beats) * ((i * 0.6180339887) % 1)) / v.beats
      const at = { u, v: lo + (hi - lo) * ((0.31 + i * 0.7548776662) % 1) }
      this.shop.lay(v.id, clayId(clay), at, at, { amount: force[0] + (force[1] - force[0]) * ((0.17 + i * 0.5698402909) % 1), width: 0.006, ...options })
    }
  }

  burst(v: Vessel, clay: ClayName, at: number, pitch: string | number, beats: number, count: number, force: number, ratio = 0.88, climb = 0): void {
    const spot = spotOf(pitch, v, this.world)
    this.shop.chatter(v.id, clayId(clay), { u: at / v.beats, v: spot.v }, { count, length: beats / v.beats, ratio, climb: climb / 12 / octaves(v.height) }, { amount: force })
  }

  cord(v: Vessel, clay: ClayName, pitch: string | number, pulses: number, steps: number, force: number, rotate = 0, accent = 0.35, options: LayOptions = {}): void {
    this.shop.rope(v.id, clayId(clay), spotOf(pitch, v, this.world).v, { pulses, steps, rotate, accent }, { amount: force, ...options })
  }

  /** The groove is laid out to take exactly this long. Vessels that stand too far apart for it are a mistake of the piece. */
  fire(from: Vessel, to: Vessel, beats: number, odds = 1): void {
    const { burn } = from
    const link = this.shop.trail(from.id, to.id, from === to ? undefined : grooveOf(from, to, beats))!
    if (from !== to && link.beats !== beats) throw new Error(`${from.name}→${to.name}: ${beats} 拍のつもりが ${link.beats} 拍`)
    this.shop.setBurn(from.id, burn)
    if (odds < 1) this.shop.setLinkAmount(link.id, odds)
  }
  water(from: Vessel, to: Vessel, amount: number): void {
    this.shop.pour(from.id, to.id, amount)
  }
  wind(from: Vessel, to: Vessel, zone: Zone, amount: number): void {
    this.shop.blow(from.id, to.id, zone, amount)
  }
}
