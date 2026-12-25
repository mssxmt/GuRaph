import { COMB_ANGLE, type FrameState, type Vessel, type VesselRuntime, type Workshop } from '../core/contract.ts'
import { steady, wallPoint } from '../core/geometry.ts'
import { type Vec3, clamp, ease, frac, lerp, smoothstep } from '../core/math.ts'
import { FOOT_HZ, girthGainAt, octaves, teethOf } from '../core/pitch.ts'
import type { Rect } from './labels.ts'
import type { Listener, Strip } from './listener.ts'
import type { Spot } from './project.ts'
import { KANA, type Quill } from './quill.ts'
import { noteName } from './units.ts'

/** Seconds the wall takes to come off, and to go back. */
const OUT = 1.1
const BACK = 0.45
/** It stays this long in any case, and after that until nobody has looked at the vessel for a while. */
const AT_LEAST = 5
const LINGER = 2.2
/** The end of the loop comes off this much later than its beginning, as a share of the whole. */
const PEEL = 0.5
const TOP = 66
const SIDE = 44
/** Between a vessel and its sheet beside it: the scan still draws its ticks there, and the sheet has names on its left. */
const GAP = 92
/** Decibels at the edge of the little silhouette beside it. */
const GAIN_SPAN = 12
const GAIN_WIDTH = 11
/** Octaves shown at least; closer than that, a single mark would look like a slab. */
const LEAST_OCTAVES = 3

interface Sheet {
  id: number
  born: number
  seen: number
  /** 0 on the vessel … 1 flat. */
  out: number
  x: number
  y: number
  strips: Strip[]
  stale: boolean
  /** The part of the wall that is shown: where there is something, and a little around it. */
  low: number
  high: number
}

/**
 * The wall of a vessel, peeled off and rolled out flat beside it: across is time, up is pitch. Half of a turning wall is
 * always on the far side, and this is the only place where a whole loop can be seen at once.
 */
export interface Sheets {
  /** One at a time: the one before goes back to its vessel. */
  open(id: number, time: number): void
  /** Moves them, and tells where they are. `stay` keeps the last one out. */
  step(frame: FrameState, boxOf: (vessel: Vessel) => Rect | null, width: number, height: number, stay: boolean): Rect[]
  draw(frame: FrameState, spot: (p: Vec3) => Spot): void
}

function rangeOf(strips: readonly Strip[], span: number): [low: number, high: number] {
  if (strips.length === 0) return [0, 1]
  const around = 0.25 / span
  let low = Math.min(...strips.map((s) => s.v)) - around
  let high = Math.max(...strips.map((s) => s.v)) + around
  const more = Math.max(0, LEAST_OCTAVES / span - (high - low)) / 2
  low -= more
  high += more
  // Whatever would lie beyond the foot is shown above the marks instead, and the other way round.
  if (low < 0) [low, high] = [0, Math.min(1, high - low)]
  if (high > 1) [low, high] = [Math.max(0, low - high + 1), 1]
  return [low, high]
}

