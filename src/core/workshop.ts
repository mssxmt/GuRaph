import {
  type At, CLAYS, type Change, type ClayId, type Dirty, FIELD_SIZE, type LayOptions, type Link, type LinkKind, MAX_LINKS, MAX_VESSELS,
  PROFILE_N, ROWS, type Vessel, type Workshop, type World, type Zone,
} from './contract.ts'
import { UNITS_PER_BEAT, colsPerRow, defaultProfile, wheelRadius } from './geometry.ts'
import { History } from './history.ts'
import { clamp } from './math.ts'
import { nameFor } from './names.ts'
import { octaves, scaleSpec, teethOf } from './pitch.ts'
import { createRng } from './rng.ts'
import { isNowhere, wholeWall } from './tools/area.ts'
import { reshape, silhouette } from './tools/form.ts'
import { graft, gripDistance, gripWeight } from './tools/graft.ts'
import { Grab, fold } from './tools/knead.ts'
import { shatter } from './tools/shatter.ts'
import { scrape, smooth } from './tools/soften.ts'
import { chatter, expose, imprint, nibOf, rope, stroke } from './tools/stroke.ts'

export const LIMITS = {
  bpm: [20, 300], beats: [0.25, 32], speed: [0, 4096], height: [0.6, 3.4], twist: [-3, 3],
  // Wide enough for a lump torn from the very top of the tallest wall.
  shift: [-36, 156],
  burn: [0, 64],
} as const
/** The floor is round, and further out than this its lines have faded and the light of the wall blinds. */
const FLOOR = 11.5
export function onFloor(x: number, z: number): [number, number] {
  const r = Math.hypot(x, z)
  if (!Number.isFinite(r)) return [0, 0]
  return r > FLOOR ? [(x / r) * FLOOR, (z / r) * FLOOR] : [x, z]
}
const within = (x: number, [lo, hi]: readonly [number, number], fallback: number): number =>
  Number.isFinite(x) ? clamp(x, lo, hi) : fallback
const unit = (x: number, fallback = 0): number => within(x, [0, 1], fallback)

export function emptyWorld(seed = Math.floor(Math.random() * 2 ** 31)): World {
  return {
    version: 1, seed, title: '', bpm: 96, scale: 'ritsu', root: 2, space: 0.5, dusk: null, vessels: [], links: [],
  }
}

/** Short loops stutter in halves and quarters; everything longer than a beat is a whole number of beats. */
export const tidyBeats = (beats: number): number =>
  beats < 0.375 ? 0.25 : beats < 0.75 ? 0.5 : clamp(Math.round(beats), 1, LIMITS.beats[1])

