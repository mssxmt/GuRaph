import { type Change, type ClayId, type Dirty, LAYERS, type Link, type Vessel, type Workshop, type World } from '../core/contract.ts'
import { MAX_TEETH } from '../core/pitch.ts'
import { union } from '../core/tools/area.ts'
import { type Fitting, type LanePatch, WHOLE, feel, fitComb, fittingKey, girthOf } from './score.ts'
import type { StageState, WheelSpec } from './stage.ts'

export interface PotSpec {
  wheel: WheelSpec
  body: ClayId
  x: number
  z: number
  height: number
  wet: number
  heat: number
  /** Mean radius: how deep the empty vessel sounds when it is knocked. */
  girth: number
  gains: Float32Array
}

export type EngineMessage =
  | { kind: 'reset' }
  | { kind: 'world'; bpm: number; space: number; seed: number }
  | { kind: 'pot'; id: number; spec: PotSpec }
  | { kind: 'comb'; id: number; hz: Float32Array; v: Float32Array; whole: LanePatch | null }
  | { kind: 'lanes'; id: number; patch: LanePatch }
  | { kind: 'sunk'; id: number }
  | { kind: 'link'; link: Link }
  | { kind: 'unlink'; id: number }
  | { kind: 'play' }
  | { kind: 'stop' }
  | { kind: 'ignite'; id: number; on: boolean }
  | { kind: 'hold'; id: number; held: boolean }
  | { kind: 'scrub'; id: number; turns: number }
  | { kind: 'touch'; id: number; clay: ClayId; v: number; pressure: number; finger?: number }
  | { kind: 'release'; id: number; finger?: number }
  | { kind: 'knock'; id: number; v: number; force: number }
  | { kind: 'ping'; id: number; force: number }
  | { kind: 'attend'; id: number | null }
  | { kind: 'volume'; volume: number }
  | { kind: 'resume'; state: StageState }

type Send = (message: EngineMessage) => void

interface Copied {
  fitting: Fitting
  /** Lanes the other side holds anything in. */
  present: Uint8Array
}

/** Keeps an engine's copy of the world up to date. The heavy reading of the relief happens on this side. */
export class Scribe {
  private readonly send: Send
  private readonly copies = new Map<number, Copied>()
  private readonly pots = new Set<number>()
  private readonly fields = new Map<number, Dirty>()
  private world: World | null = null

  constructor(send: Send) {
    this.send = send
  }

  /** Copy a whole world. */
  begin(world: World): void {
    this.world = world
    this.copies.clear()
    this.pots.clear()
    this.fields.clear()
    this.send({ kind: 'reset' })
    this.settings()
    for (const v of world.vessels) this.copy(v)
    for (const l of world.links) this.sendLink(l)
  }

  note(change: Change, workshop: Pick<Workshop, 'world' | 'link'>): void {
    if (!this.world) return
    switch (change.kind) {
      case 'reset':
        return this.begin(workshop.world)
      case 'world':
        this.settings()
        for (const v of this.world.vessels) if (this.copies.get(v.id)?.fitting.key !== fittingKey(v, this.world)) this.pots.add(v.id)
        return
      case 'vessel-added':
      case 'vessel':
        this.pots.add(change.id)
        return
      case 'vessel-removed':
        this.pots.delete(change.id)
        this.fields.delete(change.id)
        if (this.copies.delete(change.id)) this.send({ kind: 'sunk', id: change.id })
        return
      case 'field': {
        const known = this.fields.get(change.id)
        this.fields.set(change.id, known ? union(known, change.dirty) : change.dirty)
        return
      }
      case 'link-added':
      case 'link': {
        const link = workshop.link(change.id)
        // The vessels at both ends have to be known before the edge between them.
        this.flush()
        if (link) this.sendLink(link)
        return
      }
      case 'link-removed':
        this.send({ kind: 'unlink', id: change.id })
        return
      case 'shatter':
    }
  }

  /** Changes are gathered and sent at most once per frame: a drag makes hundreds. */
  flush(): void {
    const world = this.world
    if (!world || (this.pots.size === 0 && this.fields.size === 0)) return
    for (const id of this.pots) {
      const vessel = world.vessels.find((v) => v.id === id)
      if (vessel) this.copy(vessel)
    }
    for (const [id, dirty] of this.fields) {
      const vessel = world.vessels.find((v) => v.id === id)
      const copied = this.copies.get(id)
      if (!vessel || !copied || this.pots.has(id) === false && copied.fitting.key !== fittingKey(vessel, world)) continue
      const patch = this.read(vessel, copied, dirty)
      if (patch) this.send({ kind: 'lanes', id, patch })
    }
    this.pots.clear()
    this.fields.clear()
  }

  private settings(): void {
    const { bpm, space, seed } = this.world!
    this.send({ kind: 'world', bpm, space, seed })
  }

  private sendLink(link: Link): void {
    this.send({ kind: 'link', link: { ...link, path: [] } })
  }

  private copy(v: Vessel): void {
    const world = this.world!
    let copied = this.copies.get(v.id)
    const refit = copied?.fitting.key !== fittingKey(v, world)
    if (!copied || refit) {
      copied = { fitting: fitComb(v, world), present: new Uint8Array(LAYERS * MAX_TEETH) }
      this.copies.set(v.id, copied)
    }
    const { teeth } = copied.fitting
    const { beats, speed, offset, lean, twist, burn, kindled } = v
    this.send({
      kind: 'pot', id: v.id,
      spec: {
        wheel: { beats, speed, offset, lean, twist, burn, kindled }, body: v.body, x: v.x, z: v.z, height: v.height,
        wet: v.wet, heat: v.heat, girth: v.profile.reduce((a, b) => a + b, 0) / v.profile.length, gains: girthOf(v, teeth),
      },
    })
    if (!refit) return
    this.send({ kind: 'comb', id: v.id, hz: teeth.hz.slice(), v: teeth.v.slice(), whole: this.read(v, copied, WHOLE) })
    this.fields.delete(v.id)
  }

  private read(vessel: Vessel, copied: Copied, dirty: Dirty): LanePatch | null {
    const patch = feel(vessel.field, copied.fitting, dirty, (lane) => copied.present[lane] === 0)
    if (patch) for (const lane of patch.lanes) copied.present[lane] = 1
    return patch
  }
}

/** Everything an engine needs to know to play this world from the start. */
export function mirror(world: World): EngineMessage[] {
  const messages: EngineMessage[] = []
  new Scribe((m) => messages.push(m)).begin(world)
  return messages
}
