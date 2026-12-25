import { describe, expect, test } from 'vitest'
import { COLS, type ClayId, PROFILE_N, ROWS } from '../../src/core/contract.ts'
import { hzAt } from '../../src/core/pitch.ts'
import { type Engraving, engraveSound } from '../../src/kiln/engrave-audio.ts'
import { onsetsOf } from '../../src/kiln/listen.ts'
import { roundTrip } from './again.ts'
import { AH, EE, OO, RATE, hat, hiss, kick, pluck, put, silence, sine, sing, snare } from './sounds.ts'

const WALL = { bpm: 120, height: 2, shift: 0, scale: 'chromatic', root: 0, vessel: null, open: false } as const
const engrave = (sound: Float32Array, over = {}): Engraving | null => engraveSound({ left: sound, right: null, rate: RATE }, { ...WALL, ...over })
const [GLASS, JADE, OBSIDIAN, SMOKE] = [0, 1, 3, 4] as const

const plane = (e: Engraving, clay: ClayId): Float32Array => e.planes.find((p) => p.clay === clay)?.data ?? new Float32Array(ROWS * COLS)
/** Highest point of every column. */
const ridge = (data: Float32Array): Float32Array => Float32Array.from({ length: COLS }, (_, c) => {
  let top = 0
  for (let r = 0; r < ROWS; r++) top = Math.max(top, data[r * COLS + c]!)
  return top
})
/** Columns at which something rises out of nothing within two columns. */
const fronts = (data: Float32Array): number[] => {
  const top = ridge(data)
  return Array.from({ length: COLS }, (_, c) => c).filter((c) => top[c]! > 0.2 && top[(c + COLS - 2) % COLS]! < 0.25 * top[c]! && top[(c + COLS - 1) % COLS]! < 0.6 * top[c]!)
}
const together = (columns: number[]): number[] => columns.filter((c, i) => i === 0 || c - columns[i - 1]! > 6)
const rowsUsed = (data: Float32Array): number[] => Array.from({ length: ROWS }, (_, r) => r).filter((r) => data.subarray(r * COLS, (r + 1) * COLS).some((x) => x > 0.05))
const covered = (e: Engraving): number => {
  let n = 0
  for (let i = 0; i < ROWS * COLS; i++) if (e.planes.some((p) => p.data[i]! > 0.05)) n++
  return n / (ROWS * COLS)
}

/** Never at rest on a pitch, a new vowel four times a second. */
const speech = (): Float32Array => sing(3, (t) => 130 + 45 * Math.sin(2.8 * t) - 12 * t, (t) => [AH, EE, OO][Math.floor(4 * t) % 3]!, (t) => Math.sin(Math.PI * ((4 * t) % 1)) ** 0.6)

