import { describe, expect, test } from 'vitest'
import { COLS, type ClayId, ROWS } from '../../src/core/contract.ts'
import { hzAt } from '../../src/core/pitch.ts'
import { type Engraving, engraveSound } from '../../src/kiln/engrave-audio.ts'
import { onsetsOf } from '../../src/kiln/listen.ts'
import { roundTrip } from './again.ts'
import { AH, RATE, hat, hiss, kick, pluck, put, silence, sine, sing, snare } from './sounds.ts'

const WALL = { bpm: 120, height: 2, shift: 0, scale: 'chromatic', root: 0 } as const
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

describe('engraving a sound', () => {
  test('a sine of 440 Hz becomes one ring at the height of 440 Hz', () => {
    const e = engrave(sine(440, 4))!
    expect(e.beats).toBe(8)
    expect(e.planes.map((p) => p.clay)).toEqual([JADE])
    const data = plane(e, JADE)
    const rows = rowsUsed(data)
    expect(rows.length).toBeLessThanOrEqual(3)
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
  test('the number of beats that comes closest at this tempo', () => {
    expect(engrave(marked(2), { bpm: 90 })!.beats).toBe(3)
    expect(engrave(marked(3.7), { bpm: 120 })!.beats).toBe(7)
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
    const e = engrave(marked(2), { beats: 8 })!
    expect(e.beats).toBe(8)
    expect(ridge(plane(e, OBSIDIAN)).subarray(520, 1000).every((x) => x < 0.05)).toBe(true)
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
