import { CLAY_SPECS, type ClayId, type World } from '../core/contract.ts'
import { clamp } from '../core/math.ts'
import { scaleSpec } from '../core/pitch.ts'
import type { Note } from './notes.ts'

/** Ticks per beat. */
const FINE = 960
/** What a player without instruments of its own takes for each clay: bells, voices, bass strings, drums, breath, a sawtooth. */
const PROGRAMS: Record<ClayId, number> = { 0: 14, 1: 52, 2: 43, 3: 117, 4: 121, 5: 81 }
const DRUMS = 9
/** Semitones a pitch bend reaches, as every instrument that takes a channel per note assumes. */
const REACH = 48

interface Event {
  at: number
  /** At the same moment what ends comes before what is set, and that before what begins. */
  rank: number
  data: readonly number[]
}

/**
 * The piece as a standard MIDI file: one track for every clay of every vessel. Where the scale lies between the keys,
 * each note gets a channel of its own and is bent to its pitch (MPE); rounding to the keys would have made every one
 * of these scales sound like a piano that is out of tune.
 */
export function midiFile(world: World, notes: readonly Note[]): Uint8Array<ArrayBuffer> {
  const { cents, period } = scaleSpec(world.scale)
  const onKeys = cents.length > 0 && period % 100 === 0 && cents.every((c) => c % 100 === 0)
  const head: Event[] = [
    { at: 0, rank: 0, data: named(3, world.title || 'GuRaph') },
    { at: 0, rank: 0, data: [0xff, 0x51, 3, ...bytes(Math.round(60e6 / world.bpm), 3)] },
    { at: 0, rank: 0, data: [0xff, 0x58, 4, 4, 2, 24, 8] },
  ]
  const tracks = [chunk(head)]
  for (const v of world.vessels)
    for (const { id, name } of CLAY_SPECS) {
      const own = notes.filter((n) => n.vessel === v.id && n.clay === id)
      if (own.length === 0) continue
      const channel = onKeys ? (tracks.length - 1) % 15 : 0
      const seat = channel >= DRUMS ? channel + 1 : channel
      // Lower than what is heard here at the sides: a player puts its own room around it.
      const pan = Math.round(64 + 63 * 0.78 * clamp(v.x / 5.5, -1, 1))
      const start: Event[] = [
        { at: 0, rank: 0, data: named(3, `${v.name} ${name}`) },
        ...(onKeys ? [] : zone()),
        { at: 0, rank: 1, data: [0xc0 | seat, PROGRAMS[id]] },
        { at: 0, rank: 1, data: [0xb0 | seat, 10, pan] },
      ]
      tracks.push(chunk([...start, ...(onKeys ? plain(own, seat) : bent(own))]))
    }
  const file = new Uint8Array(14 + tracks.reduce((sum, t) => sum + t.length, 0))
  file.set([...letters('MThd'), ...bytes(6, 4), ...bytes(1, 2), ...bytes(tracks.length, 2), ...bytes(FINE, 2)])
  let at = 14
  for (const t of tracks) {
    file.set(t, at)
    at += t.length
  }
  return file
}

const keyOf = (hz: number): number => 69 + 12 * Math.log2(hz / 440)
/** Loudness goes with the square of what a key calls its force. */
const forceOf = (force: number): number => clamp(Math.round(127 * Math.sqrt(force)), 1, 127)
const span = ({ from, to }: Note): [number, number] => {
  const at = Math.round(from * FINE)
  return [at, Math.max(at + 1, Math.round(to * FINE))]
}

const plain = (notes: readonly Note[], channel: number): Event[] => notes.flatMap((n) => {
  const [on, off] = span(n)
  const key = clamp(Math.round(keyOf(n.hz)), 0, 127)
  return [{ at: on, rank: 2, data: [0x90 | channel, key, forceOf(n.force)] }, { at: off, rank: 0, data: [0x80 | channel, key, 64] }]
})

function bent(notes: readonly Note[]): Event[] {
  // The channel that has been silent for longest is taken next: what still rings on it would be bent along.
  const free = new Float64Array(16).fill(-1)
  // It belongs to the zone as well, but whoever has never heard of zones plays drums on it.
  free[DRUMS] = Infinity
  return notes.flatMap((n) => {
    const [on, off] = span(n)
    let channel = 1
    for (let c = 2; c < 16; c++) if (free[c]! < free[channel]!) channel = c
    // More at once than there are channels. Cutting short one that still sounds would be heard, one more that is missing is not.
    if (free[channel]! > on) return []
    free[channel] = off
    const key = clamp(Math.round(keyOf(n.hz)), 0, 127)
    const bend = clamp(Math.round(8192 + ((keyOf(n.hz) - key) / REACH) * 8192), 0, 16383)
    return [
      { at: on, rank: 1, data: [0xe0 | channel, bend & 127, bend >> 7] },
      { at: on, rank: 2, data: [0x90 | channel, key, forceOf(n.force)] },
      { at: off, rank: 0, data: [0x80 | channel, key, 64] },
    ]
  })
}

/** Says that the other fifteen channels belong to the first, one per note, and how far each can be bent. */
const zone = (): Event[] => [
  ...[[101, 0], [100, 6], [6, 15]].map(([k, x]) => ({ at: 0, rank: 0, data: [0xb0, k!, x!] })),
  ...Array.from({ length: 15 }, (_, i) => [[101, 0], [100, 0], [6, REACH], [38, 0]].map(([k, x]) => ({ at: 0, rank: 0, data: [0xb1 + i, k!, x!] }))).flat(),
]

function chunk(events: readonly Event[]): Uint8Array {
  const out: number[] = []
  let last = 0
  for (const { at, data } of events.toSorted((a, b) => a.at - b.at || a.rank - b.rank)) {
    out.push(...varying(at - last), ...data)
    last = at
  }
  out.push(0, 0xff, 0x2f, 0)
  return Uint8Array.from([...letters('MTrk'), ...bytes(out.length, 4), ...out])
}

const letters = (word: string): number[] => Array.from(word, (c) => c.charCodeAt(0))
const bytes = (x: number, n: number): number[] => Array.from({ length: n }, (_, i) => (x >>> (8 * (n - 1 - i))) & 255)
function named(kind: number, words: string): number[] {
  const text = new TextEncoder().encode(words)
  return [0xff, kind, ...varying(text.length), ...text]
}
/** Seven bits at a time, all but the last with the eighth set. */
function varying(x: number): number[] {
  const out = [x & 127]
  for (let rest = x >>> 7; rest > 0; rest >>>= 7) out.unshift((rest & 127) | 128)
  return out
}
