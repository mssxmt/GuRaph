import {
  COLS, FIELD_SIZE, LAYERS, type Link, type LinkKind, MAX_LINKS, MAX_VESSELS, PROFILE_N, ROWS, type Vessel, type World, type Zone,
} from './contract.ts'
import { clamp } from './math.ts'
import { scaleSpec } from './pitch.ts'
import { LIMITS, onFloor, tidyBeats } from './workshop.ts'

const FORMAT = 'guraph'
const PLANE = ROWS * COLS

/** Relief that has been packed before and has not changed since, plane by plane. Whoever keeps one has to tell it what changes. */
export class Packed {
  private readonly walls = new WeakMap<Float32Array, (Promise<string> | null | undefined)[]>()

  planes(field: Float32Array): (Promise<string> | null | undefined)[] {
    let planes = this.walls.get(field)
    if (!planes) this.walls.set(field, (planes = Array(LAYERS).fill(undefined)))
    return planes
  }

  /** A bit for every layer that is not what it was. */
  forget(field: Float32Array, layers: number): void {
    const planes = this.walls.get(field)
    if (planes) for (let l = 0; l < LAYERS; l++) if (layers & (1 << l)) planes[l] = undefined
  }
}

/** World as text: everything small as JSON, relief as deflated bytes. One step of 1/255 is far below hearing. */
export async function packWorld(world: World, known = new Packed()): Promise<string> {
  const { vessels, ...rest } = world
  // Everything is read before anything is waited for, so that what comes out is the world of one single moment.
  const small = JSON.stringify({ format: FORMAT, world: { ...rest, vessels: vessels.map(({ field: _, profile, ...v }) => ({ ...v, profile: Array.from(profile, (r) => Math.round(r * 1e4) / 1e4), layers: {} })) } })
  const walls = vessels.map(({ field }) => {
    const planes = known.planes(field)
    for (let l = 0; l < LAYERS; l++) if (planes[l] === undefined) planes[l] = pressed(field, l)
    return planes.slice()
  })
  const file = JSON.parse(small) as { world: { vessels: { layers: Record<string, string> }[] } }
  for (const [i, planes] of walls.entries())
    for (const [l, plane] of planes.entries()) if (plane) file.world.vessels[i]!.layers[l] = await plane
  return JSON.stringify(file)
}

/** One plane as text, or null when there is nothing on it. */
function pressed(field: Float32Array, layer: number): Promise<string> | null {
  const bytes = new Uint8Array(PLANE)
  let any = 0
  for (let i = 0, from = layer * PLANE; i < PLANE; i++) any |= bytes[i] = clamp(field[from + i]!, 0, 1) * 255 + 0.5
  return any ? pipe(bytes, new CompressionStream('deflate-raw')).then(toBase64) : null
}

export async function unpackWorld(text: string): Promise<World> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('読めないファイルです（GuRaph の形式ではありません）')
  }
  const outer = record(data)
  if (outer?.format !== FORMAT) throw new Error('GuRaph のファイルではありません')
  const w = record(outer.world)
  if (!w) throw new Error('中身がありません')
  if (w.version !== 1) throw new Error(`この版では開けない形式です（version ${String(w.version)}）`)
  if (!Array.isArray(w.vessels) || !Array.isArray(w.links)) throw new Error('器か縁の一覧が壊れています')

  const vessels = await Promise.all(w.vessels.slice(0, MAX_VESSELS).map((v, i) => vesselFrom(record(v), i)))
  const ids = new Set(vessels.map((v) => v.id))
  if (ids.size !== vessels.length) throw new Error('器の番号が重なっています')
  const links = w.links.slice(0, MAX_LINKS).flatMap((l, i) => linkFrom(record(l), i, ids))
  return {
    version: 1,
    seed: num(w.seed, 0, 2 ** 32, 1),
    title: typeof w.title === 'string' ? w.title.slice(0, 60) : '',
    bpm: num(w.bpm, ...LIMITS.bpm, 96),
    scale: scaleSpec(w.scale as never).id,
    root: Math.round(num(w.root, 0, 11, 0)),
    space: num(w.space, 0, 1, 0.5),
    dusk: w.dusk === null || w.dusk === undefined ? null : num(w.dusk, 0, 1, 0),
    vessels,
    links,
  }
}

