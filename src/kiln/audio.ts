import type { Engine } from '../audio/engine.ts'
import { mirror } from '../audio/messages.ts'
import { toWav } from '../audio/wav.ts'
import { FIELD_SIZE, type World } from '../core/contract.ts'
import { type Length, RATE } from './length.ts'
import { Performer } from './perform.ts'
import type { Note } from './worker.ts'
import { type Entry, crc32, zip } from './zip.ts'

export interface Score {
  world: World
  length: Length
}

type Stereo = [left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>]

const HEAD = 44

/** The head of a WAV whose samples are still to come. */
function headOf(samples: number): Uint8Array<ArrayBuffer> {
  const head = toWav(new Float32Array(0), new Float32Array(0), RATE)
  const v = new DataView(head.buffer)
  v.setUint32(4, HEAD - 8 + samples * 6, true)
  v.setUint32(40, samples * 6, true)
  return head
}
const bodyOf = ([left, right]: Stereo): Uint8Array<ArrayBuffer> => toWav(left, right, RATE).subarray(HEAD)

export function bakeWav({ world, length }: Score, note: Note): Blob {
  const performer = new Performer(world, length)
  const parts: Blob[] = [new Blob([headOf(performer.samples)])]
  for (let at = 0; at < performer.samples; at += RATE) {
    const { left, right } = performer.play(RATE)
    // As a blob the finished second leaves the memory of the script.
    parts.push(new Blob([bodyOf([left, right])]))
    note(Math.min(1, (at + RATE) / performer.samples))
  }
  return new Blob(parts, { type: 'audio/wav' })
}

// ---------------------------------------------------------------------------------------------------------------------
// One vessel at a time
// ---------------------------------------------------------------------------------------------------------------------

/** Where the sound of everybody else goes: a pot without teeth swallows what is poured into it. */
const DRAIN = -1
/** Low enough that no single vessel ever reaches the limiter. Taken out again afterwards. */
const HUSHED = 0.1

/**
 * Every vessel gets an engine to itself in which all the others play as well, but unheard: what they pour into it and
 * how they blow at it is part of its sound. Its part contains its own share of the room.
 *
 * The master is the difficulty: it leans on all of them together, so the parts would not add up if each had a master
 * of its own. Parts without any master were rejected too, their sum would be another mix than the one the player
 * knows. So the gain the master rode in the finished piece is read off by comparing the piece with the sum of the bare
 * parts, and the same ride is given to every part: put on top of each other they are the finished piece again, and any
 * of them can be left out without the others starting to pump.
 */
export class Stems {
  readonly samples: number
  private readonly full: Performer
  private readonly solos: Performer[]
  private last = 0

  constructor(world: World, length: Length) {
    this.full = new Performer(world, length)
    this.samples = this.full.samples
    this.solos = world.vessels.map(({ id }) => new Performer(around(world, id), length, 0, (engine) => isolate(engine, world, id)))
  }

  play(samples: number): { full: Stereo; parts: Stereo[] } {
    const { left, right } = this.full.play(samples)
    const parts = this.solos.map((solo): Stereo => {
      const p = solo.play(samples)
      return [p.left, p.right]
    })
    const n = left.length
    const sum: Stereo = [new Float32Array(n), new Float32Array(n)]
    for (const p of parts) for (const c of [0, 1] as const) for (let i = 0; i < n; i++) sum[c][i]! += p[c][i]!
    const ride = rideOf(sum, [left, right], this.last || null)
    this.last = ride[n - 1] ?? this.last
    for (const p of parts) for (const c of [0, 1] as const) for (let i = 0; i < n; i++) p[c][i]! *= ride[i]!
    return { full: [left, right], parts }
  }
}

/** The same piece, with everybody mute who cannot be heard through this vessel anyway. The fire still needs them. */
function around(world: World, id: number): World {
  const heard = new Set([id])
  for (let grown = true; grown;) {
    grown = false
    for (const l of world.links) if (l.kind !== 'fire' && heard.has(l.to) && !heard.has(l.from)) grown = heard.add(l.from) !== null
  }
  const blank = new Float32Array(FIELD_SIZE)
  return { ...world, vessels: world.vessels.map((v) => (heard.has(v.id) ? v : { ...v, field: blank })) }
}

