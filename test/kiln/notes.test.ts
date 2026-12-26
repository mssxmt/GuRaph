import { describe, expect, test } from 'vitest'
import { CLAY_SPECS, type Link, type Vessel, type World } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { createWorkshop } from '../../src/core/workshop.ts'
import { midiFile } from '../../src/kiln/midi.ts'
import { type Note, notesOf } from '../../src/kiln/notes.ts'

const vessel = (id: number, over: Partial<Vessel> = {}): Vessel => ({ ...bareVessel(id, `器${id}`, 0, 0, 1), beats: 4, height: 2, ...over })
const room = (vessels: Vessel[], links: Link[] = [], over: Partial<World> = {}): World => ({
  version: 1, seed: 3, title: '試し', bpm: 120, scale: 'ritsu', root: 2, space: 0.5, dusk: null, vessels, links, ...over,
})
/** With what the player would have laid on the walls. */
function written(world: World, write: (lay: (id: number, clay: 0 | 1 | 2 | 3 | 4 | 5, from: [u: number, tooth: number], to?: [u: number, tooth: number]) => void) => void): World {
  const workshop = createWorkshop()
  workshop.load(world)
  write((id, clay, from, to = from) => {
    const { v } = teethOf(workshop.vessel(id)!, workshop.world)
    workshop.lay(id, clay, { u: from[0], v: v[from[1]]! }, { u: to[0], v: v[to[1]]! }, { amount: 0.9 })
  })
  return workshop.world
}
const begins = (notes: readonly Note[]): number[] => notes.map((n) => Math.round(n.from * 50) / 50)

describe('a wall, written down', () => {
  test('a mark is a note where it stands in the loop, again in every turn', () => {
    const world = written(room([vessel(1)]), (lay) => {
      lay(1, 0, [0, 6])
      lay(1, 0, [0.25, 8])
      lay(1, 0, [0.75, 10])
    })
    const notes = notesOf(world, 8)
    begins(notes).forEach((at, i) => expect(at).toBeCloseTo([0, 1, 3, 4, 5, 7][i]!, 1))
    expect(notes).toHaveLength(6)
    const { hz } = teethOf(world.vessels[0]!, world)
    expect(notes.slice(0, 3).map((n) => n.hz)).toEqual([6, 8, 10].map((k) => hz[k]))
    for (const n of notes) {
      expect(n.to).toBeGreaterThan(n.from)
      expect(n.to).toBeLessThan(n.from + 1)
      expect(n.force).toBeGreaterThan(0.3)
    }
  })

  test('a ring around the wall is one long note for as long as the fire lasts', () => {
    const world = written(room([vessel(1, { burn: 2 })]), (lay) => lay(1, 1, [0, 7], [1, 7]))
    const notes = notesOf(world, 20)
    expect(notes).toHaveLength(1)
    expect(notes[0]!.from).toBeLessThan(0.3)
    expect(notes[0]!.to).toBeCloseTo(8, 1)
  })

  test('nothing lasts longer than the fire', () => {
    const world = written(room([vessel(1, { burn: 1 })]), (lay) => lay(1, 1, [0.9, 7], [1.2, 7]))
    for (const n of notesOf(world, 20)) expect(n.to).toBeLessThanOrEqual(4.01)
  })

  test('the fire takes the notes from vessel to vessel', () => {
    const fire: Link = { id: 1, kind: 'fire', from: 1, to: 2, amount: 1, beats: 2, path: [], zone: 'foot' }
    const world = written(room([vessel(1, { burn: 1 }), vessel(2, { burn: 1, kindled: false })], [fire]), (lay) => {
      lay(1, 0, [0.5, 6])
      lay(2, 3, [0.5, 6])
    })
    const notes = notesOf(world, 20)
    expect(notes.map((n) => [n.vessel, n.clay])).toEqual([[1, 0], [2, 3]])
    expect(notes[0]!.from).toBeCloseTo(2, 1)
    expect(notes[1]!.from).toBeCloseTo(4 + 2 + 2, 1)
  })

  test('a twist takes a chord apart', () => {
    const chord = (twist: number): Note[] => notesOf(written(room([vessel(1, { twist })]), (lay) => [4, 8, 12, 16].forEach((k) => lay(1, 0, [0.5, k]))), 4)
    const spread = (notes: readonly Note[]): number => Math.max(...notes.map((n) => n.from)) - Math.min(...notes.map((n) => n.from))
    expect(chord(0)).toHaveLength(4)
    expect(spread(chord(0))).toBeLessThan(0.05)
    expect(spread(chord(0.3))).toBeGreaterThan(0.3)
  })

  test('no pitch of a clay sounds twice at once', () => {
    const world = written(room([vessel(1)]), (lay) => {
      for (let i = 0; i < 16; i++) lay(1, 3, [i / 16, 5])
    })
    const notes = notesOf(world, 8)
    expect(notes.length).toBeGreaterThanOrEqual(31)
    for (const [i, n] of notes.slice(1).entries()) expect(n.from).toBeGreaterThanOrEqual(notes[i]!.to - 1e-9)
  })
})

