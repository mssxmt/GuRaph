import {
  CLAY_SPECS, COMB_ANGLE, type Contact, type FrameState, GOLD, type Link, SCAN_CLIMB, SCAN_SPEED, type Vessel,
  type VesselRuntime, type Workshop,
} from '../core/contract.ts'
import { HOVER, radiusAt, wallPoint } from '../core/geometry.ts'
import { TAU, type Vec3, clamp, ease, frac, lerp, smoothstep } from '../core/math.ts'
import { scaleSpec } from '../core/pitch.ts'
import { type Place, type Rect, type Tag, arrange } from './labels.ts'
import { Listener, type Reading, type Strike } from './listener.ts'
import { type Spot, lens } from './project.ts'
import { beats, clock, decibels, hertz, noteName } from './units.ts'

export interface Trace {
  /** 0 nothing but what is touched or scanned · 1 what sounds · 2 everything that is known. */
  density: number
  /** `behind` tells how bright the picture under this layer is at a point; without it the time of day has to do. */
  draw(frame: FrameState, cssWidth: number, cssHeight: number, dpr: number, behind?: (x: number, y: number) => number): void
}

const MONO = '"SF Mono", ui-monospace, Menlo, Consolas, monospace'
const KANA = '"Hiragino Sans", "Yu Gothic", "Noto Sans JP", sans-serif'
/** Seconds a note stays in the sky after it has sounded. */
const WAKE = 6.5
const READING = 4.2
const ROOTS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const GOLD_LIGHT: readonly [number, number, number] = [1, 0.72, 0.3]
/** Notes further apart than this many octaves belong to different figures even in one clay: a kick is not a hat. */
const FIGURE = 1.5
/** Levels below this are only the tail of a meter falling back; −80 dB would read as a sound. */
const QUIET = 0.0005
/** How dark a coloured line has to be to read as ink on the daylight ground. */
const DAY_INK = 0.13

/**
 * 1 light ink … 0 dark ink over a picture this bright. Both read equally well on 0.46; the change is quick because
 * anything in between would be grey on grey.
 */
export const inkOver = (brightness: number): number => 1 - smoothstep(0.43, 0.49, brightness)

interface Star extends Strike {
  born: number
  /** Where the mark met the comb. */
  at: Vec3
}
interface Echo {
  vessel: number
  born: number
  reading: Reading
}
interface Memory {
  stars: Star[]
  shown: number
  /** How much of the running figures is out; a scan's own reading takes their place while it lasts. */
  detail: number
  place: Place | null
  /** The side the figures are drawn on now, and how far below the lip they begin. */
  side: 1 | -1
  drop: number
  /** Fades while they change sides: gliding across the vessel they would be in the way. */
  there: number
}

/**
 * The measuring layer: what the machine knows about the piece, drawn thinly over it. Every figure is read from the
 * performance or from the clay; nothing here is there to look busy.
 */