export function createWorkshop(initial: World = emptyWorld()): Workshop {
  const world: World = initial
  const listeners = new Set<(change: Change) => void>()
  const history = new History(world)
  /** Live warps, so that one drag resamples the relief once instead of once per pointer move. */
  const grabs = new Map<number, Grab>()
  let depth = 0

  const emit = (change: Change): void => {
    for (const listener of [...listeners]) listener(change)
  }
  const nextId = (items: readonly { id: number }[]): number => items.reduce((max, i) => Math.max(max, i.id), 0) + 1
  const find = (id: number): Vessel | undefined => world.vessels.find((v) => v.id === id)
  const findLink = (id: number): Link | undefined => world.links.find((l) => l.id === id)

  function step<T>(work: () => T): T {
    workshop.begin()
    try {
      return work()
    } finally {
      workshop.commit()
    }
  }

  /** Change relief: remembers it for undo and tells everyone which rectangle moved. */
  function carve(id: number, work: (vessel: Vessel) => Dirty, keepsGrab = false): Dirty | null {
    const vessel = find(id)
    if (!vessel) return null
    return step(() => {
      history.touching(vessel)
      if (!keepsGrab) grabs.delete(id)
      const dirty = work(vessel)
      if (isNowhere(dirty)) return null
      history.changed(vessel, dirty)
      emit({ kind: 'field', id, dirty })
      return dirty
    })
  }

  function adjust(id: number, work: (vessel: Vessel) => void): void {
    const vessel = find(id)
    if (!vessel) return
    step(() => {
      work(vessel)
      emit({ kind: 'vessel', id })
    })
  }

  function setWorld(work: () => void): void {
    step(() => {
      work()
      emit({ kind: 'world' })
    })
  }

  const place = (at: At): At => ({ u: Number.isFinite(at.u) ? at.u : 0, v: unit(at.v, 0.5) })
  const isDrop = (a: At, b: At): boolean => a.u === b.u && a.v === b.v
  const aspectAt = (vessel: Vessel, v: number): number => clamp(colsPerRow(vessel, v), 1, 16)

  function lay(vessel: Vessel, clay: ClayId, from: At, to: At, options?: LayOptions): Dirty {
    const drop = isDrop(from, to)
    const aspect = aspectAt(vessel, (from.v + to.v) / 2)
    // A drop without a tail is still as long as it was asked to be.
    const end = drop && options?.tail === 0 && options.width ? { u: to.u + options.width, v: to.v } : to
    return stroke(vessel.field, clay, from, end, nibOf(options, drop, aspect))
  }

  function connect(
    kind: LinkKind, from: number, to: number, fill: (existing: Link | undefined) => Pick<Link, 'amount' | 'beats' | 'path' | 'zone'>,
  ): Link | null {
    if (!find(from) || !find(to)) return null
    if (from === to && kind !== 'fire') return null
    return step(() => {
      const existing = world.links.find((l) => l.kind === kind && l.from === from && l.to === to)
      const values = fill(existing)
      if (existing) {
        Object.assign(existing, values)
        emit({ kind: 'link', id: existing.id })
        return existing
      }
      if (world.links.length >= MAX_LINKS) return null
      const link: Link = { id: nextId(world.links), kind, from, to, ...values }
      world.links.push(link)
      emit({ kind: 'link-added', id: link.id })
      return link
    })
  }

  function removeLinks(match: (link: Link) => boolean): void {
    for (const link of world.links.filter(match)) {
      world.links = world.links.filter((l) => l !== link)
      emit({ kind: 'link-removed', id: link.id })
    }
  }

  function add(vessel: Vessel): Vessel {
    world.vessels.push(vessel)
    emit({ kind: 'vessel-added', id: vessel.id })
    return vessel
  }

  function mould(x: number, z: number, clay: ClayId, height: number | undefined): Vessel {
    const id = nextId(world.vessels)
    const rng = createRng(world.seed * 31 + id * 7919)
    const lean = rng() - 0.5
    const belly = rng() - 0.5
    const profile = defaultProfile(0.92 + 0.2 * rng())
    reshape(profile, 0.35 + 0.35 * rng(), 0.22 * belly, 0.16)
    reshape(profile, 0.95, 0.24 * lean, 0.1)
    const [atX, atZ] = onFloor(x, z)
    return {
      id, name: nameFor(world.seed * 17 + id * 104729, new Set(world.vessels.map((v) => v.name))), body: clay,
      x: atX, z: atZ,
      height: within(height ?? 1.7 + 0.5 * rng(), LIMITS.height, 2), profile,
      twist: 0, lean: 0, beats: 4, speed: 1, offset: 0, shift: 0, wet: 0.3, heat: 0.1, burn: 0, kindled: false,
      field: new Float32Array(FIELD_SIZE),
    }
  }

  const workshop: Workshop = {
    world,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    vessel: find,
    link: findLink,

    raise(x, z, clay, height) {
      if (world.vessels.length >= MAX_VESSELS) return null
      return step(() => add(mould(x, z, clay, height)))
    },
    lay(id, clay, from, to, options) {
      carve(id, (v) => lay(v, clay, place(from), place(to), options))
    },
    comb(id, clay, from, to, offsets, options) {
      const a = place(from)
      const b = place(to)
      step(() => {
        for (const o of offsets) {
          if (a.v + o < 0 || a.v + o > 1) continue
          carve(id, (v) => lay(v, clay, { u: a.u, v: a.v + o }, { u: b.u, v: unit(b.v + o) }, options))
        }
      })
    },
    rope(id, clay, v, pattern, options) {
      carve(id, (vessel) => rope(vessel.field, clay, unit(v, 0.5), pattern, options, aspectAt(vessel, v)))
    },
    chatter(id, clay, at, burst, options) {
      carve(id, (vessel) => chatter(vessel.field, clay, place(at), burst, options, aspectAt(vessel, at.v)))
    },
    imprint(id, clay, image) {
      carve(id, (vessel) => imprint(vessel.field, clay, image))
    },
    expose(id, col, cols, data) {
      const vessel = find(id)
      if (!vessel || cols < 1 || data.length < CLAYS * ROWS * cols) return
      grabs.delete(id)
      emit({ kind: 'field', id, dirty: expose(vessel.field, Math.floor(col), Math.floor(cols), data), passing: true })
    },

    smooth(id, at, radius, amount) {
      step(() => {
        carve(id, (v) => smooth(v.field, place(at), clamp(radius, 0.005, 0.5), amount, aspectAt(v, at.v)))
        adjust(id, (v) => void (v.wet = unit(v.wet + 0.02 * clamp(amount, 0, 1))))
      })
    },
    dampen(id, wet) {
      adjust(id, (v) => void (v.wet = unit(wet, v.wet)))
    },
    pour(from, to, amount) {
      return connect('water', from, to, (old) => ({
        amount: unit(amount ?? old?.amount ?? 0.6, 0.6), beats: 0, path: [], zone: 'mouth',
      }))
    },

    kindle(id, on) {
      adjust(id, (v) => void (v.kindled = on))
    },
    heat(id, heat) {
      adjust(id, (v) => void (v.heat = unit(heat, v.heat)))
    },
    setBurn(id, turns) {
      adjust(id, (v) => void (v.burn = Math.round(within(turns, LIMITS.burn, v.burn))))
    },
    trail(from, to, path) {
      const a = find(from)
      const b = find(to)
      if (!a || !b) return null
      return step(() => {
        const link = connect('fire', from, to, (old) => {
          const fitted = fitPath(a, b, path)
          return { amount: old?.amount ?? 1, beats: beatsOf(fitted), path: fitted, zone: 'foot' }
        })
        // A fire that never burns out never leaves: give the source a length once it has somewhere to go. In beats and
        // not in turns, or nothing would seem to happen for half a minute where the loop is a long one.
        if (link && a.burn === 0) workshop.setBurn(from, Math.max(1, Math.round(16 / a.beats)))
        return link
      })
    },

    spin(id, speed) {
      adjust(id, (v) => void (v.speed = within(speed, LIMITS.speed, v.speed)))
    },
    blow(from, to, zone: Zone, amount) {
      return connect('wind', from, to, (old) => ({
        amount: unit(amount ?? old?.amount ?? 0.5, 0.5), beats: 0, path: [], zone,
      }))
    },
    setTempo(bpm) {
      setWorld(() => void (world.bpm = within(bpm, LIMITS.bpm, world.bpm)))
    },

    scrape(id, at, radius, amount) {
      carve(id, (v) => scrape(v.field, place(at), clamp(radius, 0.005, 0.5), amount, aspectAt(v, at.v)))
    },
    cut(link) {
      step(() => removeLinks((l) => l.id === link))
    },
    sink(id) {
      const vessel = find(id)
      if (!vessel) return
      step(() => {
        removeLinks((l) => l.from === id || l.to === id)
        world.vessels = world.vessels.filter((v) => v !== vessel)
        grabs.delete(id)
        emit({ kind: 'vessel-removed', id })
      })
    },

    push(id, at, du, dv, radius) {
      if (!Number.isFinite(du) || !Number.isFinite(dv)) return
      carve(id, (v) => {
        const grab = grabs.get(id) ?? new Grab(v.field)
        if (depth > 1) grabs.set(id, grab)
        return grab.push(place(at), clamp(du, -0.5, 0.5), clamp(dv, -1, 1), clamp(radius, 0.02, 0.6), aspectAt(v, at.v))
      }, true)
    },
    fold(id, seed) {
      carve(id, (v) => fold(v.field, teethOf(v, world), seed ?? hash(world.seed, id, v.field)))
    },
    shatter(id, force, at, seed) {
      const vessel = find(id)
      if (!vessel) return null
      const hit = place(at ?? { u: 0.5, v: 0.4 })
      return step(() => {
        history.touching(vessel)
        grabs.delete(id)
        const { dirty, map, count } = shatter(
          vessel.field, hit, unit(force, 0.5), seed ?? hash(world.seed, id, vessel.field), ROWS / octaves(vessel.height),
        )
        history.changed(vessel, dirty)
        const info = { id, force: unit(force, 0.5), u: hit.u, v: hit.v, map, count }
        emit({ kind: 'shatter', info })
        emit({ kind: 'field', id, dirty })
        return info
      })
    },
    shape(id, v, dr, width) {
      if (Number.isFinite(dr)) adjust(id, (vessel) => reshape(vessel.profile, unit(v, 0.5), dr, width))
    },
    setProfile(id, radii) {
      if (radii.length >= 2 && radii.every(Number.isFinite)) adjust(id, (vessel) => vessel.profile.set(silhouette(radii)))
    },
    setTwist(id, twist) {
      adjust(id, (v) => void (v.twist = within(twist, LIMITS.twist, v.twist)))
    },
    setHeight(id, height) {
      adjust(id, (v) => void (v.height = within(height, LIMITS.height, v.height)))
    },
    setLean(id, lean) {
      adjust(id, (v) => void (v.lean = unit(lean, v.lean)))
    },
    setBeats(id, beats) {
      adjust(id, (v) => void (v.beats = tidyBeats(within(beats, LIMITS.beats, v.beats))))
      refit(id)
    },
    setOffset(id, turns) {
      adjust(id, (v) => void (v.offset = Number.isFinite(turns) ? turns - Math.floor(turns) : v.offset))
    },
    transpose(id, semitones) {
      adjust(id, (v) => void (v.shift = Math.round(within(semitones, LIMITS.shift, v.shift))))
    },
    move(id, x, z) {
      const vessel = find(id)
      if (!vessel || !Number.isFinite(x) || !Number.isFinite(z)) return
      step(() => {
        const [atX, atZ] = onFloor(x, z)
        const dx = atX - vessel.x
        const dz = atZ - vessel.z
        adjust(id, (v) => {
          v.x += dx
          v.z += dz
        })
        for (const link of world.links) {
          if (link.kind !== 'fire' || (link.from !== id && link.to !== id)) continue
          drag(link, link.from === id, link.to === id, dx, dz)
        }
        refit(id)
      })
    },
    merge(into, other) {
      const a = find(into)
      const b = find(other)
      if (!a || !b || a === b) return
      step(() => {
        carve(into, () => graft(a, b))
        adjust(into, (v) => {
          for (let i = 0; i < PROFILE_N; i++) v.profile[i] = clamp(Math.hypot(v.profile[i]!, b.profile[i]! * 0.55), 0.08, 1.6)
          v.wet = Math.max(v.wet, b.wet)
          v.heat = Math.max(v.heat, b.heat)
        })
        for (const link of [...world.links]) {
          if (link.from !== other && link.to !== other) continue
          const from = link.from === other ? into : link.from
          const to = link.to === other ? into : link.to
          const { kind, amount, zone } = link
          removeLinks((l) => l === link)
          if (from === to || world.links.some((l) => l.kind === kind && l.from === from && l.to === to)) continue
          if (kind === 'fire') workshop.trail(from, to)
          else if (kind === 'water') workshop.pour(from, to, amount)
          else workshop.blow(from, to, zone, amount)
        }
        workshop.sink(other)
      })
    },
    copy(id, x, z) {
      const source = find(id)
      if (!source || world.vessels.length >= MAX_VESSELS) return null
      return step(() => {
        const { id: own, name, x: atX, z: atZ } = mould(x, z, source.body, source.height)
        return add({ ...source, id: own, name, x: atX, z: atZ, profile: source.profile.slice(), field: source.field.slice() })
      })
    },
    tear(id, at, radius, x, z) {
      const source = find(id)
      if (!source || world.vessels.length >= MAX_VESSELS) return null
      const grip = place(at)
      const r = clamp(radius, 0.04, 0.5)
      const aspect = aspectAt(source, grip.v)
      return step(() => {
        const low = clamp(grip.v - r, 0, 1)
        const span = octaves(source.height) * 2 * r
        const piece = mould(x, z, source.body, span / 3.5)
        piece.shift = Math.round(source.shift + 12 * octaves(source.height) * low)
        const turns = Math.min(1, (2 * r * ROWS * aspect) / 1024)
        piece.beats = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32].find((b) => b >= source.beats * turns * 0.75) ?? 32
        piece.wet = source.wet
        piece.heat = source.heat
        piece.kindled = source.kindled
        graft(piece, source, gripWeight(grip, r, aspect))
        add(piece)
        carve(id, (v) => {
          const distance = gripDistance(grip, r, aspect)
          return scrapeWhere(v.field, (u, h) => distance(u, h) < 1)
        })
        return piece
      })
    },
    rename(id, name) {
      adjust(id, (v) => void (v.name = name.trim().slice(0, 12) || v.name))
    },
    setLinkAmount(id, amount) {
      const link = findLink(id)
      if (!link) return
      step(() => {
        link.amount = unit(amount, link.amount)
        emit({ kind: 'link', id })
      })
    },

    tune(scale, root) {
      setWorld(() => {
        world.scale = scaleSpec(scale).id
        if (root !== undefined && Number.isFinite(root)) world.root = ((Math.round(root) % 12) + 12) % 12
      })
    },
    setSpace(space) {
      setWorld(() => void (world.space = unit(space, world.space)))
    },
    setDusk(dusk) {
      setWorld(() => void (world.dusk = dusk === null ? null : unit(dusk, 0)))
    },
    retitle(title) {
      setWorld(() => void (world.title = title.trim().slice(0, 60)))
    },

    begin() {
      depth++
      history.begin()
    },
    commit() {
      if (depth === 0) return false
      const made = history.commit()
      if (--depth === 0) grabs.clear()
      return made
    },
    undo() {
      return travel(history.undo())
    },
    redo() {
      return travel(history.redo())
    },
    load(next) {
      history.clear()
      grabs.clear()
      depth = 0
      Object.assign(world, next)
      emit({ kind: 'reset' })
    },
  }

  function travel(changes: Change[] | null): boolean {
    if (!changes) return false
    changes.forEach(emit)
    return true
  }

  /** Trails follow the wheels they end at, and their length is their duration. */
  function refit(id: number): void {
    for (const link of world.links) {
      if (link.kind !== 'fire' || (link.from !== id && link.to !== id)) continue
      const a = find(link.from)
      const b = find(link.to)
      if (!a || !b) continue
      link.path = fitPath(a, b, link.from === link.to ? undefined : link.path)
      link.beats = beatsOf(link.path)
      emit({ kind: 'link', id: link.id })
    }
  }

  return workshop
}