describe('engraving a sound', () => {
  test('a sine of 440 Hz becomes one ring at the height of 440 Hz', () => {
    const e = engrave(sine(440, 4))!
    expect(e.beats).toBe(8)
    expect(e.planes.map((p) => p.clay)).toEqual([JADE])
    const data = plane(e, JADE)
    const rows = rowsUsed(data)
    expect(rows.length).toBeLessThanOrEqual(6)
    expect(rows.at(-1)! - rows[0]!).toBe(rows.length - 1)
    const strongest = rows.toSorted((a, b) => ridgeOfRow(data, b) - ridgeOfRow(data, a))[0]!
    expect(Math.abs(1200 * Math.log2(hzAt((strongest + 0.5) / ROWS, 2, 0) / 440))).toBeLessThan(40)
    // All the way around.
    expect(ridge(data).filter((x) => x > 0.3).length).toBeGreaterThan(COLS * 0.97)
  })

  test('four strokes become four sharp marks where they were struck', () => {
    const sound = silence(2)
    for (let i = 0; i < 4; i++) put(sound, snare(), i * 0.5)
    const e = engrave(sound)!
    expect(e.beats).toBe(4)
    const found = together(fronts(plane(e, OBSIDIAN)))
    expect(found).toHaveLength(4)
    found.forEach((c, i) => expect(Math.abs(c - i * 256)).toBeLessThanOrEqual(3))
  })

  test('drums land where drums sound: the low one near the foot, the metal near the rim', () => {
    const at = (sound: Float32Array): number => {
      const data = plane(engrave(put(silence(1), sound, 0))!, OBSIDIAN)
      const rows = rowsUsed(data)
      return rows.reduce((best, r) => (ridgeOfRow(data, r) > ridgeOfRow(data, best) ? r : best), rows[0]!) / ROWS
    }
    expect(at(kick())).toBeLessThan(0.2)
    expect(at(snare())).toBeGreaterThan(0.25)
    expect(at(snare())).toBeLessThan(0.7)
    expect(at(hat())).toBeGreaterThan(0.75)
  })

  test('silence engraves nothing', () => {
    expect(engrave(silence(2))).toBeNull()
    expect(engrave(silence(2).fill(1e-5))).toBeNull()
    expect(engrave(new Float32Array(0))).toBeNull()
  })

  test('plucked notes become bells: a front where each begins, on its own height', () => {
    const notes = [220, 330, 262, 392]
    const sound = silence(2)
    notes.forEach((hz, i) => put(sound, pluck(hz, 0.5), i * 0.5))
    const e = engrave(sound)!
    const glass = plane(e, GLASS)
    notes.forEach((hz, i) => {
      const column = i * 256 + 12
      let row = 0
      for (let r = 0; r < ROWS; r++) if (glass[r * COLS + column]! > glass[row * COLS + column]!) row = r
      expect(glass[row * COLS + column]).toBeGreaterThan(0.2)
      expect(Math.abs(12 * Math.log2(hzAt((row + 0.5) / ROWS, 2, 0) / hz))).toBeLessThan(0.7)
    })
    expect(together(fronts(glass)).filter((c) => c % 256 < 5 || c % 256 > 251)).toHaveLength(4)
  })

  test('hiss becomes smoke', () => {
    const sound = put(silence(2), hiss(0.6, 3000, 0.4), 0.5)
    const e = engrave(sound)!
    const weight = (clay: ClayId): number => ridge(plane(e, clay)).reduce((a, b) => a + b, 0)
    expect(weight(SMOKE)).toBeGreaterThan(4 * (weight(GLASS) + weight(JADE)))
  })

  test('somebody speaking becomes lines that rise and fall, and no drums', () => {
    const e = engrave(speech())!
    expect(e.planes.some((p) => p.clay === OBSIDIAN)).toBe(false)
    // The line of the voice itself, below everything else.
    const lowest = Array.from({ length: COLS }, (_, c) => {
      for (let r = 0; r < ROWS; r++) if ([GLASS, JADE].some((clay) => plane(e, clay)[r * COLS + c]! > 0.2)) return hzAt((r + 0.5) / ROWS, 2, 0)
      return 0
    })
    const off = lowest.flatMap((hz, c) => {
      const t = (c / COLS) * e.seconds
      return hz > 0 && hz < 250 ? [Math.abs(12 * Math.log2(hz / (130 + 45 * Math.sin(2.8 * t) - 12 * t)))] : []
    })
    expect(off.length).toBeGreaterThan(0.6 * COLS)
    expect(off.toSorted((a, b) => a - b)[Math.floor(0.9 * off.length)]).toBeLessThan(1.5)
  })

  test('the wall stays mostly bare, however full the sound is', () => {
    const sound = silence(4)
    for (let i = 0; i < 8; i++) {
      put(sound, kick(), i * 0.5)
      put(sound, hat(), i * 0.5 + 0.25)
      for (const hz of [110, 220, 277, 330]) put(sound, pluck(hz * [1, 1.125, 1.5, 1.335][i >> 1]!, 0.9), i * 0.5, 0.5)
    }
    put(sound, hiss(4, 5000, 0.05), 0)
    expect(covered(engrave(sound)!)).toBeLessThan(0.12)
  })
})

