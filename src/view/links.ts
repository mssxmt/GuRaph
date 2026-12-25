import { type FrameState, type Link, type LinkKind, MAX_LINKS } from '../core/contract.ts'
import { HOVER } from '../core/geometry.ts'
import { TAU, type Vec3, add, clamp, cross, ease, lerp, normalize, scale, smoothstep, sub } from '../core/math.ts'
import { type Stance, arch, axisOf, linkCurve, mouthOf, radiusOf, wallOf, zoneHeight } from '../hands/stance.ts'
import { Batch, type GL, type Program, createTexture, instanced, post } from './gl.ts'
import type { Needles } from './needles.ts'
import { MAX_EMBERS } from './shaders/common.ts'
import {
  DROP_FRAG, DROP_VERT, FLOW, GROOVE_FRAG, GROOVE_VERT, STREAM_FRAG, STREAM_VERT, TORN, TRAVEL, TUBE,
} from './shaders/links.ts'
import { type Head, type Trail, along, followHeads, hash, trailOf } from './trails.ts'

/** Water that is still in the hand has a row of its own behind those of the finished edges. */
const DRAFT = MAX_LINKS
const TICK = 1 / 60

/** What an edge has to know about each of its ends. */
export interface End {
  at: Stance
  needles: Needles
  level: number
  rate: number
  presence: number
}

interface Groove {
  mark: number
  trail: Trail | null
  heads: Head[]
}
interface Stream {
  row: number
  color: [number, number, number]
  /** Colour and level of what was poured, newest at `clock`; the same that the texture holds. */
  past: Float32Array
}

export interface Weave {
  /** x, y, z, strength of the fires that are under way. */
  readonly embers: Float32Array
  readonly burning: number
  /** Brings the edges up to date. Adds the threads of the wind to `lines` and sparks to `glows`. */
  gather(frame: FrameState, links: readonly Link[], bpm: number, ends: ReadonlyMap<number, End>, lines: Batch, glows: Batch): void
  /** Over the developed picture, blending premultiplied colour. */
  draw(): void
  /** Draws nothing with each of its programs, so that they are ready when they are needed. */
  rehearse(): void
}