function isolate(engine: Engine, world: World, id: number): void {
  const [spec] = mirror({ ...world, vessels: world.vessels.slice(0, 1), links: [] }).flatMap((m) => (m.kind === 'pot' ? [m.spec] : []))
  engine.post({ kind: 'pot', id: DRAIN, spec: { ...spec!, wheel: { ...spec!.wheel, kindled: false } } })
  world.vessels.filter((v) => v.id !== id).forEach((v, i) =>
    engine.post({ kind: 'link', link: { id: -1 - i, kind: 'water', from: v.id, to: DRAIN, amount: 1, beats: 0, path: [], zone: 'mouth' } }))
  engine.master.leaning = false
  engine.master.volume = HUSHED
}

/** The master moves its gain in straight lines of this many samples. */
const PART = 16
/** Decides only where there is nothing to compare: there the line runs straight on. */
const STIFF = 1e-8

/**
 * The gain that turns `bare` into `finished`, as a line with a bend every PART samples: least squares, which comes down
 * to one tridiagonal system. A division sample by sample would explode wherever the wave crosses zero.
 * `from` is where the stretch before has ended, if there was one.
 */
export function rideOf(bare: Stereo, finished: Stereo, from: number | null): Float32Array {
  const n = bare[0].length
  const parts = Math.ceil(n / PART)
  const [main, beside, right] = [new Float64Array(parts + 1), new Float64Array(parts + 1), new Float64Array(parts + 1)]
  for (let p = 0; p < parts; p++) {
    main[p]! += STIFF
    main[p + 1]! += STIFF
    beside[p]! -= STIFF
    for (let i = p * PART; i < Math.min(n, (p + 1) * PART); i++) {
      const t = (i - p * PART + 1) / PART
      for (const c of [0, 1] as const) {
        const [x, y] = [bare[c][i]!, finished[c][i]!]
        main[p]! += x * x * (1 - t) * (1 - t)
        beside[p]! += x * x * t * (1 - t)
        main[p + 1]! += x * x * t * t
        right[p]! += x * y * (1 - t)
        right[p + 1]! += x * y * t
      }
    }
  }
  // Silence says nothing about the gain; anywhere near a sensible value will do.
  main[0]! += STIFF
  right[0]! += STIFF * (from ?? HUSHED)
  if (from !== null) {
    main[0]! += 1e6
    right[0]! += 1e6 * from
  }
  for (let p = 1; p <= parts; p++) {
    const m = beside[p - 1]! / main[p - 1]!
    main[p]! -= m * beside[p - 1]!
    right[p]! -= m * right[p - 1]!
  }
  const h = right
  h[parts]! /= main[parts]!
  for (let p = parts - 1; p >= 0; p--) h[p] = (h[p]! - beside[p]! * h[p + 1]!) / main[p]!
  const ride = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = Math.floor(i / PART)
    ride[i] = h[p]! + ((h[p + 1]! - h[p]!) * (i - p * PART + 1)) / PART
  }
  return ride
}

/** All parts in one archive, named after their vessels. */
export function bakeStems({ world, length }: Score, note: Note): Blob {
  const stems = new Stems(world, length)
  const head = headOf(stems.samples)
  const files = world.vessels.map((v, i) => ({
    name: `${String(i + 1).padStart(2, '0')} ${(v.name || '器').replace(/[\\/:*?"<>|]/g, '_')}.wav`, parts: [new Blob([head])], crc: crc32(head),
  }))
  for (let at = 0; at < stems.samples; at += RATE) {
    stems.play(RATE).parts.forEach((part, i) => {
      const body = bodyOf(part)
      files[i]!.crc = crc32(body, files[i]!.crc)
      files[i]!.parts.push(new Blob([body]))
    })
    note(Math.min(1, (at + RATE) / stems.samples))
  }
  return zip(files.map(({ name, parts, crc }): Entry => ({ name, crc, content: new Blob(parts) })))
}