describe('how long it gets', () => {
  const marked = (seconds: number): Float32Array => put(put(silence(seconds), kick(), 0), kick(), seconds - 0.31)
  test('silence before and after is left out', () => {
    const sound = put(silence(6), marked(2), 1.7)
    const e = engrave(sound)!
    expect(e.beats).toBe(4)
    expect(together(fronts(plane(e, OBSIDIAN)))[0]).toBeLessThanOrEqual(3)
  })
  test('the number of beats that fits at this tempo', () => {
    expect(engrave(marked(2), { bpm: 90 })!.beats).toBe(3)
    expect(engrave(marked(3.5), { bpm: 120 })!.beats).toBe(7)
  })
  test('eights and fours when one of them is about as close', () => {
    expect(engrave(marked(3.7), { bpm: 120 })!.beats).toBe(8)
    expect(engrave(marked(8.7), { bpm: 120 })!.beats).toBe(16)
  })
  test('something shorter than a beat is not stretched over one', () => {
    const e = engrave(put(silence(0.3), snare(), 0))!
    expect(e.beats).toBe(1)
    // Half a second per turn: the stroke fills its own quarter of a second and no more.
    expect(ridge(plane(e, OBSIDIAN)).subarray(600).every((x) => x < 0.1)).toBe(true)
  })
  test('no more than the longest loop there is, from the beginning', () => {
    const e = engrave(marked(30))!
    expect(e.beats).toBe(32)
    expect(e.cut).toBe(true)
  })
  test('a wall that already carries marks keeps its own length', () => {
    const e = engrave(marked(2), { vessel: { beats: 8, profile: new Float32Array(PROFILE_N).fill(0.6), bare: false } })!
    expect(e.beats).toBe(8)
    expect(e.profile).toBeUndefined()
    expect(ridge(plane(e, OBSIDIAN)).subarray(520, 1000).every((x) => x < 0.05)).toBe(true)
  })
})

describe('the scale a sound brings along', () => {
  const tuned = (notes: number[], over = {}): Engraving['tuning'] => {
    const sound = silence(notes.length / 2)
    notes.forEach((hz, i) => put(sound, pluck(hz, 0.5), i * 0.5))
    return engrave(sound, { open: true, ...over })!.tuning
  }
  test('has its notes, and no more of them than it needs', () => {
    // A C D E G are the ritsu scale from G.
    expect(tuned([220, 262, 294, 330, 392, 440])).toEqual({ scale: 'ritsu', root: 7 })
    // C major is dorian from D.
    expect(tuned([262, 294, 330, 349, 392, 440, 494, 523])).toEqual({ scale: 'dorian', root: 2 })
  })
  test('is not asked for in a room that has one', () => {
    expect(tuned([220, 262], { open: false })).toBeUndefined()
  })
  test('neither a sound without notes nor somebody speaking has one', () => {
    expect(engrave(put(silence(1), snare(), 0), { open: true })!.tuning).toBeUndefined()
    expect(engrave(speech(), { open: true })!.tuning).toBeUndefined()
  })
})