export function createWeave(
  gl: GL, program: (name: string, vertex: string, fragment: string) => Program,
  sheet: (size: readonly [number, number]) => { vao: WebGLVertexArrayObject; count: number }, unit: number,
): Weave {
  const groove = program('groove', GROOVE_VERT, GROOVE_FRAG)
  const stream = program('stream', STREAM_VERT, STREAM_FRAG)
  const pieces = new Batch(gl, 20, 512)
  const piecesVao = instanced(gl, pieces, [4, 4, 4, 4, 4])
  const drop = program('drop', DROP_VERT, DROP_FRAG)
  const drops = new Batch(gl, 8, 64)
  const dropsVao = instanced(gl, drops, [4, 4])
  const tube = sheet(TUBE)
  gl.activeTexture(gl.TEXTURE0 + unit)
  const poured = createTexture(gl, { width: FLOW, height: MAX_LINKS + 1, format: gl.RGBA16F, wrapS: gl.REPEAT })
  const now = new Float32Array((MAX_LINKS + 1) * 4)

  const grooves = new Map<number, Groove>()
  const streams = new Map<number, Stream>()
  const embers = new Float32Array(MAX_EMBERS * 4)
  let burning = 0
  let clock = 0
  let written = -1
  let pours: { row: number; from: Vec3; over: Vec3; to: Vec3; length: number; amount: number; loose: boolean }[] = []

  const rowOf = (id: number): Stream => {
    let s = streams.get(id)
    if (!s) {
      const taken = new Set([...streams.values()].map((x) => x.row))
      let row = 0
      while (taken.has(row)) row++
      streams.set(id, (s = { row: Math.min(row, MAX_LINKS - 1), color: [0.8, 0.92, 1], past: new Float32Array(FLOW * 4) }))
    }
    return s
  }

  /** A path may be replaced or moved point by point; the sum over it notices either. */
  const markOf = (path: readonly number[]): number => path.reduce((sum, x, i) => sum * 0.97 + x * (1 + (i % 7)), path.length)

  function cut(g: Groove, link: Pick<Link, 'path' | 'amount' | 'beats'>, bpm: number, presence: number, warm: number): void {
    const { trail } = g
    if (!trail) return
    const [a, b] = g.heads
    const { points, n, length } = trail
    const seconds = (Math.max(0.25, link.beats) * 60) / bpm
    for (let i = 0; i + 1 < n; i++) {
      const o = i * 4
      pieces.push(
        points[o]!, points[o + 1]!, points[o + 4]!, points[o + 5]!,
        points[o + 2]!, points[o + 3]!, points[o + 6]!, points[o + 7]!,
        (i / (n - 1)) * length, ((i + 1) / (n - 1)) * length, length, link.amount,
        a ? a.at * length : -1, a?.gone ?? 0, b ? b.at * length : -1, b?.gone ?? 0,
        seconds, presence, warm, 0,
      )
    }
  }

  function light(x: number, z: number, power: number, time: number, glows: Batch, seconds: number, trail: Trail | null, at: number): void {
    if (burning >= MAX_EMBERS) return
    const flicker = 0.82 + 0.3 * hash(Math.floor(time * 24) + burning * 17)
    embers.set([x, 0.055, z, power * flicker], burning * 4)
    burning++
    glows.push(x, 0.03, z, 0.34, 1.0 * power * 9, 0.56 * power * 9, 0.26 * power * 9, 0, 0, burning, 0, 0)
    glows.push(x, 0.03, z, 0.09, 1.0 * power * 34, 0.86 * power * 34, 0.66 * power * 34, 0, 0, burning, 0, 0)
    // Sparks keep flying from where the fire was when they left it.
    for (let j = 0; j < 9; j++) {
      const life = 0.35 + 0.5 * hash(j * 3.7)
      const born = Math.floor(time / life + j * 0.37)
      const age = (time / life + j * 0.37 - born) * life
      const from = trail ? along(trail, at - age / seconds) : ([x, z] as const)
      const a = hash(born * 7.1 + j) * TAU
      const out = (0.1 + 0.35 * hash(born * 3.3 + j)) * age
      const y = 0.03 + (0.7 + 0.8 * hash(born + j * 5.1)) * age - 1.5 * age * age
      if (y < 0) continue
      const k = (1 - age / life) ** 1.5 * power * 22
      glows.push(from[0] + Math.sin(a) * out, y, from[1] + Math.cos(a) * out, 0.022, k, k * 0.5, k * 0.16, 0, 0, j, 0, 0)
    }
  }

  function pour(row: number, from: Vec3, to: Vec3, top: number, amount: number, loose: boolean, time: number): void {
    const over: Vec3 = [(from[0] + to[0]) / 2, 2 * top - (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
    const points = arch(from, to, top, 24)
    let length = 0
    for (let i = 1; i < points.length; i++) length += Math.hypot(...sub(points[i]!, points[i - 1]!))
    length = Math.max(0.05, length)
    pours.push({ row, from, over, to, length, amount, loose })
    if (loose) return
    const past = [...streams.values()].find((s) => s.row === row)?.past
    const apart = 0.235
    const first = Math.ceil((-time * length) / TRAVEL / apart)
    for (let k = first; ; k++) {
      const t = ((k * apart) / length) + time / TRAVEL
      if (t > 1) break
      const o = ((((Math.floor(clock / TICK) - Math.round(t * TRAVEL * 60)) % FLOW) + FLOW) % FLOW) * 4
      const [r, g, b, level] = past ? [past[o]!, past[o + 1]!, past[o + 2]!, past[o + 3]!] : [0.6, 0.85, 1, 0]
      const torn = 1 - smoothstep(TORN, 0.05, level)
      const size = 0.05 * lerp(0.55, 1, amount) * (0.5 + 0.6 * hash(k + row * 13.7)) * torn * smoothstep(0, 0.08, t) * smoothstep(1, 0.93, t)
      if (size < 0.003) continue
      const u = 1 - t
      const at = (i: 0 | 1 | 2): number => u * u * from[i] + 2 * t * u * over[i] + t * t * to[i]
      const stray = 0.05 * (hash(k * 1.7 + row) - 0.5)
      drops.push(at(0) + stray, at(1) + 0.03 * Math.sin(time * 1.3 + k * 2.1), at(2) - stray, size, r, g, b, level)
    }
  }

  /** Threads that run along the arc, part before the wall and lie down around it at the height of the zone. */
  function blow(curve: readonly Vec3[], amount: number, force: number, rate: number, target: { at: Stance; v: number } | null, frame: FrameState, lines: Batch, seed: number): void {
    const n = 40
    const day = (1 - clamp(frame.dusk, 0, 1)) ** 2.1
    const night = smoothstep(0.1, 0.8, frame.dusk)
    const threads = 5 + Math.round(6 * amount)
    const speed = 0.35 + 0.9 * Math.min(1, Math.abs(rate) * 2) + 0.5 * force
    const start = curve[0]!
    const end = curve[curve.length - 1]!
    const heading = normalize(sub(end, start))
    const side = normalize(cross(heading, [0, 1, 0]))
    const at = (t: number): Vec3 => {
      const x = clamp(t, 0, 1) * (curve.length - 1)
      const i = Math.min(curve.length - 2, Math.floor(x))
      const [a, b] = [curve[i]!, curve[i + 1]!]
      return [lerp(a[0], b[0], x - i), lerp(a[1], b[1], x - i), lerp(a[2], b[2], x - i)]
    }
    const [ax, az] = target ? axisOf(target.at, target.v) : [0, 0]
    const reach = target ? radiusOf(target.at, target.v) : 0
    const facing = target ? Math.atan2(end[0] - ax, end[2] - az) / TAU : 0
    for (let j = 0; j < threads; j++) {
      const phase = j / threads
      const loose = 0.55 + 0.75 * hash(j * 5.3 + seed)
      const turn = 0.8 + 0.5 * hash(j * 2.9 + seed)
      const place = (t: number): Vec3 => {
        const main = at(target ? t / 0.8 : t)
        const a = TAU * (phase + turn * t - frame.time * 0.09)
        const wide = (0.03 + 0.12 * amount) * loose * (target ? Math.sin(Math.PI * clamp(t / 0.86, 0, 1)) ** 0.7 : Math.sqrt(t))
        const sway = Math.cos(a) * wide
        const p = add(add(main, scale(side, sway)), [0, Math.sin(a) * wide * 0.7, 0])
        if (!target || t < 0.5) return p
        const k = smoothstep(0.5, 0.86, t)
        // Half of the threads pass on each side, as water does around a stone.
        const hand = j % 2 === 0 ? 1 : -1
        const round = facing + hand * (0.03 + 0.30 * smoothstep(0.56, 1, t)) * (0.7 + 0.5 * loose)
        const r = reach + 0.035 + 0.05 * loose * (1 - smoothstep(0.7, 1, t))
        const y = target.at.y + target.v * target.at.height + (phase - 0.5) * 0.10
        return [lerp(p[0], ax + Math.sin(round * TAU) * r, k), lerp(p[1], y, k), lerp(p[2], az + Math.cos(round * TAU) * r, k)]
      }
      let last = place(0)
      const shine = (t: number): number => {
        const x = t * 1.6 - frame.time * speed + phase * 5.17
        const run = x - Math.floor(x)
        const ends = smoothstep(0, 0.12, t) * smoothstep(1, 0.86, t)
        return ends * (0.16 + 0.9 * run ** 5 * (0.4 + 1.2 * force))
      }
      for (let i = 1; i <= n; i++) {
        const t = i / n
        const next = place(t)
        const [f0, f1] = [shine((i - 1) / n), shine(t)]
        const peak = Math.max(f0, f1, 1e-4)
        const g = peak * night * 1.25
        const ink = (0.26 + 0.74 * peak) * day
        lines.push(
          ...last, 0.0018 + 0.0022 * peak, ...next, 0,
          0.70 * g + 0.13 * ink, 0.90 * g + 0.17 * ink, 1.0 * g + 0.22 * ink, Math.min(0.9, ink), f0 / peak, f1 / peak,
        )
        last = next
      }
    }
  }

  function drip(id: number, level: number, needles: Needles | undefined, dt: number): void {
    const s = id === DRAFT ? null : rowOf(id)
    const color = s?.color ?? [0.7, 0.9, 1]
    if (s && needles) {
      let [r, g, b, sum] = [0, 0, 0, 0]
      for (let i = 0; i < needles.teeth.n; i++) {
        const e = needles.energy[i]! ** 2
        r += needles.color[i * 3]! * e
        g += needles.color[i * 3 + 1]! * e
        b += needles.color[i * 3 + 2]! * e
        sum += e
      }
      if (sum > 0.01) [r, g, b].forEach((c, k) => (s.color[k] = ease(s.color[k]!, c / sum, 14, dt)))
    }
    now.set([...color, level], (s?.row ?? DRAFT) * 4)
  }

  return {
    embers,
    get burning() {
      return burning
    },
    gather(frame, links, bpm, ends, lines, glows) {
      const { runtime, draft, time, dt } = frame
      pieces.count = drops.count = 0
      burning = 0
      pours = []
      now.fill(0)
      const alive = new Set(links.map((l) => l.id))
      for (const id of grooves.keys()) if (!alive.has(id)) grooves.delete(id)
      for (const id of streams.keys()) if (!alive.has(id)) streams.delete(id)
      for (const link of links) {
        const from = ends.get(link.from)
        const to = ends.get(link.to)
        if (!from || !to) continue
        const presence = Math.min(from.presence, to.presence)
        if (link.kind === 'fire') {
          let g = grooves.get(link.id)
          const mark = markOf(link.path)
          if (!g) grooves.set(link.id, (g = { mark: NaN, trail: null, heads: [] }))
          if (g.mark !== mark) {
            g.mark = mark
            g.trail = trailOf(link.path)
          }
          const seconds = (Math.max(0.25, link.beats) * 60) / bpm
          followHeads(g.heads, runtime.embers.filter((e) => e.link === link.id).map((e) => e.t), dt)
          cut(g, link, bpm, presence, 0)
          for (const h of g.heads)
            if (h.gone === 0 && g.trail) light(...along(g.trail, h.at), 0.1, time, glows, seconds, g.trail, h.at)
        } else if (link.kind === 'water') {
          drip(link.id, runtime.streams.get(link.id) ?? 0, from.needles, dt)
          const curve = linkCurve(link, from.at, to.at, 2)
          pour(rowOf(link.id).row, curve[0]!, curve[2]!, curve[1]![1], link.amount * presence, false, time)
        } else {
          const curve = linkCurve(link, from.at, to.at)
          blow(curve, link.amount, from.level, from.rate, { at: to.at, v: zoneHeight(link.zone) }, frame, lines, link.id)
        }
      }
      if (draft) sketch(draft, frame, bpm, ends, lines, glows)

      clock += dt
      const tick = Math.floor(clock / TICK)
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, poured)
      for (let t = Math.max(written + 1, tick - FLOW + 1); t <= tick; t++)
        post(gl, now, (at) => gl.texSubImage2D(gl.TEXTURE_2D, 0, t % FLOW, 0, 1, MAX_LINKS + 1, gl.RGBA, gl.FLOAT, at))
      for (const s of streams.values())
        for (let t = Math.max(written + 1, tick - FLOW + 1); t <= tick; t++) s.past.set(now.subarray(s.row * 4, s.row * 4 + 4), (t % FLOW) * 4)
      written = tick
      pieces.upload(gl)
      drops.upload(gl)
    },
    rehearse() {
      for (const [p, vao, batch] of [[groove, piecesVao, pieces], [drop, dropsVao, drops]] as const) {
        batch.blank(gl)
        p.use()
        gl.bindVertexArray(vao)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1)
      }
      stream.use()
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, poured)
      gl.bindVertexArray(tube.vao)
      gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_INT, 0)
    },
    draw() {
      if (pieces.count) {
        groove.use()
        gl.bindVertexArray(piecesVao)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pieces.count)
      }
      if (!pours.length) return
      stream.use()
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, poured)
      gl.bindVertexArray(tube.vao)
      gl.enable(gl.CULL_FACE)
      for (const p of pours) {
        stream.f('uFrom', ...p.from)
        stream.f('uTo', ...p.to)
        stream.f('uOver', ...p.over)
        stream.f('uPour', p.row, ((clock / TICK) % FLOW) - 0.5, p.amount, p.length)
        stream.f('uLoose', p.loose ? 1 : 0)
        gl.drawElements(gl.TRIANGLES, tube.count, gl.UNSIGNED_INT, 0)
      }
      gl.disable(gl.CULL_FACE)
      if (drops.count) {
        drop.use()
        gl.bindVertexArray(dropsVao)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, drops.count)
      }
    },
  }

  /** An edge that still hangs from the finger. */
  function sketch(draft: NonNullable<FrameState['draft']>, frame: FrameState, bpm: number, ends: ReadonlyMap<number, End>, lines: Batch, glows: Batch): void {
    const from = ends.get(draft.from)
    if (!from) return
    const kind: LinkKind = draft.kind
    const to = draft.target === null ? undefined : ends.get(draft.target)
    const tip = draft.to
    if (kind === 'fire') {
      const trail = trailOf(draft.path)
      if (!trail) return
      const beats = Math.max(1, trail.length * 2)
      // It burns where the finger is and has cooled a little where it was.
      const g: Groove = { mark: 0, trail, heads: [{ at: 1, gone: 0 }] }
      cut(g, { path: draft.path, amount: 1, beats: beats * 0.6 }, bpm, 1, 0.5)
      light(...along(trail, 1), to ? 0.16 : 0.1, frame.time, glows, 1, null, 1)
      return
    }
    const heading = Math.atan2(tip[0] - from.at.x, tip[2] - from.at.z) / TAU
    const distance = Math.hypot(tip[0] - from.at.x, tip[2] - from.at.z)
    if (kind === 'water') {
      now.set([0.62, 0.88, 1, 0.42 + 0.3 * from.level], DRAFT * 4)
      const mouth = mouthOf(from.at)
      pour(DRAFT, mouth, [...tip], Math.max(mouth[1], tip[1]) + 0.2 + 0.09 * distance, 0.7, !to, frame.time)
      return
    }
    const a = wallOf(from.at, heading, zoneHeight('body'))
    const curve = arch(a, [tip[0], Math.max(HOVER, tip[1]), tip[2]], Math.max(a[1], tip[1]) + 0.08 + 0.06 * distance, 28)
    const zone = frame.hover?.vessel === draft.target ? frame.hover?.zone : undefined
    const v = zone && zone !== 'comb' && zone !== 'wheel' ? zoneHeight(zone) : 0.55
    blow(curve, 0.5, 0.6, 0.4, to ? { at: to.at, v } : null, frame, lines, 3)
  }
}