export function createSheets(quill: Quill, ear: Listener, workshop: Workshop): Sheets {
  const { pen, ink, light, line, write } = quill
  const sheets: Sheet[] = []
  let w = 0
  let h = 0
  workshop.subscribe((change) => {
    for (const s of sheets) if (!('id' in change) || change.id === s.id) s.stale = true
  })

  /** Above the vessel, where the sky is empty; beside it when it already fills the picture. */
  function placeFor(box: Rect, width: number, height: number): [number, number] {
    const above = box[1] - 40 - h
    if (above >= TOP) return [clamp((box[0] + box[2] - w) / 2, SIDE, width - w - SIDE), above]
    const beside = clamp((box[1] + box[3] - h) / 2, TOP, Math.max(TOP, height - h - 130))
    if (box[2] + GAP + w + SIDE <= width) return [box[2] + GAP, beside]
    if (box[0] - GAP - w >= SIDE) return [box[0] - GAP - w, beside]
    return [clamp((box[0] + box[2] - w) / 2, SIDE, width - w - SIDE), TOP]
  }

  return {
    open(id, time) {
      const old = sheets.findIndex((s) => s.id === id)
      const sheet = old < 0 ? { id, born: time, seen: time, out: 0, x: NaN, y: NaN, strips: [], stale: true, low: NaN, high: NaN } : sheets.splice(old, 1)[0]!
      sheet.born = sheet.seen = time
      sheets.push(sheet)
    },
    step(frame, boxOf, width, height, stay) {
      w = clamp(width * 0.27, 230, 430)
      h = w * 0.33
      const rects: Rect[] = []
      for (const s of [...sheets]) {
        const vessel = workshop.vessel(s.id)
        const box = vessel ? boxOf(vessel) : null
        if (frame.hover?.vessel === s.id || frame.contacts.some((c) => c.vessel === s.id)) s.seen = frame.time
        const last = s === sheets[sheets.length - 1]
        const wanted = box !== null && last && (stay || frame.time - s.born < AT_LEAST || frame.time - s.seen < LINGER)
        s.out = clamp(s.out + (wanted ? frame.dt / OUT : -frame.dt / BACK), 0, 1)
        if (!box || (!wanted && s.out === 0)) {
          sheets.splice(sheets.indexOf(s), 1)
          continue
        }
        if (s.stale) {
          s.strips = ear.unroll(s.id, vessel!.twist)
          s.stale = false
        }
        const [low, high] = rangeOf(s.strips, octaves(vessel!.height))
        s.low = Number.isNaN(s.low) ? low : ease(s.low, low, 6, frame.dt)
        s.high = Number.isNaN(s.high) ? high : ease(s.high, high, 6, frame.dt)
        const [x, y] = placeFor(box, width, height)
        s.x = Number.isNaN(s.x) ? x : ease(s.x, x, 9, frame.dt)
        s.y = Number.isNaN(s.y) ? y : ease(s.y, y, 9, frame.dt)
        rects.push([s.x - 34, s.y - 24, s.x + w + 34, s.y + h + 18])
      }
      return rects
    },
    draw(frame, spot) {
      for (const s of sheets) {
        const vessel = workshop.vessel(s.id)
        const now = frame.runtime.vessels.get(s.id)
        if (!vessel || !now) continue
        const shown = smoothstep(0.2, 0.9, s.out)
        quill.pane(s.x - 40, s.y - 28, w + 78, h + 52, shown)
        raster(s, vessel, now, shown)
        marks(s, vessel, now, frame.poses.get(s.id)?.lift ?? 0, spot)
        reader(s, vessel, now, shown)
      }
    },
  }

  function heightOf({ y, low, high }: Sheet, v: number): number {
    return y + h - ((v - low) / (high - low)) * h
  }

  /** Beats below, the key note in every octave on the left, and on the right the silhouette, which is the equaliser. */
  function raster(s: Sheet, vessel: Vessel, now: VesselRuntime, shown: number): void {
    const { x, y } = s
    pen.strokeStyle = ink(0.55 * shown)
    for (const [cx, sx] of [[x - 8, 1], [x + w + 8, -1]] as const)
      for (const [cy, sy] of [[y - 6, 1], [y + h + 6, -1]] as const) {
        pen.beginPath()
        pen.moveTo(cx + 8 * sx, cy)
        pen.lineTo(cx, cy)
        pen.lineTo(cx, cy + 8 * sy)
        pen.stroke()
      }
    const { beats } = vessel
    const every = beats > 16 ? 4 : beats < 1 ? beats : 1
    for (let b = 0; b <= beats + 1e-6; b += every) {
      const at = x + (b / beats) * w
      const strong = b % 4 === 0
      pen.strokeStyle = ink((strong ? 0.2 : 0.09) * shown)
      line(at, y, at, y + h)
      if (beats > 8 && !strong) continue
      pen.fillStyle = ink(0.5 * shown)
      write(String(b), at, y + h + 17, 8, 'center')
    }
    const teeth = teethOf(vessel, workshop.world)
    let labelled = Infinity
    for (let i = 0; i < teeth.n; i++) {
      if (teeth.v[i]! < s.low || teeth.v[i]! > s.high) continue
      const above = 12 * Math.log2(teeth.hz[i]! / FOOT_HZ) - workshop.world.root
      if (Math.abs(above - 12 * Math.round(above / 12)) > 0.02) continue
      const at = heightOf(s, teeth.v[i]!)
      pen.strokeStyle = ink(0.13 * shown)
      line(x, at, x + w, at)
      if (labelled - at < 10) continue
      labelled = at
      pen.fillStyle = ink(0.5 * shown)
      write(noteName(teeth.hz[i]!), x - 13, at + 3, 8, 'right')
    }
    const middle = x + w + 12 + GAIN_WIDTH
    pen.strokeStyle = ink(0.12 * shown)
    line(middle, y, middle, y + h)
    pen.strokeStyle = ink(0.6 * shown)
    pen.beginPath()
    for (let i = 0; i <= 32; i++) {
      const db = clamp(20 * Math.log10(girthGainAt(vessel.profile, lerp(s.low, s.high, i / 32))), -GAIN_SPAN, GAIN_SPAN)
      pen.lineTo(middle + (db / GAIN_SPAN) * GAIN_WIDTH, y + h - (i / 32) * h)
    }
    pen.stroke()
    pen.fillStyle = ink(0.95 * shown)
    write(vessel.name, x - 6, y - 14, 12, 'left', KANA)
    const after = x + pen.measureText(vessel.name).width + 6
    pen.fillStyle = ink(0.6 * shown)
    write(`${beats} 拍   ${now.rate > 1e-4 ? `${(1 / now.rate).toFixed(2)} 秒/周` : '静止'}`, after, y - 14, 9)
  }

  /** Each mark on its way from where it is on the wall to where it stands in the loop. */
  function marks(s: Sheet, vessel: Vessel, now: VesselRuntime, lift: number, spot: (p: Vec3) => Spot): void {
    for (const strip of s.strips) {
      const n = strip.levels.length
      const stride = Math.max(1, Math.floor(n / 40))
      const upper: [number, number][] = []
      const lower: [number, number][] = []
      let arrived = 0
      let peak = 0
      for (let i = 0; ; i = Math.min(n, i + stride)) {
        const level = strip.levels[Math.min(n - 1, i)]!
        const t = lerp(strip.from, strip.to, i / n)
        const e = smoothstep(0, 1, s.out * (1 + PEEL) - t * PEEL)
        let px = s.x + steady(t, vessel.lean) * w
        let py = heightOf(s, strip.v)
        if (e < 1) {
          const p = wallPoint(vessel, COMB_ANGLE + t - now.phase, strip.v, now.phase)
          const wall = spot([p[0], p[1] + lift, p[2]])
          px = lerp(wall.x, px, e)
          py = lerp(wall.y, py, e)
        }
        const half = (0.4 + 2.3 * level) * lerp(0.6, 1, e)
        upper.push([px, py - half])
        lower.push([px, py + half])
        arrived = Math.max(arrived, e)
        peak = Math.max(peak, level)
        if (i === n) break
      }
      pen.fillStyle = light(strip.clay, (0.35 + 0.65 * peak) * smoothstep(0.02, 0.3, arrived))
      pen.beginPath()
      for (const [px, py] of upper) pen.lineTo(px, py)
      for (const [px, py] of lower.reverse()) pen.lineTo(px, py)
      pen.fill()
    }
  }

  /** The comb: where in the loop it reads now, and what. */
  function reader(s: Sheet, vessel: Vessel, now: VesselRuntime, shown: number): void {
    const { id, x, y } = s
    const at = x + frac(steady(frac(now.phase), vessel.lean)) * w
    pen.strokeStyle = ink((now.burning ? 0.9 : 0.4) * shown)
    line(at, y - 6, at, y + h + 6)
    if (!now.burning) return
    for (const tone of ear.sounding(id)) {
      pen.fillStyle = light(tone.clay, shown)
      pen.beginPath()
      pen.arc(at, heightOf(s, tone.v), 1.6 + 2.6 * tone.height, 0, 2 * Math.PI)
      pen.fill()
    }
  }
}