describe('the tempo a sound brings along', () => {
  /** Kick and snare in turn, hats between them, and now and then a sixteenth. */
  const drums = (bpm: number, beats: number, seconds = (beats * 60) / bpm): Float32Array => {
    const sound = silence(seconds)
    for (let b = 0; b < beats; b++) {
      put(sound, b % 2 ? snare() : kick(), (b * 60) / bpm)
      put(sound, hat(), ((b + 0.5) * 60) / bpm)
      if (b % 4 === 2) put(sound, hat(), ((b + 0.75) * 60) / bpm)
    }
    return sound
  }
  const brought = (sound: Float32Array, over = {}): [tempo: number | undefined, beats: number] => {
    const e = engrave(sound, { bpm: 96, open: true, ...over })!
    return [e.tempo && Math.round(e.tempo * 20) / 20, e.beats]
  }

  test.each([[120, 8], [84, 16], [100, 4], [140, 32], [132, 16], [92.5, 8]])('a loop of %d beats a minute, %d beats long', (bpm, beats) => {
    expect(brought(drums(bpm, beats))).toEqual([bpm, beats])
  })
  test('the loop goes around in exactly the time it took', () => {
    const e = engrave(drums(123.4, 16), { bpm: 96, open: true })!
    expect((e.beats * 60) / e.tempo!).toBeCloseTo((16 * 60) / 123.4, 3)
    expect(e.seconds).toBeCloseTo((16 * 60) / 123.4, 3)
  })
  test('a very fast one may be told as half as fast', () => {
    expect([[174, 16], [87, 8]]).toContainEqual(brought(drums(174, 16)))
  })
  test('a melody is enough', () => {
    const sound = silence(5)
    ;[220, 262, 330, 294, 220, 392, 330, 262].forEach((hz, i) => put(sound, pluck(hz, 0.6), i * 0.625))
    expect(brought(sound)).toEqual([96, 8])
    const faster = silence(4)
    ;[220, 262, 330, 294, 220, 392, 330, 262].forEach((hz, i) => put(faster, pluck(hz, 0.5), i * 0.5))
    expect(brought(faster)).toEqual([120, 8])
  })
  test('of something longer than any loop, taken from how it goes', () => {
    const [tempo, beats] = brought(drums(110, 90, 50))
    expect(Math.abs(tempo! - 110)).toBeLessThan(0.3)
    expect(beats).toBe(32)
  })
  test('is not asked for in a room that has one', () => {
    expect(brought(drums(120, 8), { open: false })[0]).toBeUndefined()
  })
  test('is found behind a long stretch of next to nothing', () => {
    const quiet = silence(46).map((_, i) => 0.002 * Math.sin(i * i * 0.37))
    const [tempo] = brought(put(put(silence(58), quiet, 0), drums(120, 24), 46))
    expect(tempo === undefined || Math.abs(tempo / 120 - 1) < 0.01 || Math.abs(tempo / 60 - 1) < 0.01, String(tempo)).toBe(true)
  }, 30_000)
  test('what keeps no time has none: scattered strokes, a single one, surf, speech', () => {
    const scattered = silence(6)
    for (const at of [0, 0.41, 0.97, 1.32, 2.21, 2.52, 3.4, 3.93, 4.61, 5.37]) put(scattered, snare(), at)
    for (const sound of [scattered, put(silence(1), snare(), 0), hiss(4, 2000, 0.2), speech()]) expect(brought(sound)[0]).toBeUndefined()
  })
})

describe('played by the comb, the wall makes the gestures of the sound again', () => {
  const setting = { bpm: 120, scale: 'chromatic', root: 0 } as const
  test('a beat', () => {
    const beat = silence(4)
    for (let bar = 0; bar < 2; bar++) {
      for (const at of [0, 0.75, 1]) put(beat, kick(), 2 * bar + at)
      for (const at of [0.5, 1.5]) put(beat, snare(), 2 * bar + at, 0.8)
      for (const at of [0.25, 1.25, 1.75]) put(beat, hat(), 2 * bar + at, 0.4)
    }
    const { back, likeness } = roundTrip(beat, setting)!
    const heard = onsetsOf(back, RATE).map((o) => o.at)
    for (let i = 0; i < 16; i++) expect(Math.min(...heard.map((t) => Math.abs(t - i * 0.25)))).toBeLessThan(0.012)
    expect(heard.length).toBeLessThan(20)
    expect(likeness.bands).toBeGreaterThan(0.75)
  })
  test('a melody', () => {
    const melody = silence(4)
    ;[262, 330, 392, 523, 440, 392, 294, 262].forEach((hz, i) => put(melody, pluck(hz, 0.5), i * 0.5))
    const { likeness } = roundTrip(melody, setting)!
    expect(likeness.beginnings).toBeGreaterThan(0.9)
    expect(likeness.apart).toBeLessThan(5)
    expect(likeness.notes).toBeGreaterThan(0.85)
  })
  test('a sung line', () => {
    const line = sing(4, (t) => [220, 247, 294, 220][Math.floor(t)] ?? 220, () => AH, (t) => Math.min(1, (t % 1) / 0.06, (1 - (t % 1)) / 0.12))
    const { likeness } = roundTrip(line, setting)!
    expect(likeness.notes).toBeGreaterThan(0.8)
    expect(likeness.bands).toBeGreaterThan(0.65)
  })
  test('surf', () => {
    const surf = silence(6)
    for (const at of [0, 2, 4]) put(surf, hiss(1.6, 900, 0.4), at)
    const { likeness } = roundTrip(surf, setting)!
    expect(likeness.bands).toBeGreaterThan(0.8)
  })
})

function ridgeOfRow(data: Float32Array, row: number): number {
  let sum = 0
  for (let c = 0; c < COLS; c++) sum += data[row * COLS + c]!
  return sum
}
