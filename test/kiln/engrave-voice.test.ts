import { describe, expect, it } from 'vitest'
import { renderWorld } from '../../src/audio/offline.ts'
import { type ClayId, COLS, ROWS, type ScaleId, type Vessel } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { CHUNK, Stylus, Throat } from '../../src/kiln/engrave-voice.ts'
import { AH, EE, RATE, hiss, put, silence, sine, sing } from './sounds.ts'

const [GLASS, JADE, OBSIDIAN, SMOKE] = [0, 1, 3, 4] as const satisfies readonly ClayId[]
/** One turn. */
const TURN = 4

interface Options { scale?: ScaleId; height?: number; room?: number }

/** Somebody sings into a vessel that goes round once in four seconds. The turn before that is for the ear to get used to the room. */
function sungInto(sound: Float32Array, { scale = 'ritsu', height = 2, room = 0.0004 }: Options = {}) {
  const workshop = createWorkshop({ ...emptyWorld(1), bpm: 120, scale, root: 2 })
  const { id } = workshop.raise(0, 0, JADE, height)!
  workshop.setBeats(id, 8)
  workshop.setTwist(id, 0.3)
  workshop.kindle(id, true)
  const [throat, stylus] = [new Throat(RATE), new Stylus(workshop, id)]
  const heard = put(silence(2 * TURN + 0.5), sound, TURN)
  for (let i = 0; i < heard.length; i++) heard[i]! += room * Math.sin(i * i * 0.37)
  for (let i = CHUNK; i <= heard.length; i += CHUNK) stylus.write(throat.hear(heard.slice(i - CHUNK, i)), (i / RATE - throat.late) / TURN, CHUNK / RATE)
  stylus.lift()
  return { workshop, pot: workshop.vessel(id)!, stylus }
}
const most = ({ field }: Vessel, clay: ClayId): number => field.subarray(clay * ROWS * COLS, (clay + 1) * ROWS * COLS).reduce((m, x) => Math.max(m, x), 0)
/** Seconds of the turn during which a clay passes the comb, and the height of its ridge there. */
function passing(pot: Vessel, clay: ClayId, above = 0.3): { from: number; to: number; rows: number[] } {
  const rows: number[] = []
  const seen: number[] = []
  for (let c = 0; c < COLS; c++) {
    let [best, at] = [above, -1]
    for (let r = 0; r < ROWS; r++) {
      // The comb leans with the twist of the wall.
      const x = pot.field[(clay * ROWS + r) * COLS + ((Math.round(c + pot.twist * ((r + 0.5) / ROWS - 0.5) * COLS * -1) + COLS) % COLS)]!
      if (x > best) [best, at] = [x, r]
    }
    if (at < 0) continue
    seen.push(c)
    rows.push(at)
  }
  return { from: ((seen[0] ?? NaN) / COLS) * TURN, to: ((seen.at(-1) ?? NaN) / COLS) * TURN, rows }
}
const rowOf = (hz: number, height = 2): number => (Math.log2(hz / 32.703) / (3.5 * height)) * ROWS - 0.5
const held = (hz: number, seconds: number, loud = 0.6, mouth: readonly [number, number, number] = AH): Float32Array =>
  sing(seconds, () => hz, () => mouth, (t) => loud * Math.min(1, t / 0.02, (seconds - t) / 0.03))