async function vesselFrom(v: Record<string, unknown> | null, i: number): Promise<Vessel> {
  if (!v) throw new Error(`${i + 1} 個目の器が壊れています`)
  const field = new Float32Array(FIELD_SIZE)
  for (const [key, value] of Object.entries(record(v.layers) ?? {})) {
    const l = Number(key)
    if (!Number.isInteger(l) || l < 0 || l >= LAYERS || typeof value !== 'string') throw new Error(`${i + 1} 個目の器の面が壊れています`)
    let bytes: Uint8Array
    try {
      bytes = await pipe(fromBase64(value), new DecompressionStream('deflate-raw'), PLANE)
    } catch {
      throw new Error(`${i + 1} 個目の器の面を復元できません`)
    }
    if (bytes.length !== PLANE) throw new Error(`${i + 1} 個目の器の面の大きさが違います`)
    for (let k = 0; k < PLANE; k++) field[l * PLANE + k] = bytes[k]! / 255
  }
  const profile = new Float32Array(PROFILE_N)
  const radii = Array.isArray(v.profile) ? v.profile : []
  for (let k = 0; k < PROFILE_N; k++) profile[k] = num(radii[k], 0.02, 1.6, 0.6)
  const [x, z] = onFloor(Number(v.x), Number(v.z))
  return {
    id: Math.max(1, Math.round(num(v.id, 1, 1e9, i + 1))),
    name: typeof v.name === 'string' ? v.name.slice(0, 12) : '無銘',
    body: Math.round(num(v.body, 0, 5, 0)) as Vessel['body'],
    x, z,
    height: num(v.height, ...LIMITS.height, 2), profile,
    twist: num(v.twist, ...LIMITS.twist, 0), lean: num(v.lean, 0, 1, 0), beats: tidyBeats(num(v.beats, ...LIMITS.beats, 4)),
    speed: num(v.speed, ...LIMITS.speed, 1), offset: num(v.offset, 0, 1, 0), shift: Math.round(num(v.shift, ...LIMITS.shift, 0)),
    wet: num(v.wet, 0, 1, 0.3), heat: num(v.heat, 0, 1, 0.1), burn: Math.round(num(v.burn, ...LIMITS.burn, 0)),
    kindled: v.kindled === true, field,
  }
}

const KINDS: readonly LinkKind[] = ['fire', 'water', 'wind']
const ZONES: readonly Zone[] = ['mouth', 'rim', 'body', 'foot']

function linkFrom(l: Record<string, unknown> | null, i: number, ids: ReadonlySet<number>): Link[] {
  const kind = KINDS.find((k) => k === l?.kind)
  const from = Number(l?.from)
  const to = Number(l?.to)
  if (!l || !kind || !ids.has(from) || !ids.has(to) || (from === to && kind !== 'fire')) return []
  const drawn = Array.isArray(l.path) ? l.path.slice(0, 1024).map(Number) : []
  const path: number[] = []
  for (let k = 0; k + 1 < drawn.length; k += 2) path.push(...onFloor(drawn[k]!, drawn[k + 1]!))
  return [{
    id: Math.max(1, Math.round(num(l.id, 1, 1e9, i + 1))), kind, from, to,
    amount: num(l.amount, 0, 1, 0.5), beats: num(l.beats, 0, 256, 1), path,
    zone: ZONES.find((z) => z === l.zone) ?? 'body',
  }]
}

const record = (x: unknown): Record<string, unknown> | null =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null
const num = (x: unknown, lo: number, hi: number, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : fallback

async function pipe(bytes: Uint8Array, stream: GenericTransformStream, limit = Infinity): Promise<Uint8Array> {
  const reader = (new Blob([bytes as BlobPart]).stream().pipeThrough(stream) as ReadableStream<Uint8Array>).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    // A few bytes can inflate to gigabytes; a plane never does.
    if (size > limit) {
      await reader.cancel()
      throw new Error('too large')
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

function fromBase64(text: string): Uint8Array {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}
