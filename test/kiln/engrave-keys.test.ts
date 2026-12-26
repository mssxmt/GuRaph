import { describe, expect, test } from 'vitest'
import { type ClayId, COLS, ROWS, type Vessel } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { Keybed, Punch } from '../../src/kiln/engrave-keys.ts'

const [GLASS, COPPER] = [0, 2] as const satisfies readonly ClayId[]
/** Seconds of one turn. */
const TURN = 4
const A4 = 69

const [ON, OFF, LEAN, KNOB] = [0x90, 0x80, 0xd0, 0xb0]

describe('a keyboard', () => {
  test('says which keys go down and which come up, in either way there is to say it', () => {
    const bed = new Keybed()
    expect(bed.hear([ON, 60, 127])).toEqual({ kind: 'press', note: 60, force: 1 })
    expect(bed.hear([OFF, 60, 40])).toEqual({ kind: 'lift', notes: [60] })
    expect(bed.hear([ON + 9, 38, 64])).toMatchObject({ kind: 'press', note: 38 })
    expect(bed.hear([ON + 9, 38, 0])).toEqual({ kind: 'lift', notes: [38] })
  })

  test('holds what is let go of under the pedal, until the pedal comes up', () => {
    const bed = new Keybed()
    bed.hear([ON, 60, 100])
    bed.hear([KNOB, 64, 127])
    expect(bed.hear([OFF, 60, 0])).toBeNull()
    bed.hear([ON, 64, 100])
    expect(bed.hear([KNOB, 64, 0])).toEqual({ kind: 'lift', notes: [60] })
    expect(bed.hear([OFF, 64, 0])).toEqual({ kind: 'lift', notes: [64] })
  })

  test('strikes a key again that is still held by the pedal', () => {
    const bed = new Keybed()
    bed.hear([KNOB, 64, 127])
    bed.hear([ON, 60, 100])
    bed.hear([OFF, 60, 0])
    expect(bed.hear([ON, 60, 50])).toMatchObject({ kind: 'press', note: 60 })
    expect(bed.hear([KNOB, 64, 0])).toBeNull()
    expect(bed.hear([OFF, 60, 0])).toEqual({ kind: 'lift', notes: [60] })
  })

  test('lets everything go when it is told to, and keeps quiet about its clock', () => {
    const bed = new Keybed()
    bed.hear([ON, 60, 100])
    bed.hear([ON, 67, 100])
    expect(bed.hear([KNOB, 123, 0])).toEqual({ kind: 'lift', notes: [60, 67] })
    expect(bed.hear([0xf8])).toBeNull()
    expect(bed.hear([0xfe])).toBeNull()
  })

  test.each([
    ['which bank a sound is in', [0, 32]],
    ['the other pedals', [65, 66, 67, 68, 69]],
    ['how something is set up that has no number of its own', [96, 97, 98, 99, 100, 101]],
    ['how the keyboard itself is meant to behave', [120, 121, 122, 123, 124, 125, 126, 127]],
  ])('does not take it for a knob when it is told %s', (_, numbers) => {
    const bed = new Keybed()
    for (const knob of numbers) for (const at of [127, 64, 0]) expect(bed.hear([KNOB, knob, at])).toBeNull()
  })

  test('lets everything go as well when it is told to play in another way, and lifts the pedal when all is set back', () => {
    const bed = new Keybed()
    bed.hear([ON, 60, 100])
    expect(bed.hear([KNOB, 126, 1])).toEqual({ kind: 'lift', notes: [60] })
    bed.hear([KNOB, 64, 127])
    bed.hear([ON, 62, 100])
    expect(bed.hear([OFF, 62, 0])).toBeNull()
    expect(bed.hear([KNOB, 121, 0])).toEqual({ kind: 'lift', notes: [62] })
    bed.hear([ON, 64, 100])
    expect(bed.hear([OFF, 64, 0])).toEqual({ kind: 'lift', notes: [64] })
  })

  test('tells how hard keys are leant on, and what is turned', () => {
    const bed = new Keybed()
    expect(bed.hear([LEAN, 127])).toEqual({ kind: 'lean', note: null, force: 1 })
    expect(bed.hear([0xa0, 60, 0])).toEqual({ kind: 'lean', note: 60, force: 0 })
    expect(bed.hear([KNOB, 1, 127])).toEqual({ kind: 'turn', knob: 1, at: 1 })
  })
})

interface Deed { at: number; note: number; until: number; force?: number }

