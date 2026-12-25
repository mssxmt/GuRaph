import { renderWorld } from '../../src/audio/offline.ts'
import { COLS, ROWS, type ScaleId, type World } from '../../src/core/contract.ts'
import { bareVessel, fixtureWorld } from '../../src/core/fixture.ts'
import { scaleSpec } from '../../src/core/pitch.ts'
import { type Engraving, engraveSound } from '../../src/kiln/engrave-audio.ts'
import { look, onsetsOf } from '../../src/kiln/listen.ts'

export interface Setting {
  bpm: number
  scale: ScaleId
  root: number
}

/** A room with nothing in it but the vessel the sound was engraved on. */
export function worldOf(e: Engraving, { bpm, scale, root }: Setting): World {
  const pot = bareVessel(1, '写し', 0, 2, e.body)
  pot.beats = e.beats
  pot.wet = 0.12
  pot.heat = 0.05
  pot.kindled = true
  if (e.profile) pot.profile.set(e.profile)
  for (const { clay, data } of e.planes) pot.field.set(data, clay * ROWS * COLS)
  return { ...fixtureWorld(), title: '写し', bpm, scale, root, space: 0.15, vessels: [pot], links: [] }
}

/** The second turn: by then everything that rings on from the end of the loop rings into its beginning. */
export function playBack(e: Engraving, setting: Setting): Float32Array {
  const turn = (e.beats * 60) / setting.bpm
  const { left, right } = renderWorld(worldOf(e, setting), 2 * turn)
  const from = Math.round(turn * 48000)
  return left.slice(from).map((l, i) => (l + right[from + i]!) / 2)
}

export interface Likeness {
  /** Share of the beginnings that are found again, and share of those found that were there: their harmonic mean. */
  beginnings: number
  /** Median distance between them, in milliseconds. */
  apart: number
  /** 0 … 1: the same pitch classes at the same moments, as far as the scale has them. */
  notes: number
  /** −1 … 1: the bands rise and fall together. */
  bands: number
}

const HOPS = 2048
const EDGES = [40, 110, 250, 600, 1400, 3500, 12000]

/** How much of the gestures of one sound is in another of the same length. */
export function likeness(a: Float32Array, b: Float32Array, rate: number, scale: ScaleId, root: number): Likeness {
  const [as, bs] = [a, b].map((x) => onsetsOf(x, rate).filter((o) => o.force > 0.12).map((o) => o.at)) as [number[], number[]]
  const near = (t: number, others: number[]): number => others.reduce((m, o) => Math.min(m, Math.abs(o - t), Math.abs(o - t + a.length / rate), Math.abs(o - t - a.length / rate)), Infinity)
  const hits = (x: number[], y: number[]): number => (x.length ? x.filter((t) => near(t, y) < 0.04).length / x.length : 1)
  const [recall, precision] = [hits(as, bs), hits(bs, as)]
  const distances = as.map((t) => near(t, bs)).filter((d) => d < 0.04).toSorted((x, y) => x - y)

  const [la, lb] = [look(a, 4096, HOPS, 1024), look(b, 4096, HOPS, 1024)]
  const degrees = scaleSpec(scale).cents.map((c) => (c / 100 + root) % 12)
  const toScale = (pitch: number): number => degrees.reduce((best, d) => (turn12(d - pitch) < turn12(best - pitch) ? d : best), degrees[0]!)
  let [same, weight] = [0, 0]
  const frames = Math.min(la.frames, lb.frames)
  const [ea, eb]: [number[], number[]] = [[], []]
  for (let f = 0; f < frames; f++) {
    const [ca, cb] = [la, lb].map(({ data, bins, n }, which) => {
      const chroma = new Float64Array(24)
      const bands = new Float64Array(EDGES.length - 1)
      for (let k = 2; k < bins - 1; k++) {
        const v = data[f * bins + k]!
        const hz = (k * rate) / n
        const band = EDGES.findIndex((e, i) => hz >= e && hz < EDGES[i + 1]!)
        if (band >= 0) bands[band]! += v * v
        if (hz < 60 || hz > 2200 || v < data[f * bins + k - 1]! || v < data[f * bins + k + 1]!) continue
        const l = Math.log(data[f * bins + k - 1]! + 1e-9)
        const r = Math.log(data[f * bins + k + 1]! + 1e-9)
        const p = 12 * Math.log2((((k + (0.5 * (l - r)) / (l - 2 * Math.log(v + 1e-9) + r || -1)) * rate) / n) / 32.703)
        const pitch = which === 0 ? toScale(((p % 12) + 12) % 12) : ((p % 12) + 12) % 12
        chroma[Math.round(pitch * 2) % 24]! += v
      }
      ;(which === 0 ? ea : eb).push(...bands)
      return chroma
    }) as [Float64Array, Float64Array]
    let [dot, aa, bb] = [0, 0, 0]
    for (let i = 0; i < 24; i++) {
      // A quarter tone to either side still counts as the same note.
      const wide = (c: Float64Array): number => c[i]! + 0.5 * (c[(i + 1) % 24]! + c[(i + 23) % 24]!)
      dot += wide(ca) * wide(cb)
      aa += wide(ca) ** 2
      bb += wide(cb) ** 2
    }
    const w = Math.sqrt(aa)
    same += w * (aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0)
    weight += w
  }
  return {
    beginnings: recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : 0,
    apart: 1000 * (distances[distances.length >> 1] ?? NaN), notes: weight > 0 ? same / weight : 1, bands: correlation(inDb(ea), inDb(eb)),
  }
}

const turn12 = (d: number): number => Math.abs(d - 12 * Math.round(d / 12))
const inDb = (powers: number[]): number[] => {
  const top = Math.max(...powers, 1e-12)
  return powers.map((p) => Math.max(-40, 10 * Math.log10(p / top + 1e-12)))
}
function correlation(a: number[], b: number[]): number {
  const mean = (x: number[]): number => x.reduce((s, v) => s + v, 0) / x.length
  const [ma, mb] = [mean(a), mean(b)]
  let [ab, aa, bb] = [0, 0, 0]
  a.forEach((x, i) => {
    ab += (x - ma) * (b[i]! - mb)
    aa += (x - ma) ** 2
    bb += (b[i]! - mb) ** 2
  })
  return ab / Math.sqrt(aa * bb + 1e-12)
}

/** Engraves a sound, plays the wall and compares. The sound is stretched the way the wall stretches it. */
export function roundTrip(sound: Float32Array, setting: Setting): { engraving: Engraving; back: Float32Array; original: Float32Array; likeness: Likeness } | null {
  const engraving = engraveSound({ left: sound, right: null, rate: 48000 }, { ...setting, height: 2, shift: 0, vessel: null, open: false })
  if (!engraving) return null
  const back = playBack(engraving, setting)
  const { from, seconds } = engraving
  const original = back.map((_, i) => {
    const at = from * 48000 + (i / back.length) * seconds * 48000
    const k = Math.floor(at)
    return (sound[k] ?? 0) + ((sound[k + 1] ?? 0) - (sound[k] ?? 0)) * (at - k)
  })
  return { engraving, back, original, likeness: likeness(original, back, 48000, setting.scale, setting.root) }
}
