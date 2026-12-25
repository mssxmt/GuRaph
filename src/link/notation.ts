import { WHOLE, Lane, feel, fitComb } from '../audio/score.ts'
import { CLAYS, COLS, type ClayId, ROWS, type Vessel, type World } from '../core/contract.ts'
import { FOOT_HZ, MAX_TEETH, type Teeth, hzAt, nearestTooth, octaves, teethOf } from '../core/pitch.ts'
import { noteName } from '../trace/units.ts'

/**
 * A wall as text, and text as a wall. One character is one step of the loop:
 *   1–9 a note begins, this loud · - it is held · . silence
 * What is read here can be written back unchanged, so nobody has to translate between seeing and doing.
 */

const DEGREES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }

/** 'E5', 'F#4', 'B♭3', 'A4−14' (cents), '440Hz'. */
export function hzOf(text: string): number | null {
  const s = text.trim().replaceAll('♯', '#').replaceAll('♭', 'b').replaceAll('−', '-')
  const note = s.match(/^([a-g])(#{1,2}|b{1,2})?(-?\d)([+-]\d{1,2})?$/i)
  if (note) {
    const [, letter, accidental = '', octave, cents] = note
    const sign = accidental.startsWith('#') ? 1 : -1
    const midi = 12 * (Number(octave) + 1) + DEGREES[letter!.toLowerCase()]! + sign * accidental.length
    return 440 * 2 ** ((midi - 69 + Number(cents ?? 0) / 100) / 12)
  }
  const plain = s.match(/^(\d+(?:\.\d+)?)\s*hz$/i)
  return plain ? Number(plain[1]) : null
}

export interface Spot {
  v: number
  hz: number
  /** The world's scale has no such note; the nearest tooth takes it. */
  moved: boolean
}

export const rangeOf = (vessel: Pick<Vessel, 'height' | 'shift'>): string =>
  `${noteName(hzAt(0, vessel.height, vessel.shift))}〜${noteName(hzAt(1, vessel.height, vessel.shift))}`

/** Where on this wall a pitch sits. Throws words an outsider can act on. */
export function spotOf(pitch: string | number, vessel: Vessel, world: World, teeth: Teeth = teethOf(vessel, world)): Spot {
  if (teeth.n === 0) throw new Error(`${vessel.name}には、この音階の音が一つも入りません。shape の height で高くしてください`)
  if (typeof pitch === 'number') {
    const k = Math.round(pitch)
    if (!(k >= 0 && k < teeth.n)) throw new Error(`歯の番号は 0〜${teeth.n - 1} です`)
    return { v: teeth.v[k]!, hz: teeth.hz[k]!, moved: false }
  }
  const hz = hzOf(pitch)
  if (hz === null || !(hz > 0)) throw new Error(`「${pitch}」を音の高さとして読めません。"E4" "F#3" "440Hz" のように書いてください`)
  const v = (Math.log2(hz / FOOT_HZ) - vessel.shift / 12) / octaves(vessel.height)
  if (v < -0.012 || v > 1.012)
    throw new Error(`${pitch} は${vessel.name}の壁の外です（${rangeOf(vessel)}）。shape の height か transpose で範囲を変えられます`)
  const k = nearestTooth(teeth, v)
  return { v: teeth.v[k]!, hz: teeth.hz[k]!, moved: Math.abs(1200 * Math.log2(teeth.hz[k]! / hz)) > 8 }
}

/** Steps in one line: four to the beat, never fewer than eight nor more than 128. */
export const gridOf = (beats: number): number => {
  let steps = Math.max(1, Math.round(beats * 4))
  while (steps < 8) steps *= 2
  return Math.min(128, steps)
}

export interface Line {
  clay: ClayId
  hz: number
  v: number
  text: string
  /** Notes that fall between the steps and are therefore only roughly shown. */
  loose: number
}

/** Everything the comb would sound, one line per clay and tooth, high notes first. */
export function readWall(vessel: Vessel, world: World, steps = gridOf(vessel.beats)): Line[] {
  const fitting = fitComb(vessel, world)
  const patch = feel(vessel.field, fitting, WHOLE, () => true)
  if (!patch) return []
  const lines: Line[] = []
  patch.lanes.forEach((slot, i) => {
    const clay = (slot / MAX_TEETH) | 0
    if (clay >= CLAYS) return
    const lane = new Lane()
    lane.write(0, COLS, patch.data, i * COLS)
    lane.settle()
    if (lane.peak < 0.05) return
    const k = slot % MAX_TEETH
    lines.push({ clay: clay as ClayId, hz: fitting.teeth.hz[k]!, v: fitting.teeth.v[k]!, ...spell(lane, steps) })
  })
  return lines.sort((a, b) => a.clay - b.clay || b.hz - a.hz)
}

function spell(lane: Lane, steps: number): Pick<Line, 'text' | 'loose'> {
  const width = COLS / steps
  const hits = new Float32Array(steps)
  let loose = 0
  for (let c = 0; c < COLS; c++) {
    const force = lane.fronts[c]!
    if (force === 0) continue
    const s = Math.round(c / width) % steps
    if (Math.abs(c / width - Math.round(c / width)) > 0.2) loose++
    hits[s] = Math.max(hits[s]!, force)
  }
  let text = ''
  for (let s = 0; s < steps; s++) {
    if (hits[s]! > 0) {
      text += Math.max(1, Math.min(9, Math.round(hits[s]! * 10)))
      continue
    }
    let sum = 0
    let n = 0
    for (let c = Math.round(0.2 * width); c < width * 0.8; c++, n++) sum += lane.at((s * width + c) % COLS)
    text += sum / Math.max(1, n) > 0.09 ? '-' : '.'
  }
  return { text, loose }
}

export interface Note {
  /** Turns from the downbeat. */
  u: number
  /** Turns it is held. */
  length: number
  /** 0..1 */
  force: number
  /** Never begins: goes all the way around. */
  ring: boolean
}

const REST = '.0'
const HELD = '-_~ー'
const GAPS = /[\s|,]/g

/** Any number of steps; together they make one turn. */
export function parseLine(source: string): Note[] {
  const text = source.replace(GAPS, '')
  const steps = text.length
  if (steps === 0) return []
  if (steps > 256) throw new Error('一行は 256 文字までです')
  for (const ch of text)
    if (!REST.includes(ch) && !HELD.includes(ch) && !(ch >= '1' && ch <= '9'))
      throw new Error(`「${ch}」は使えません。1〜9 が打点、- が伸ばし、. が無音です`)
  const held = (i: number): boolean => HELD.includes(text[i % steps]!)
  if ([...text].every((_, i) => held(i))) return [{ u: 0, length: 1, force: 0.7, ring: true }]
  const notes: Note[] = []
  for (let i = 0; i < steps; i++) {
    const begins = text[i]! >= '1' && text[i]! <= '9'
    // A held step after a silence has nothing to hold: it swells in by itself, softly.
    const swells = held(i) && REST.includes(text[(i + steps - 1) % steps]!)
    if (!begins && !swells) continue
    let n = 1
    while (n < steps && held(i + n)) n++
    notes.push({ u: i / steps, length: n / steps, force: begins ? Number(text[i]) / 10 + 0.02 : 0.55, ring: false })
  }
  return notes
}

/** Rows that belong to one tooth: what has to be cleared before its line is written anew. */
export function bandOf(teeth: Teeth, v: number): { v0: number; v1: number } {
  const k = nearestTooth(teeth, v)
  let r0 = ROWS
  let r1 = 0
  for (let r = 0; r < ROWS; r++)
    if (nearestTooth(teeth, (r + 0.5) / ROWS) === k) {
      r0 = Math.min(r0, r)
      r1 = Math.max(r1, r + 1)
    }
  return { v0: r0 / ROWS, v1: r1 / ROWS }
}

/** '9---|5---' reads better than one long run of characters. */
export const barred = (text: string, group = 4): string => {
  const parts: string[] = []
  for (let i = 0; i < text.length; i += group) parts.push(text.slice(i, i + group))
  return parts.join('|')
}