/** Somebody plays into a vessel that goes round once in four seconds, and a picture is drawn sixty times a second. */
function played(deeds: readonly Deed[], { clay = GLASS as ClayId, seconds = 2 * TURN, starts = 0, speed = 1 } = {}) {
  const workshop = createWorkshop({ ...emptyWorld(1), bpm: 120, scale: 'chromatic' })
  const { id } = workshop.raise(0, 0, clay, 2)!
  workshop.setBeats(id, 8)
  const punch = new Punch(workshop)
  const pot = workshop.vessel(id)!
  const todo = deeds.flatMap(({ at, note, until, force = 0.8 }) => [
    { at, run: () => void punch.press(pot, note, force, clay, at, at < starts) }, { at: until, run: () => void punch.lift([note], until) },
  ]).sort((a, b) => a.at - b.at)
  for (let k = 0; k < seconds * 60; k++) {
    const time = k / 60
    while (todo.length > 0 && todo[0]!.at <= time) todo.shift()!.run()
    const burning = time >= starts
    punch.write(time, new Map([[id, { phase: burning ? (speed * (time - starts)) / TURN : 0.3, rate: burning ? speed / TURN : 0, burning }]]))
  }
  return { pot, punch }
}
/** Columns from which to which each ridge runs, and its row and height. */
function ridges(pot: Vessel, clay: ClayId = GLASS): { row: number; from: number; to: number; high: number }[] {
  const found: { row: number; from: number; to: number; high: number }[] = []
  for (let row = 1; row < ROWS - 1; row++) {
    const at = (r: number, c: number): number => pot.field[(clay * ROWS + r) * COLS + c]!
    let from = -1
    let high = 0
    for (let c = 0; c <= COLS; c++) {
      const x = c < COLS ? at(row, c) : 0
      const isCrest = x > 0.15 && x >= at(row - 1, c % COLS) && x > at(row + 1, c % COLS)
      if (isCrest && from < 0) from = c
      if (isCrest) high = Math.max(high, x)
      if (!isCrest && from >= 0) {
        if (c - from > 2) found.push({ row, from, to: c - 1, high })
        from = -1
        high = 0
      }
    }
  }
  return found
}
const columns = (seconds: number): number => (seconds / TURN) * COLS
const rowOf = (note: number): number => ((note - 24) / 12 / 7) * ROWS - 0.5

describe('keys that are pressed into a wall', () => {
  test('leave a ridge as long as they were held, at their pitch, where the wall was when it was heard', () => {
    const [ridge, ...others] = ridges(played([{ at: 1.005, note: A4, until: 2.003 }]).pot)
    expect(others).toEqual([])
    expect(Math.abs(ridge!.row - rowOf(A4))).toBeLessThan(1.2)
    expect(Math.abs(ridge!.from - columns(1.005))).toBeLessThan(4)
    expect(Math.abs(ridge!.to - columns(2.003))).toBeLessThan(8)
  })

  test('stand side by side when several are down at once', () => {
    const found = ridges(played([{ at: 1, note: 60, until: 1.5 }, { at: 1, note: 64, until: 1.5 }, { at: 1.1, note: 67, until: 1.4 }]).pot)
    expect(found.map((r) => Math.round((r.row + 0.5) / (ROWS / 84)) + 24)).toEqual([60, 64, 67])
  })

  test('stand out as far as they were struck', () => {
    const [soft, hard] = [0.15, 1].map((force) => ridges(played([{ at: 1, note: A4, until: 1.5, force }]).pot)[0]!.high)
    expect(soft).toBeGreaterThan(0.2)
    expect(hard).toBeGreaterThan(0.9)
    expect(soft).toBeLessThan(0.6)
  })

  test('leave a mark however short they were', () => {
    expect(ridges(played([{ at: 1, note: A4, until: 1.004 }], { clay: COPPER }).pot, COPPER)).toHaveLength(1)
  })

  test('do not write over their own beginning when they are held for more than a turn', () => {
    const { pot, punch } = played([{ at: 1, note: A4, until: 7 }])
    const [ridge] = ridges(pot).sort((a, b) => b.to - b.from - (a.to - a.from))
    expect(ridge!.to - ridge!.from).toBeGreaterThan(0.6 * COLS)
    expect(punch.keys).toEqual([])
    // There is an edge left for the ear to hear it begin.
    const at = Math.round(columns(1))
    const row = Array.from(pot.field.subarray(ridge!.row * COLS + at - 12, ridge!.row * COLS + at + 6))
    expect(Math.min(...row)).toBeLessThan(0.2)
  })

  test('begin with the wheel when it was still standing', () => {
    const [ridge] = ridges(played([{ at: 0.995, note: A4, until: 1.6 }], { starts: 1 }).pot)
    expect(ridge!.from).toBeLessThan(4)
    expect(Math.abs(ridge!.to - columns(0.6))).toBeLessThan(8)
  })

  test('are written the other way round on a wheel that runs backwards', () => {
    const { pot, punch } = played([{ at: 1, note: A4, until: 2 }], { speed: -1 })
    const [ridge] = ridges(pot)
    expect(Math.abs(ridge!.from - (COLS - columns(2)))).toBeLessThan(8)
    expect(Math.abs(ridge!.to - (COLS - columns(1)))).toBeLessThan(8)
    expect(punch.keys).toEqual([])
  })

  test('are forgotten when their vessel is gone', () => {
    const workshop = createWorkshop(emptyWorld(1))
    const pot = workshop.raise(0, 0, GLASS, 2)!
    const punch = new Punch(workshop)
    punch.press(pot, A4, 1, GLASS, 0)
    workshop.sink(pot.id)
    punch.write(0.1, new Map())
    expect(punch.keys).toEqual([])
  })
})
