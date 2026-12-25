import { type Change, COLS, type Dirty, LAYERS, type Link, type Vessel, type World } from './contract.ts'
import { cellAt, isNowhere, union, wrapCol, NOWHERE } from './tools/area.ts'

type Settings = Omit<World, 'vessels' | 'links' | 'version'>
type Shape = Omit<Vessel, 'field' | 'id'>

/** Everything except relief, cheap enough to copy at every step. */
interface Frame {
  settings: Settings
  vessels: { vessel: Vessel; shape: Shape }[]
  links: Link[]
}

interface Patch {
  vessel: Vessel
  area: Dirty
  before: Float32Array
  after: Float32Array
}

interface Step {
  before: Frame
  after: Frame
  patches: Patch[]
  bytes: number
}

const MEMORY_LIMIT = 256 * 1024 * 1024
const STEP_LIMIT = 200

function frameOf(world: World): Frame {
  const { vessels, links, version: _version, ...settings } = world
  return {
    settings: { ...settings },
    vessels: vessels.map((vessel) => {
      const { field: _field, id: _id, ...shape } = vessel
      return { vessel, shape: { ...shape, profile: vessel.profile.slice() } }
    }),
    links: links.map((l) => ({ ...l, path: l.path.slice() })),
  }
}

const same = (a: unknown, b: unknown): boolean => {
  if (a instanceof Float32Array && b instanceof Float32Array) return a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((k) => same((a as never)[k], (b as never)[k]))
  }
  return Object.is(a, b)
}

/** Copy one rectangle out of (or back into) a field, layer by layer. */
function eachRun(area: Dirty, visit: (fieldIndex: number, bufferIndex: number, length: number) => void): number {
  const first = Math.min(area.cols, COLS - area.col0)
  let o = 0
  for (let l = 0; l < LAYERS; l++) {
    if (!(area.layers & (1 << l))) continue
    for (let r = area.row0; r < area.row0 + area.rows; r++) {
      visit(cellAt(l, r, area.col0), o, first)
      o += first
      if (area.cols > first) {
        visit(cellAt(l, r, wrapCol(area.col0 + first)), o, area.cols - first)
        o += area.cols - first
      }
    }
  }
  return o
}

function copyOut(field: Float32Array, area: Dirty): Float32Array {
  const out = new Float32Array(eachRun(area, () => {}))
  eachRun(area, (f, b, n) => out.set(field.subarray(f, f + n), b))
  return out
}

function copyIn(field: Float32Array, area: Dirty, data: Float32Array): void {
  eachRun(area, (f, b, n) => field.set(data.subarray(b, b + n), f))
}

/**
 * Undo by remembering only what changed: rectangles of relief plus a copy of everything small.
 * Recording and replaying the verbs instead was rejected, because one long session of kneading
 * would have to be played again from the start for every step back.
 */
export class History {
  private readonly world: World
  private readonly undone: Step[] = []
  private readonly done: Step[] = []
  private readonly touched = new Map<Vessel, { before: Float32Array; area: Dirty }>()
  private readonly spare: Float32Array[] = []
  private open: Frame | null = null
  private depth = 0

  constructor(world: World) {
    this.world = world
  }

  begin(): void {
    if (this.depth++ === 0) this.open = frameOf(this.world)
  }

  /** Call before the first change to a vessel's relief inside a step. */
  touching(vessel: Vessel): void {
    if (this.touched.has(vessel)) return
    const before = this.spare.pop() ?? new Float32Array(vessel.field.length)
    before.set(vessel.field)
    this.touched.set(vessel, { before, area: NOWHERE })
  }

  changed(vessel: Vessel, area: Dirty): void {
    const t = this.touched.get(vessel)
    if (t) t.area = union(t.area, area)
  }

  commit(): boolean {
    if (this.depth === 0 || --this.depth > 0) return false
    const before = this.open!
    const after = frameOf(this.world)
    this.open = null
    const patches: Patch[] = []
    let bytes = 2048
    for (const [vessel, t] of this.touched) {
      this.spare.push(t.before)
      if (isNowhere(t.area) || !this.world.vessels.includes(vessel)) {
        // A vessel that vanished within the step comes back with the relief it had when the step began.
        if (!isNowhere(t.area) && before.vessels.some((v) => v.vessel === vessel)) vessel.field.set(t.before)
        continue
      }
      const patch = { vessel, area: t.area, before: copyOut(t.before, t.area), after: copyOut(vessel.field, t.area) }
      if (same(patch.before, patch.after)) continue
      patches.push(patch)
      bytes += patch.before.byteLength * 2
    }
    this.touched.clear()
    this.spare.length = Math.min(this.spare.length, 2)
    if (patches.length === 0 && this.sameFrame(before, after)) return false
    this.done.push({ before, after, patches, bytes })
    this.undone.length = 0
    let total = this.done.reduce((sum, s) => sum + s.bytes, 0)
    while (this.done.length > 1 && (total > MEMORY_LIMIT || this.done.length > STEP_LIMIT)) total -= this.done.shift()!.bytes
    return true
  }

  undo(): Change[] | null {
    const step = this.depth === 0 ? this.done.pop() : undefined
    if (!step) return null
    this.undone.push(step)
    return this.travel(step, step.after, step.before, 'before')
  }

  redo(): Change[] | null {
    const step = this.depth === 0 ? this.undone.pop() : undefined
    if (!step) return null
    this.done.push(step)
    return this.travel(step, step.before, step.after, 'after')
  }

  clear(): void {
    this.done.length = this.undone.length = 0
    this.touched.clear()
    this.open = null
    this.depth = 0
  }

  private sameFrame(a: Frame, b: Frame): boolean {
    return (
      same(a.settings, b.settings) &&
      a.vessels.length === b.vessels.length &&
      a.vessels.every((v, i) => v.vessel === b.vessels[i]!.vessel && same(v.shape, b.vessels[i]!.shape)) &&
      same(a.links, b.links)
    )
  }

  private travel(step: Step, from: Frame, to: Frame, side: 'before' | 'after'): Change[] {
    const changes: Change[] = []
    for (const l of from.links) if (!to.links.some((m) => m.id === l.id)) changes.push({ kind: 'link-removed', id: l.id })
    for (const v of from.vessels)
      if (!to.vessels.some((w) => w.vessel === v.vessel)) changes.push({ kind: 'vessel-removed', id: v.vessel.id })

    Object.assign(this.world, to.settings)
    this.world.vessels = to.vessels.map(({ vessel, shape }) => {
      const { profile, ...rest } = shape
      Object.assign(vessel, rest)
      vessel.profile.set(profile)
      return vessel
    })
    this.world.links = to.links.map((l) => ({ ...l, path: l.path.slice() }))
    for (const p of step.patches) copyIn(p.vessel.field, p.area, p[side])

    if (!same(from.settings, to.settings)) changes.push({ kind: 'world' })
    for (const v of to.vessels) {
      const old = from.vessels.find((w) => w.vessel === v.vessel)
      if (!old) changes.push({ kind: 'vessel-added', id: v.vessel.id })
      else if (!same(old.shape, v.shape)) changes.push({ kind: 'vessel', id: v.vessel.id })
    }
    for (const p of step.patches)
      if (this.world.vessels.includes(p.vessel)) changes.push({ kind: 'field', id: p.vessel.id, dirty: p.area })
    for (const l of to.links) {
      const old = from.links.find((m) => m.id === l.id)
      if (!old) changes.push({ kind: 'link-added', id: l.id })
      else if (!same(old, l)) changes.push({ kind: 'link', id: l.id })
    }
    return changes
  }
}