function drag(link: Link, start: boolean, end: boolean, dx: number, dz: number): void {
  const n = link.path.length / 2
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0
    const w = (start ? 1 - t : 0) + (end ? t : 0)
    link.path[2 * i]! += dx * w
    link.path[2 * i + 1]! += dz * w
  }
}

function pathLength(path: readonly number[]): number {
  let sum = 0
  for (let i = 2; i + 1 < path.length; i += 2) sum += Math.hypot(path[i]! - path[i - 2]!, path[i + 1]! - path[i - 1]!)
  return sum
}
const beatsOf = (path: readonly number[]): number => clamp(Math.round(pathLength(path) / UNITS_PER_BEAT), 1, 256)

/** A groove from wheel to wheel: whatever was drawn, minus the parts that lie on the wheels themselves. */
export function fitPath(a: Vessel, b: Vessel, drawn?: readonly number[]): number[] {
  const ra = wheelRadius(a.beats)
  const rb = wheelRadius(b.beats)
  if (a === b) {
    const loop: number[] = []
    const reach = ra + 0.42
    for (let i = 0; i <= 16; i++) {
      const t = (i / 16) * Math.PI * 2
      loop.push(a.x + reach + 0.42 * -Math.cos(t), a.z + 0.42 * Math.sin(t))
    }
    return loop
  }
  const points: [number, number][] = []
  for (let i = 0; drawn && i + 1 < drawn.length && points.length < 256; i += 2) {
    const x = drawn[i]!
    const z = drawn[i + 1]!
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue
    if (Math.hypot(x - a.x, z - a.z) <= ra || Math.hypot(x - b.x, z - b.z) <= rb) continue
    points.push(onFloor(x, z))
  }
  const dx = b.x - a.x
  const dz = b.z - a.z
  const distance = Math.hypot(dx, dz) || 1
  if (points.length === 0 && !drawn) {
    // Bends a little, always to the same side, so that a pair of trails between two vessels forms a loop.
    const bend = Math.min(0.9, distance * 0.18)
    for (let i = 1; i < 12; i++) {
      const t = i / 12
      const s = Math.sin(t * Math.PI) * bend
      points.push([a.x + dx * t - (dz / distance) * s, a.z + dz * t + (dx / distance) * s])
    }
    const clear = points.filter(([x, z]) => Math.hypot(x - a.x, z - a.z) > ra && Math.hypot(x - b.x, z - b.z) > rb)
    points.splice(0, points.length, ...clear)
  }
  const first = points[0] ?? [b.x, b.z]
  const last = points[points.length - 1] ?? [a.x, a.z]
  return [onWheel(a, ra, first), ...points, onWheel(b, rb, last)].flat()
}

function onWheel(v: Vessel, radius: number, towards: readonly [number, number]): [number, number] {
  const dx = towards[0] - v.x
  const dz = towards[1] - v.z
  const d = Math.hypot(dx, dz) || 1
  return [v.x + (dx / d) * radius, v.z + (dz / d) * radius]
}

function scrapeWhere(field: Float32Array, inside: (u: number, h: number) => boolean): Dirty {
  const cells = field.length / (8 * ROWS)
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < cells; c++)
      if (inside(c / cells, (r + 0.5) / ROWS)) for (let l = 0; l < 8; l++) field[(l * ROWS + r) * cells + c] = 0
  return wholeWall()
}

/** Different every time the relief is different, and the same whenever it is the same. */
function hash(seed: number, id: number, field: Float32Array): number {
  let h = (seed ^ (id * 0x9e3779b1)) >>> 0
  for (let i = 0; i < field.length; i += 97) h = Math.imul(h ^ Math.round(field[i]! * 1023), 0x01000193) >>> 0
  return h
}