/** Reads a file back: tracks of events, times in ticks. */
function read(bytes: Uint8Array): { division: number; tracks: { at: number; data: number[] }[][] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4))
  expect(word(0)).toBe('MThd')
  expect(view.getUint16(8)).toBe(1)
  const tracks: { at: number; data: number[] }[][] = []
  let at = 8 + view.getUint32(4)
  for (let n = 0; n < view.getUint16(10); n++) {
    expect(word(at)).toBe('MTrk')
    const end = at + 8 + view.getUint32(at + 4)
    let i = at + 8
    let time = 0
    const events: { at: number; data: number[] }[] = []
    const long = (): number => {
      let x = 0
      for (;;) {
        const b = bytes[i++]!
        x = x * 128 + (b & 127)
        if (b < 128) return x
      }
    }
    while (i < end) {
      time += long()
      const from = i
      const status = bytes[i++]!
      if (status === 0xff) {
        i++
        const size = long()
        i += size
      } else i += (status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 1 : 2
      events.push({ at: time, data: [...bytes.subarray(from, i)] })
    }
    expect(i).toBe(end)
    expect(events.at(-1)!.data).toEqual([0xff, 0x2f, 0])
    tracks.push(events)
    at = end
  }
  expect(at).toBe(bytes.length)
  return { division: view.getUint16(12), tracks }
}
const text = (data: number[]): string => new TextDecoder().decode(Uint8Array.from(data.slice(3)))

describe('the file', () => {
  const world = written(room([vessel(1, { name: '息', x: -3 }), vessel(2, { name: '骨', x: 3 })]), (lay) => {
    lay(1, 1, [0.25, 7])
    lay(2, 3, [0.5, 3])
    lay(2, 0, [0.75, 12])
  })

  test('has a track for every sound a vessel is made of, under its name', () => {
    const { tracks } = read(midiFile(world, notesOf(world, 4)))
    expect(tracks.slice(1).map((t) => text(t.find((e) => e.data[1] === 3)!.data))).toEqual(['息 HALO', '骨 GLASS', '骨 ONYX'])
  })

  test('keeps tempo, beat, pitch and force, and lets go of every note', () => {
    const { division, tracks } = read(midiFile(world, notesOf(world, 4)))
    expect(tracks[0]!.find((e) => e.data[1] === 0x51)!.data.slice(3)).toEqual([0x07, 0xa1, 0x20])
    const notes = tracks.slice(1).map((t) => t.filter((e) => (e.data[0]! & 0xf0) === 0x90))
    expect(notes.map((n) => n.length)).toEqual([1, 1, 1])
    expect(notes[1]![0]!.at / division).toBeCloseTo(3, 1)
    const { hz } = teethOf(world.vessels[1]!, world)
    expect(notes[1]![0]!.data[1]).toBe(Math.round(69 + 12 * Math.log2(hz[12]! / 440)))
    expect(notes[1]![0]!.data[2]).toBeGreaterThan(60)
    for (const t of tracks) {
      const down = new Set<string>()
      for (const { data: [status, key] } of t) {
        if ((status! & 0xf0) === 0x90) down.add(`${status! & 15} ${key}`)
        if ((status! & 0xf0) === 0x80) expect(down.delete(`${status! & 15} ${key}`)).toBe(true)
      }
      expect(down.size).toBe(0)
    }
  })

  test('stands where the vessel stands', () => {
    const pans = read(midiFile(world, notesOf(world, 4))).tracks.slice(1).map((t) => t.find((e) => (e.data[0]! & 0xf0) === 0xb0 && e.data[1] === 10)!.data[2]!)
    expect(pans[0]).toBeLessThan(50)
    expect(pans[1]).toBeGreaterThan(78)
  })

  test.each(['ritsu', 'slendro'] as const)('nothing in it is on the channel that players keep for drums, in %s', (scale) => {
    const many = Array.from({ length: 240 }, (_, i) => ({
      vessel: 1 + (i % 2), clay: CLAY_SPECS[(i >> 1) % 6]!.id, hz: 110 * 2 ** (i / 80), from: i / 8, to: i / 8 + 2, force: 0.5,
    }))
    const { tracks } = read(midiFile({ ...world, scale }, many))
    const channels = tracks.map((t) => t.filter(({ data: [status] }) => (status! & 0xf0) === 0x90).map(({ data: [status] }) => status! & 15))
    expect(channels.flat()).toHaveLength(240)
    expect(channels.flat()).not.toContain(9)
  })

  test('a scale between the keys keeps its pitches: every note is bent on a channel of its own', () => {
    const between = { ...world, scale: 'slendro' as const }
    const notes = notesOf(between, 4)
    const { tracks } = read(midiFile(between, notes))
    const heard: number[] = []
    for (const t of tracks.slice(1)) {
      const bend = new Map<number, number>()
      const down = new Map<number, number>()
      for (const { data: [status, a, b] } of t) {
        const channel = status! & 15
        if ((status! & 0xf0) === 0xe0) {
          expect(down.get(channel) ?? 0).toBe(0)
          bend.set(channel, ((a! + b! * 128 - 8192) / 8192) * 48)
        }
        if ((status! & 0xf0) === 0x80) down.set(channel, down.get(channel)! - 1)
        if ((status! & 0xf0) !== 0x90) continue
        expect(channel).toBeGreaterThan(0)
        down.set(channel, (down.get(channel) ?? 0) + 1)
        expect(down.get(channel)).toBe(1)
        heard.push(440 * 2 ** ((a! + (bend.get(channel) ?? 0) - 69) / 12))
      }
    }
    expect(heard).toHaveLength(3)
    for (const n of notes) expect(Math.min(...heard.map((h) => Math.abs(1200 * Math.log2(h / n.hz))))).toBeLessThan(1)
  })
})