export function createTrace(canvas: HTMLCanvasElement, workshop: Workshop): Trace {
  const pen = canvas.getContext('2d')!
  const ear = new Listener(workshop)
  const memory = new Map<number, Memory>()
  let echoes: Echo[] = []
  let brightness = (_x: number, _y: number): number => 0
  /** 1 light ink on a dark ground … 0 dark ink on a bright one, for whatever is drawn next. */
  let night = 0
  /** Where something is written already that the figures of the vessels have to leave room for. */
  let taken: Rect[] = []
  const inkFor = (x: number, y: number): void => {
    night = inkOver(brightness(x, y))
  }

  const recall = (id: number): Memory => {
    let m = memory.get(id)
    if (!m) memory.set(id, (m = { stars: [], shown: 0, detail: 1, place: null, side: 1, drop: NaN, there: 0 }))
    return m
  }
  const ink = (alpha: number): string => {
    const c = [lerp(24, 214, night), lerp(34, 230, night), lerp(48, 255, night)].map(Math.round)
    return `rgb(${c[0]} ${c[1]} ${c[2]} / ${clamp(alpha, 0, 1)})`
  }
  const light = (clay: number, alpha: number): string => {
    const rgb = clay === GOLD ? GOLD_LIGHT : (CLAY_SPECS[clay]?.light ?? GOLD_LIGHT)
    const deep = rgb.map((x) => x ** 2.2)
    const day = Math.min(1, DAY_INK / (0.21 * deep[0]! + 0.72 * deep[1]! + 0.07 * deep[2]!))
    const c = rgb.map((x, i) => Math.round(255 * lerp(day * deep[i]!, x, night) ** (1 / 2.2)))
    return `rgb(${c[0]} ${c[1]} ${c[2]} / ${clamp(alpha * lerp(1.3, 1, night), 0, 1)})`
  }
  const line = (x0: number, y0: number, x1: number, y1: number): void => {
    pen.beginPath()
    pen.moveTo(x0, y0)
    pen.lineTo(x1, y1)
    pen.stroke()
  }
  const write = (text: string, x: number, y: number, size = 10, align: CanvasTextAlign = 'left', family = MONO): void => {
    pen.font = `${family === KANA ? 400 : 500} ${size}px ${family}`
    pen.textAlign = align
    pen.fillText(text, x, y)
  }

  /** Written where it belongs; the figures of the vessels have to keep clear of it. */
  const note = (text: string, x: number, y: number, size = 10, align: CanvasTextAlign = 'left'): void => {
    write(text, x, y, size, align)
    const w = pen.measureText(text).width
    const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
    taken.push([left - 4, y - size - 2, left + w + 4, y + 4])
  }

  /** Makes room in the drawing itself, so figures stay legible without a panel behind them. */
  const hush = (x: number, y: number, w: number, h: number): void => {
    pen.save()
    pen.globalCompositeOperation = 'destination-out'
    const soft = pen.createLinearGradient(x, 0, x + w, 0)
    for (const [at, alpha] of [[0, 0], [0.06, 0.88], [0.86, 0.88], [1, 0]] as const) soft.addColorStop(at, `rgb(0 0 0 / ${alpha})`)
    pen.fillStyle = soft
    pen.fillRect(x, y, w, h)
    pen.restore()
  }

  const trace: Trace = {
    density: 1,
    draw(frame, width, height, dpr, behind) {
      const w = Math.round(width * dpr)
      const h = Math.round(height * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      pen.setTransform(dpr, 0, 0, dpr, 0, 0)
      pen.clearRect(0, 0, width, height)
      pen.lineWidth = 1
      pen.textBaseline = 'alphabetic'
      const byTheClock = 1 - smoothstep(0.25, 0.6, frame.dusk)
      brightness = behind ?? (() => byTheClock)

      const spot = lens(frame.camera, width, height)
      for (const s of ear.follow(frame.runtime, workshop)) remember(s, frame)
      for (const id of memory.keys()) if (!workshop.vessel(id)) memory.delete(id)
      listenForEchoes(frame)

      taken = frame.tiles.filter((t) => t.alpha > 0.1).map((t): Rect => [t.x - 8, t.y - 8, t.x + t.w + 8, t.y + t.h + 8])
      if (trace.density > 0) {
        const arriving = new Map<number, number>()
        for (const link of workshop.world.links) edge(link, frame, spot, arriving)
        ruler(frame, width)
      }
      const labels: Label[] = []
      for (const vessel of workshop.world.vessels) {
        const now = frame.runtime.vessels.get(vessel.id)
        if (!now) continue
        if (trace.density > 0) {
          wake(vessel, frame, spot)
          comb(vessel, now, frame, spot)
        }
        const label = tracker(vessel, now, frame, spot)
        if (label) labels.push(label)
      }
      settle(labels, width, height, frame.dt)
      for (const e of echoes) reading(e, frame, spot)
      for (const c of frame.contacts) finger(c, frame, spot, width)
    },
  }
  return trace

  function lift(vessel: Vessel, frame: FrameState): number {
    return frame.poses.get(vessel.id)?.lift ?? 0
  }

  function onComb(vessel: Vessel, now: VesselRuntime, v: number, out: number, frame: FrameState): Vec3 {
    const p = wallPoint(vessel, COMB_ANGLE, v, now.phase)
    return [p[0] + Math.sin(COMB_ANGLE * TAU) * out, p[1] + lift(vessel, frame), p[2] + Math.cos(COMB_ANGLE * TAU) * out]
  }

  function remember(strike: Strike, frame: FrameState): void {
    const vessel = workshop.vessel(strike.vessel)
    const now = frame.runtime.vessels.get(strike.vessel)
    if (!vessel || !now) return
    const { stars } = recall(strike.vessel)
    stars.push({ ...strike, born: frame.time, at: onComb(vessel, now, strike.v, 0.1, frame) })
    if (stars.length > 64) stars.splice(0, stars.length - 64)
  }

  // -- the sky of notes --------------------------------------------------------------------------------------------

  /** Notes leave the comb and drift away from it: across is time, up is pitch, so a phrase stays legible as a figure. */
  function wake(vessel: Vessel, frame: FrameState, spot: (p: Vec3) => Spot): void {
    const { stars } = recall(vessel.id)
    while (stars.length > 0 && frame.time - stars[0]!.born > WAKE) stars.shift()
    const last = new Map<number, { x: number; y: number; age: number; force: number; octave: number }[]>()
    const names: { x: number; y: number }[] = []
    for (let i = stars.length - 1; i >= 0; i--) {
      const s = stars[i]!
      const age = frame.time - s.born
      const life = 1 - age / WAKE
      const p = spot([s.at[0] - 0.34 * age ** 0.9, s.at[1] + 0.012 * age * age, s.at[2]])
      if (p.scale === 0) continue
      inkFor(p.x, p.y)
      const force = Math.min(1, s.force)
      const alpha = life ** 1.6 * (0.35 + 0.65 * force)
      const octave = Math.log2(s.hz)
      const later = last.get(s.clay) ?? []
      const next = later.find((n) => Math.abs(n.octave - octave) < FIGURE)
      if (next && age - next.age < 1.6 && s.clay !== GOLD) {
        pen.strokeStyle = light(s.clay, 0.42 * alpha * Math.min(1, next.force + 0.3))
        line(p.x, p.y, next.x, next.y)
      }
      last.set(s.clay, [{ x: p.x, y: p.y, age, force, octave }, ...later.slice(0, 5)])
      const flash = Math.exp(-age * 7)
      const r = (0.6 + 1.7 * force) * (0.6 + 0.4 * life) + 3.5 * flash * force
      pen.fillStyle = light(s.clay, Math.min(1, alpha + flash))
      pen.beginPath()
      pen.arc(p.x, p.y, r, 0, TAU)
      pen.fill()
      if (force > 0.7 && age > 0.15) {
        pen.strokeStyle = light(s.clay, 0.35 * alpha)
        const arm = 5 * life
        line(p.x - arm, p.y, p.x + arm, p.y)
        line(p.x, p.y - arm, p.x, p.y + arm)
      }
      if (age < 1.8 && s.clay !== GOLD && p.scale > 60 && !names.some((n) => Math.abs(n.x - p.x) < 30 && Math.abs(n.y - p.y) < 12)) {
        names.push(p)
        pen.fillStyle = light(s.clay, 0.9 * (1 - age / 1.8))
        write(noteName(s.hz), p.x - 7, p.y - 6, 9, 'right')
      }
    }
  }

  /** The teeth themselves, each reaching out as far as the clay under it is thick. */
  function comb(vessel: Vessel, now: VesselRuntime, frame: FrameState, spot: (p: Vec3) => Spot): void {
    const alpha = now.glow
    if (alpha < 0.02) return
    const foot = spot(onComb(vessel, now, 0, 0.13, frame))
    if (foot.scale === 0) return
    inkFor(foot.x, foot.y)
    pen.strokeStyle = ink(0.16 * alpha)
    pen.beginPath()
    for (let i = 0; i <= 16; i++) {
      const p = spot(onComb(vessel, now, i / 16, 0.13, frame))
      if (i === 0) pen.moveTo(p.x, p.y)
      else pen.lineTo(p.x, p.y)
    }
    pen.stroke()
    for (const s of ear.sounding(vessel.id)) {
      const p = spot(onComb(vessel, now, s.v, 0.13, frame))
      const reach = (4 + 22 * s.height) * clamp(p.scale / 150, 0.5, 1.6)
      inkFor(p.x - reach, p.y)
      pen.strokeStyle = light(s.clay, alpha * (0.35 + 0.65 * s.height))
      pen.lineWidth = 1 + s.height * 0.8
      line(p.x, p.y, p.x - reach, p.y)
    }
    pen.lineWidth = 1
  }

  // -- vessels -----------------------------------------------------------------------------------------------------

  interface Label extends Tag {
    memory: Memory
    /** Who gets to choose first. */
    rank: number
    paint(side: 1 | -1, top: number, shown: number): void
  }

  function bounds(vessel: Vessel, frame: FrameState, spot: (p: Vec3) => Spot): [number, number, number, number] | null {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    const up = lift(vessel, frame)
    for (let i = 0; i <= 6; i++) {
      const v = i / 6
      const r = radiusAt(vessel.profile, v) + 0.05
      for (let a = 0; a < 8; a++) {
        const p = spot([vessel.x + Math.sin((a / 8) * TAU) * r, HOVER + v * vessel.height + up, vessel.z + Math.cos((a / 8) * TAU) * r])
        if (p.scale === 0) return null
        x0 = Math.min(x0, p.x)
        x1 = Math.max(x1, p.x)
        y0 = Math.min(y0, p.y)
        y1 = Math.max(y1, p.y)
      }
    }
    return [x0, y0, x1, y1]
  }

  function tracker(vessel: Vessel, now: VesselRuntime, frame: FrameState, spot: (p: Vec3) => Spot): Label | null {
    const m = recall(vessel.id)
    const near = frame.hover?.vessel === vessel.id || frame.contacts.some((c) => c.vessel === vessel.id)
    const wanted = trace.density >= 2 || near ? 1 : trace.density === 0 ? 0 : now.burning ? 0.85 : now.cooling > 0 ? 0.6 : 0.45
    const answering = echoes.some((e) => frame.time - e.born < READING - 0.6)
    m.shown = ease(m.shown, wanted, 7, frame.dt)
    m.detail = ease(m.detail, answering || m.place?.short ? 0 : 1, 9, frame.dt)
    if (m.shown < 0.02) return null
    const box = bounds(vessel, frame, spot)
    if (!box) return null
    const pad = 9
    const [x0, y0, x1, y1] = [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad]
    const arm = clamp((x1 - x0) * 0.09, 5, 14)
    for (const [x, y, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
      inkFor(x, y)
      pen.strokeStyle = ink(0.5 * m.shown)
      pen.beginPath()
      pen.moveTo(x + arm * sx, y)
      pen.lineTo(x, y)
      pen.lineTo(x, y + arm * sy)
      pen.stroke()
    }

    const full = trace.density >= 2 || near
    const running = now.burning ? 28 : now.cooling > 0 ? 14 : 0
    const height = 16 + running + (full ? 36 : 0)
    const width = full ? 134 : running ? 112 : 14 * vessel.name.length + 8
    const paint = (side: 1 | -1, top: number, visible: number): void => {
      const x = side === 1 ? x1 + 18 : x0 - 18
      const y = top + 13
      const align: CanvasTextAlign = side === 1 ? 'left' : 'right'
      inkFor(x + 50 * side, y + 10)
      if (m.detail > 0.3) hush(side === 1 ? x - 4 : x - width, top + 1, width + 4, (height + 2) * m.detail)
      pen.strokeStyle = ink(0.3 * visible)
      pen.beginPath()
      pen.moveTo(side === 1 ? x1 : x0, clamp(y - 4, y0 + arm, y1 - arm))
      pen.lineTo(x - 7 * side, y - 4)
      pen.lineTo(x - 3 * side, y - 4)
      pen.stroke()
      pen.fillStyle = ink(0.95 * visible)
      write(vessel.name, x, y, 13, align, KANA)
      if (m.detail < 0.02) return
      const shown = visible * m.detail
      let at = y + 15
      const row = (text: string, alpha = 0.62): void => {
        pen.fillStyle = ink(alpha * shown)
        write(text, x, at, 10, align)
        at += 13
      }
      if (now.burning) {
        const here = frac(now.phase) * vessel.beats
        row(`${beats(here)} / ${vessel.beats}${Number.isFinite(now.turnsLeft) ? `  残 ${now.turnsLeft.toFixed(1)}` : ''}`)
        const top = ear.sounding(vessel.id)[0]
        if (top) {
          pen.fillStyle = light(top.clay, 0.95 * shown)
          write(`${noteName(top.hz)}  ${hertz(top.hz)} Hz`, x, at, 10, align)
        }
        at += 13
      } else if (now.cooling > 0) row(`冷却 ${(now.cooling * 100).toFixed(0)} %`)
      if (full) {
        row(`${Math.abs(now.rate).toFixed(3)} 回/秒   ${now.level > QUIET ? decibels(now.level) : '—'} dB`)
        row(`熱 ${(vessel.heat + now.gust.heat).toFixed(2)}   濡 ${vessel.wet.toFixed(2)}`)
        meters(now, x, at - 6, side, shown)
        at += 10
      }
    }
    const wake: Rect | null = now.burning && trace.density > 0 ? [x0 - 120, y0, x0, y1] : null
    return { memory: m, id: vessel.id, box: [x0, y0, x1, y1], wake, width, height, least: 16, rank: near ? 2 : now.burning ? 1 : 0, paint }
  }

  function meters(now: VesselRuntime, x: number, y: number, side: 1 | -1, shown: number): void {
    ;[now.low, now.mid, now.high].forEach((level, i) => {
      const from = x + i * 26 * side
      pen.strokeStyle = ink(0.2 * shown)
      line(from, y, from + 22 * side, y)
      pen.strokeStyle = ink(0.95 * shown)
      if (level > 0.01) line(from, y, from + 22 * Math.min(1, level) * side, y)
    })
  }

  /** Everybody's figures where there is room for them; the most important ones choose first and are drawn last. */
  function settle(labels: Label[], width: number, height: number, dt: number): void {
    labels.sort((a, b) => b.rank - a.rank || a.id - b.id)
    const before = new Map<number, Place>()
    for (const { id, memory: { place } } of labels) if (place) before.set(id, place)
    const places = arrange(labels, taken, width, height, before)
    for (const { id, memory: m, box, paint } of labels.reverse()) {
      const to = places.get(id)
      if (!to) continue
      const drop = to.y - box[1]
      const stays = m.place !== null && m.side === to.side
      m.place = to
      m.there = ease(m.there, stays ? 1 : 0, stays ? 9 : 16, dt)
      if (stays) m.drop = ease(m.drop, drop, 12, dt)
      else if (m.there < 0.06 || Number.isNaN(m.drop)) {
        m.side = to.side
        m.drop = drop
      }
      paint(m.side, box[1] + m.drop, m.shown * m.there)
    }
  }

  // -- edges -------------------------------------------------------------------------------------------------------

  function edge(link: Link, frame: FrameState, spot: (p: Vec3) => Spot, arriving: Map<number, number>): void {
    const from = workshop.vessel(link.from)
    const to = workshop.vessel(link.to)
    if (!from || !to) return
    if (link.kind === 'fire') {
      const n = link.path.length / 2
      if (n < 2) return
      const embers = frame.runtime.embers.filter((e) => e.link === link.id)
      const m = Math.floor(n / 2)
      const p = spot([link.path[2 * m]!, 0.02, link.path[2 * m + 1]!])
      inkFor(p.x + 20, p.y - 10)
      pen.fillStyle = embers.length > 0 ? light(2, 0.95) : ink(trace.density >= 2 ? 0.6 : 0.36)
      const odds = link.amount < 0.995 ? `  ${Math.round(link.amount * 100)} %` : ''
      const left = embers.length > 0 ? (1 - Math.max(...embers.map((e) => e.t))) * link.beats : link.beats
      note(`${embers.length > 0 ? '−' : ''}${left.toFixed(embers.length > 0 ? 2 : 0)} 拍${odds}`, p.x + 8, p.y - 6)
      return
    }
    if (trace.density < 2) return
    // Over the mouth it enters: the space between two vessels belongs to their own figures.
    const p = spot([to.x, to.height + HOVER + lift(to, frame), to.z])
    if (p.scale === 0) return
    const row = arriving.get(to.id) ?? 0
    arriving.set(to.id, row + 1)
    const flow = frame.runtime.streams.get(link.id) ?? 0
    const what = { mouth: '熱', rim: 'ねじれ', body: '胴', foot: '回転' }[link.zone]
    inkFor(p.x, p.y - 38 - row * 14)
    pen.fillStyle = ink(0.6)
    note(
      link.kind === 'water' ? `水 ${flow > QUIET ? `${decibels(flow)} dB` : '—'}` : `風 → ${what} ${link.amount.toFixed(2)}`,
      p.x, p.y - 34 - row * 14, 10, 'center',
    )
  }

  // -- the world ---------------------------------------------------------------------------------------------------

  /** Beats pass under a fixed mark; under them, one row per vessel shows where its loop begins again. */
  function ruler(frame: FrameState, width: number): void {
    const { runtime } = frame
    const { world } = workshop
    const y = 30
    const gap = 24
    const centre = width / 2
    const half = Math.min(width * 0.3, 420)
    const alpha = runtime.playing ? 0.8 : 0.35
    const fade = (x: number): number => (1 - (Math.abs(x - centre) / half) ** 2) * alpha
    const first = Math.ceil(runtime.beat - half / gap)
    for (let b = first; b <= runtime.beat + half / gap; b++) {
      const x = centre + (b - runtime.beat) * gap
      const bar = b % 4 === 0
      if (b < 0) continue
      inkFor(x, y - 5)
      pen.strokeStyle = ink((bar ? 0.75 : 0.35) * fade(x))
      line(x, y - (bar ? 7 : 3), x, y)
      if (bar) {
        pen.fillStyle = ink(0.55 * fade(x))
        write(String(b), x, y - 11, 9, 'center')
      }
    }
    inkFor(centre, y + 5)
    pen.fillStyle = ink(alpha)
    pen.beginPath()
    pen.moveTo(centre, y + 2)
    pen.lineTo(centre - 3.5, y + 8)
    pen.lineTo(centre + 3.5, y + 8)
    pen.fill()
    let row = 0
    for (const v of world.vessels) {
      const now = runtime.vessels.get(v.id)
      if (!now?.burning || Math.abs(now.rate) > 4) continue
      const ly = y + 14 + row++ * 5
      const span = (v.beats / Math.max(0.01, v.speed)) * gap
      if (span < 5) continue
      for (let k = Math.ceil(now.phase - (half / span)); k <= now.phase + half / span; k++) {
        const x = centre + (k - now.phase) * span
        const end = Math.min(centre + half, x + span - 3)
        if (end <= x) continue
        inkFor((x + end) / 2, ly)
        pen.strokeStyle = light(v.body, 0.5 * Math.max(0, fade(x + span / 2)) + 0.12)
        line(Math.max(centre - half, x), ly, end, ly)
      }
      if (row > 11) break
    }
    taken.push([centre - half, 0, centre + half, y + 18 + row * 5], [0, 0, 130, 76], [width - 220, 0, width, y + 8])

    inkFor(70, y)
    pen.fillStyle = ink(0.75 * alpha)
    write(`${world.bpm.toFixed(1)}  ${ROOTS[world.root]} ${scaleSpec(world.scale).name}`, 24, y, 10, 'left')
    inkFor(width - 90, y)
    pen.fillStyle = ink(0.75 * alpha)
    write(`${beats(runtime.beat)}   ${clock((runtime.beat * 60) / world.bpm)}   ${runtime.level > QUIET ? decibels(runtime.level) : '  —'} dB`, width - 24, y, 10, 'right')
  }

  // -- touch and scan ----------------------------------------------------------------------------------------------

  function finger(c: Contact, frame: FrameState, spot: (p: Vec3) => Spot, width: number): void {
    const vessel = workshop.vessel(c.vessel)
    const now = frame.runtime.vessels.get(c.vessel)
    if (!vessel || !now) return
    const world = wallPoint(vessel, c.angle, c.v, now.phase)
    const p = spot([world[0], world[1] + lift(vessel, frame), world[2]])
    if (p.scale === 0) return
    const r = Math.max(7, c.radius * p.scale)
    inkFor(p.x, p.y)
    pen.strokeStyle = ink(0.85)
    pen.beginPath()
    pen.arc(p.x, p.y, r, 0, TAU)
    pen.stroke()
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) line(p.x + dx * (r - 3), p.y + dy * (r - 3), p.x + dx * (r + 6), p.y + dy * (r + 6))
    // Pressure as an arc that closes.
    pen.lineWidth = 2
    pen.beginPath()
    pen.arc(p.x, p.y, r + 3, -TAU / 4, -TAU / 4 + TAU * clamp(c.pressure, 0, 1))
    pen.stroke()
    pen.lineWidth = 1
    const tooth = ear.tooth(vessel.id, c.v)
    const u = frac(c.angle - COMB_ANGLE - (vessel.twist + now.gust.twist) * (c.v - 0.5) + now.phase)
    const side = p.x + 170 > width ? -1 : 1
    const x = p.x + (r + 30) * side
    const y = p.y - r - 16
    pen.strokeStyle = ink(0.5)
    pen.beginPath()
    pen.moveTo(p.x + r * 0.72 * side, p.y - r * 0.72)
    pen.lineTo(x - 5 * side, y - 3)
    pen.stroke()
    const align: CanvasTextAlign = side === 1 ? 'left' : 'right'
    inkFor(x + 50 * side, y)
    pen.fillStyle = ink(1)
    if (tooth) write(`${noteName(tooth.hz)}  ${hertz(tooth.hz)} Hz`, x, y, 11, align)
    pen.fillStyle = ink(0.65)
    write(`${beats(u * vessel.beats)} / ${vessel.beats} 拍`, x, y + 14, 10, align)
    if (c.by) write(c.by, x, y - 14, 10, align)
  }

  function listenForEchoes(frame: FrameState): void {
    for (const scan of frame.scans)
      for (const vessel of workshop.world.vessels) {
        const reached = scan.radius - Math.hypot(vessel.x - scan.x, vessel.z - scan.z)
        const fresh = reached >= 0 && reached < SCAN_SPEED * Math.max(0.05, frame.dt * 1.5)
        if (fresh && !echoes.some((e) => e.vessel === vessel.id && frame.time - e.born < 0.3))
          echoes.push({ vessel: vessel.id, born: frame.time - reached / SCAN_SPEED, reading: ear.survey(vessel.id, vessel.beats) })
      }
    echoes = echoes.filter((e) => frame.time - e.born < READING && workshop.vessel(e.vessel))
  }

  /** What came back from the wall, line by line as the scan climbs, then the sum of it. */
  function reading(echo: Echo, frame: FrameState, spot: (p: Vec3) => Spot): void {
    const vessel = workshop.vessel(echo.vessel)
    const now = frame.runtime.vessels.get(echo.vessel)
    if (!vessel || !now) return
    const age = frame.time - echo.born
    const line01 = clamp(age / SCAN_CLIMB, 0, 1)
    const alpha = clamp((READING - age) / 0.8, 0, 1)
    const up = lift(vessel, frame)
    const edgeAt = (v: number, side: 1 | -1): Spot =>
      spot([
        vessel.x + side * (radiusAt(vessel.profile, v) + 0.06) * Math.cos(frame.camera.yaw * TAU),
        HOVER + v * vessel.height + up,
        vessel.z - side * (radiusAt(vessel.profile, v) + 0.06) * Math.sin(frame.camera.yaw * TAU),
      ])
    if (line01 < 1) {
      const [a, b] = [edgeAt(line01, -1), edgeAt(line01, 1)]
      inkFor(a.x - 20, a.y)
      pen.strokeStyle = ink(0.9)
      line(a.x - 26, a.y, a.x - 4, a.y)
      line(b.x + 4, b.y, b.x + 26, b.y)
      pen.fillStyle = ink(0.9)
      write(`${Math.round(line01 * 100)}`.padStart(3, '0'), a.x - 30, a.y + 3, 9, 'right')
    }
    let labelled = Infinity
    for (const t of echo.reading.teeth) {
      if (t.v > line01) break
      const p = edgeAt(t.v, 1)
      const since = age - t.v * SCAN_CLIMB
      const flash = Math.exp(-since * 5)
      const length = (6 + 46 * t.peak) * smoothstep(0, 0.12, since)
      inkFor(p.x + length, p.y)
      pen.strokeStyle = light(t.clay, alpha * (0.55 + 0.45 * flash))
      line(p.x, p.y, p.x + length, p.y)
      if (labelled - p.y < 11) continue
      labelled = p.y
      pen.fillStyle = light(t.clay, alpha * (0.6 + 0.4 * flash))
      write(`${noteName(t.hz)} ${t.peak.toFixed(2)}${t.marks > 1 ? ` ×${t.marks}` : ''}`, p.x + length + 5, p.y + 3, 9)
    }
    if (line01 >= 1) {
      const { reading: r } = echo
      const p = edgeAt(0, 1)
      inkFor(p.x + 60, p.y + 16)
      pen.fillStyle = ink(0.9 * alpha * smoothstep(0, 0.25, age - SCAN_CLIMB))
      const text = r.marks > 0
        ? `跡 ${r.marks}   ${r.density.toFixed(1)} /拍   ${noteName(r.lowest)} – ${noteName(r.highest)}`
        : r.teeth.length > 0 ? `持続 ${r.teeth.length}   ${noteName(r.lowest)} – ${noteName(r.highest)}` : '跡なし'
      write(text, p.x + 6, p.y + 20, 10)
    }
  }
}