describe('a voice on the wall', () => {
  it('leaves its pitch in the part of the wall that passed the comb while it was sung', () => {
    const { pot } = sungInto(put(silence(TURN), held(220, 1.5), 1))
    const { from, to, rows } = passing(pot, JADE)
    expect(from).toBeCloseTo(1, 1)
    expect(to).toBeCloseTo(2.5, 1)
    for (const r of rows) expect(Math.abs(r - rowOf(220))).toBeLessThan(1.5)
  })

  it('comes back one turn later at the same moment', () => {
    const { workshop } = sungInto(put(silence(TURN), held(220, 1), 1))
    const { left } = renderWorld(workshop.world, 2 * TURN)
    const loud = (from: number, to: number): number => Math.sqrt(left.subarray((TURN + from) * RATE, (TURN + to) * RATE).reduce((s, x) => s + x * x, 0) / ((to - from) * RATE))
    expect(loud(0.9, 0.98)).toBeLessThan(0.1 * loud(1.2, 1.9))
    expect(loud(1.02, 1.1)).toBeGreaterThan(0.2 * loud(1.2, 1.9))
  })

  it('turns breath and consonants into smoke and nothing else', () => {
    const { pot } = sungInto(put(silence(TURN), hiss(0.4, 2600, 0.25), 1))
    expect(most(pot, SMOKE)).toBeGreaterThan(0.4)
    for (const clay of [GLASS, JADE, OBSIDIAN] as const) expect(most(pot, clay)).toBe(0)
    const { from, to } = passing(pot, SMOKE, 0.2)
    expect(from).toBeCloseTo(1, 1)
    expect(to).toBeCloseTo(1.4, 1)
  })

  it('takes blowing for breath as well, low as it is', () => {
    let low = 0
    const blowing = hiss(0.8, 300, 1.4).map((x) => (low += (x - low) * 0.03))
    const { pot } = sungInto(put(silence(TURN), blowing, 1))
    expect(most(pot, SMOKE)).toBeGreaterThan(0.3)
    expect(most(pot, JADE)).toBe(0)
  })

  it('is one voice from its first moment, however low it is', () => {
    const { pot } = sungInto(put(silence(TURN), held(92, 1), 1))
    expect(most(pot, SMOKE)).toBe(0)
    expect(passing(pot, JADE).from).toBeCloseTo(1, 1)
  })

  it('leaves nothing on the wall while nobody sings', () => {
    const humming = sine(50, TURN, 0.0012)
    const { pot, stylus } = sungInto(humming, { room: 0.0012 })
    expect(pot.field.every((x) => x === 0)).toBe(true)
    expect(stylus.wrote).toBe(false)
  })

  it('gets used to a room that is never quiet', () => {
    const fan = hiss(TURN, 700, 0.02)
    const { pot } = sungInto(put(fan, held(220, 1), 2), { room: 0.012 })
    expect(most(pot, SMOKE)).toBe(0)
    expect(passing(pot, JADE).from).toBeCloseTo(2, 1)
  })

  it('strikes short syllables in glass and lets long ones grow in jade', () => {
    const { pot } = sungInto(put(put(silence(TURN), held(220, 0.15), 0.5), held(220, 1.2), 2))
    const glass = passing(pot, GLASS)
    expect(glass.from).toBeCloseTo(0.5, 1)
    // The long one begins with a splinter and nothing more.
    expect(glass.to).toBeLessThan(2.12)
    expect(glass.to).toBeGreaterThan(1.95)
  })

  it('carves a soft voice as deep as a strong one', () => {
    const [soft, strong] = [0.08, 0.8].map((loud) => most(sungInto(put(silence(TURN), held(220, 1, loud), 1)).pot, JADE)) as [number, number]
    expect(soft).toBeGreaterThan(0.75 * strong)
  })

  it('is not made small by something that fell over beside the microphone', () => {
    const fell = Float32Array.from({ length: 400 }, (_, i) => 0.9 * Math.sin(i * i) * (1 - i / 400))
    const alone = put(silence(TURN), held(220, 1, 0.3), 2)
    const [quiet, disturbed] = [alone, put(alone.slice(), fell, 1)].map((x) => most(sungInto(x).pot, JADE)) as [number, number]
    expect(disturbed).toBeGreaterThan(0.95 * quiet)
  })

  it('stays on the teeth of the comb while the voice trembles', () => {
    const { pot } = sungInto(put(silence(TURN), sing(2, (t) => 246.94 * 2 ** ((0.45 * Math.sin(35 * t)) / 12), () => EE, () => 0.6), 1))
    for (const r of passing(pot, JADE).rows) expect(Math.abs(r - rowOf(246.94))).toBeLessThan(1.6)
  })

  it('draws a leap as two notes and not as a line between them', () => {
    const { pot } = sungInto(put(silence(TURN), sing(2, (t) => (t < 1 ? 220 : 440), () => AH, () => 0.6), 1))
    const { rows } = passing(pot, JADE)
    const [low, high] = [rowOf(220), rowOf(440)]
    expect(rows.filter((r) => Math.abs(r - low) > 2 && Math.abs(r - high) > 2).length).toBeLessThan(4)
    expect(rows.some((r) => Math.abs(r - high) < 2)).toBe(true)
  })

  it('goes on where the wheel is when that is set to another place, without a line between the two', () => {
    const workshop = createWorkshop(emptyWorld(1))
    const { id } = workshop.raise(0, 0, JADE, 2)!
    const stylus = new Stylus(workshop, id)
    for (let i = 0; i < 40; i++) stylus.write({ hz: 220, voiced: true, loud: 1 }, (i < 20 ? 0.1 : 0.5) + i * 0.002, 0.01)
    const { rows } = passing(workshop.vessel(id)!, JADE)
    expect(rows.length).toBeGreaterThan(75)
    expect(rows.length).toBeLessThan(110)
  })

  it('is sung an octave lower into a wall that does not reach as high', () => {
    const { pot } = sungInto(put(silence(TURN), held(440, 1), 1), { height: 1 })
    const { rows } = passing(pot, JADE)
    expect(rows.length).toBeGreaterThan(200)
    for (const r of rows) expect(Math.abs(r - rowOf(220, 1))).toBeLessThan(3)
  })
})
