import {
  type ClayId, type FrameState, type Vessel, type View, type Workshop, CLAY_SPECS, COLS, GOLD, LAYERS, PRESS, ROWS,
} from '../../core/contract.ts'
import { angleOf, wheelRadius } from '../../core/geometry.ts'
import { TAU, type Vec3, lerp } from '../../core/math.ts'
import { teethOf } from '../../core/pitch.ts'
import { type Lens, createLens } from '../lens.ts'
import { type Stance, combPoint, linkCurve, mouthOf, stanceOf, wallOf } from '../stance.ts'

const CELL_COLS = 256
const CELL_ROWS = 64

interface Cell {
  layer: number
  u: number
  v: number
  amount: number
}

const srgb = (c: readonly number[], k = 1): string =>
  `rgb(${c.map((x) => Math.round(255 * Math.min(1, Math.max(0, x * k)) ** (1 / 2.2))).join(' ')})`

/**
 * Stands in for the view while the real one is being made: outlines, marks as dots, and everything a hand can
 * reach drawn exactly where the hands believe it to be. Not pretty, but it shows at once when picking is off.
 */
export function createSketch(canvas: HTMLCanvasElement, workshop: Workshop): View {
  const c = canvas.getContext('2d')!
  let size = { w: 1, h: 1, dpr: 1 }
  const cells = new Map<number, Cell[]>()
  const off = workshop.subscribe((change) => {
    if (change.kind === 'reset') cells.clear()
    else if (change.kind === 'field' || change.kind === 'vessel-removed') cells.delete(change.id)
    else if (change.kind === 'shatter') cells.delete(change.info.id)
  })

  function cellsOf(v: Vessel): Cell[] {
    let list = cells.get(v.id)
    if (list) return list
    list = []
    const dc = COLS / CELL_COLS
    const dr = ROWS / CELL_ROWS
    for (let layer = 0; layer < LAYERS; layer++)
      for (let r = 0; r < CELL_ROWS; r++)
        for (let k = 0; k < CELL_COLS; k++) {
          let most = 0
          for (let j = 0; j < dr; j++)
            for (let i = 0; i < dc; i++) most = Math.max(most, v.field[(layer * ROWS + r * dr + j) * COLS + k * dc + i]!)
          if (most > 0.06) list.push({ layer, u: (k + 0.5) / CELL_COLS, v: (r + 0.5) / CELL_ROWS, amount: most })
        }
    cells.set(v.id, list)
    return list
  }

  function line(lens: Lens, points: readonly Vec3[], close = false): void {
    c.beginPath()
    let pen = false
    for (const p of points) {
      const s = lens.spot(p)
      if (s.depth < 0.05) {
        pen = false
        continue
      }
      if (pen) c.lineTo(s.x, s.y)
      else c.moveTo(s.x, s.y)
      pen = true
    }
    if (close) c.closePath()
  }
  const circle = (x: number, y: number, z: number, r: number, n = 56): Vec3[] =>
    Array.from({ length: n + 1 }, (_, i) => [x + Math.sin((i / n) * TAU) * r, y, z + Math.cos((i / n) * TAU) * r])

  function vessel(lens: Lens, s: Stance, frame: FrameState, ink: string): void {
    const v = s.vessel
    const live = frame.runtime.vessels.get(v.id)
    const glow = live?.glow ?? 0
    const facing = Math.atan2(lens.eye[0] - s.x, lens.eye[2] - s.z) / TAU
    const over = frame.hover?.vessel === v.id ? frame.hover.zone : null

    // Wheel, with a tick per beat; the first one is long.
    const wheel = wheelRadius(v.beats)
    c.strokeStyle = ink
    c.globalAlpha = over === 'wheel' ? 1 : 0.4
    c.lineWidth = over === 'wheel' ? 2 : 1
    line(lens, circle(v.x, 0, v.z, wheel))
    c.stroke()
    const ticks = Math.max(1, Math.round(v.beats)) * 4
    for (let i = 0; i < ticks; i++) {
      const a = angleOf(i / ticks, 0.5, 0, s.phase) * TAU
      const inner = wheel - (i === 0 ? 0.16 : i % 4 === 0 ? 0.07 : 0.03)
      line(lens, [[v.x + Math.sin(a) * inner, 0, v.z + Math.cos(a) * inner], [v.x + Math.sin(a) * wheel, 0, v.z + Math.cos(a) * wheel]])
      c.stroke()
    }

    // Comb
    c.globalAlpha = over === 'comb' ? 1 : 0.55
    line(lens, [combPoint(v, 0), combPoint(v, v.height + 0.2)])
    c.stroke()
    const teeth = teethOf(v, workshop.world)
    c.globalAlpha *= 0.4
    for (let i = 0; i < teeth.n; i++) {
      const y = s.y + teeth.v[i]! * s.height
      line(lens, [combPoint(v, y), wallOf(s, 0.75, teeth.v[i]!)])
      c.stroke()
    }

    // Wall
    const left: Vec3[] = []
    const right: Vec3[] = []
    for (let i = 0; i <= 32; i++) {
      left.push(wallOf(s, facing - 0.25, i / 32))
      right.push(wallOf(s, facing + 0.25, i / 32))
    }
    c.globalAlpha = 1
    const day = CLAY_SPECS[v.body]!.glaze.map((g) => lerp(0.86, g, 0.16))
    c.fillStyle = srgb(day.map((g, i) => lerp(g, 0.02 + 0.05 * glow * CLAY_SPECS[v.body]!.light[i]!, frame.dusk)))
    line(lens, circle(s.x, s.y, s.z, s.swell * v.profile[0]!), true)
    c.fill()
    line(lens, [...left, ...right.reverse()], true)
    c.fill()
    c.globalAlpha = over === 'body' || over === 'foot' ? 0.9 : 0.5
    c.stroke()

    const scale = lens.scale(lens.spot([s.x, s.y + s.height / 2, s.z]).depth)
    const tall = Math.max(1, (scale * s.height) / CELL_ROWS) + 0.6
    for (const cell of cellsOf(v)) {
      const angle = angleOf(cell.u, cell.v, s.twist, s.phase)
      const front = Math.cos((angle - facing) * TAU)
      if (front <= 0.02) continue
      const p = lens.spot(wallOf(s, angle, cell.v))
      // Time since this column was under the comb: what has just been struck is bright.
      const since = (s.phase - cell.u - Math.floor(s.phase - cell.u)) / Math.max(1e-3, Math.abs(live?.rate ?? 0))
      const struck = glow * Math.exp(-since / 0.25)
      c.globalAlpha = Math.min(1, cell.amount * lerp(0.95, 0.35 + 0.65 * struck + 0.35 * glow, frame.dusk))
      c.fillStyle = cell.layer === GOLD ? '#d8a940' : cell.layer === PRESS ? '#0008' : colourOf(cell.layer as ClayId, frame.dusk)
      const wide = Math.max(1, (scale * 0.8 * TAU * front) / CELL_COLS) + 0.6
      c.fillRect(p.x - wide / 2, p.y - tall / 2, wide, tall)
    }

    // Mouth
    c.globalAlpha = over === 'mouth' || over === 'rim' ? 1 : 0.6
    c.lineWidth = over === 'rim' ? 2.5 : 1
    line(lens, Array.from({ length: 49 }, (_, i) => wallOf(s, i / 48, 1)), true)
    if (glow > 0.01 || over === 'mouth') {
      c.fillStyle = `rgb(255 ${Math.round(200 + 40 * glow)} 170 / ${0.15 + 0.7 * glow})`
      c.fill()
    }
    c.stroke()
    c.globalAlpha = 1
  }

  function colourOf(clay: ClayId, dusk: number): string {
    const { glaze, light } = CLAY_SPECS[clay]!
    return srgb(glaze.map((g, i) => lerp(clay === 0 ? 0.42 * g : g, light[i]!, dusk)))
  }

  const view: View = {
    quality: 1,
    resize(w, h, dpr) {
      size = { w, h, dpr }
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    },
    render(frame) {
      const { w, h, dpr } = size
      const { world } = workshop
      const lens = createLens(frame.camera, w, h)
      const ink = frame.dusk > 0.45 ? '#cfd8e2' : '#2a3138'
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      c.globalAlpha = 1
      const [r, g, b] = [lerp(233, 7, frame.dusk), lerp(237, 8, frame.dusk), lerp(240, 11, frame.dusk)]
      c.fillStyle = `rgb(${r} ${g} ${b})`
      c.fillRect(0, 0, w, h)

      const stances = world.vessels.map((v) => stanceOf(v, frame.runtime.vessels.get(v.id), frame.poses.get(v.id)))
      const byId = new Map(stances.map((s) => [s.vessel.id, s]))
      const depth = (s: Stance): number => lens.spot([s.x, 0.5, s.z]).depth

      c.strokeStyle = ink
      c.lineWidth = 1
      c.globalAlpha = 0.1
      for (let i = 1; i <= 8; i++) {
        line(lens, circle(0, 0, 0, i * 1.5, 90))
        c.stroke()
      }
      for (const wave of frame.scans) {
        c.globalAlpha = wave.strength
        c.lineWidth = 1.5
        line(lens, circle(wave.x, 0, wave.z, Math.max(0.05, wave.radius), 90))
        c.stroke()
      }
      for (const e of frame.engravings) {
        const p = lens.spot([e.x, 0, e.z])
        if (p.depth < 0.1) continue
        c.globalAlpha = 0.8 * e.alpha
        c.fillStyle = ink
        c.textAlign = e.align
        c.font = `300 ${lens.scale(p.depth) * e.size}px "Hiragino Kaku Gothic ProN"`
        c.fillText(e.text, p.x, p.y)
      }

      for (const s of [...stances].sort((a, b) => depth(b) - depth(a))) vessel(lens, s, frame, ink)

      const colour = { fire: '#ff7a3c', water: '#58a6c8', wind: '#8b96a3' } as const
      for (const l of world.links) {
        const from = byId.get(l.from)
        const to = byId.get(l.to)
        if (!from || !to) continue
        const points = linkCurve(l, from, to)
        c.strokeStyle = colour[l.kind]
        c.globalAlpha = 0.9
        c.lineWidth = 0.6 + 3 * l.amount
        line(lens, points)
        c.stroke()
        for (const e of frame.runtime.embers)
          if (e.link === l.id) {
            const p = lens.spot(points[Math.min(points.length - 1, Math.floor(e.t * points.length))]!)
            c.fillStyle = '#fff'
            c.fillRect(p.x - 4, p.y - 4, 8, 8)
          }
      }
      const { draft, mound } = frame
      if (draft) {
        const from = byId.get(draft.from)
        c.strokeStyle = colour[draft.kind]
        c.globalAlpha = draft.target === null ? 0.5 : 1
        c.lineWidth = 2
        const points: Vec3[] = []
        if (draft.kind === 'fire') for (let i = 0; i + 1 < draft.path.length; i += 2) points.push([draft.path[i]!, 0, draft.path[i + 1]!])
        else if (from) points.push(mouthOf(from), draft.to)
        line(lens, points)
        c.stroke()
      }
      if (mound) {
        c.fillStyle = colourOf(mound.clay, frame.dusk)
        c.globalAlpha = 0.8
        const { x, z, height } = mound
        const side = (k: number): Vec3[] =>
          Array.from({ length: 17 }, (_, i) => {
            const t = i / 16
            const r = 0.5 * (1 - t) ** 1.6 + 0.09
            return [x + k * r * lens.right[0], t * height, z + k * r * lens.right[2]]
          })
        line(lens, [...side(-1), ...side(1).reverse()], true)
        c.fill()
      }
      for (const t of frame.contacts) {
        const s = byId.get(t.vessel)
        if (!s) continue
        const p = lens.spot(wallOf(s, t.angle, t.v))
        c.strokeStyle = '#e4007f'
        c.globalAlpha = 0.9
        c.lineWidth = 1
        c.beginPath()
        c.arc(p.x, p.y, Math.max(2, lens.scale(p.depth) * t.radius), 0, TAU)
        c.stroke()
      }

      for (const t of frame.tiles) {
        c.globalAlpha = t.alpha
        c.fillStyle = frame.dusk > 0.45 ? `rgb(24 28 34 / .86)` : `rgb(250 252 253 / .9)`
        c.beginPath()
        c.roundRect(t.x, t.y, t.w, t.h, 3)
        c.fill()
        const { face } = t
        if (face.kind === 'clay' || face.kind === 'mark') {
          c.fillStyle = colourOf(face.clay, frame.dusk)
          c.fillRect(t.x + 7, t.y + 7, t.w - 14, t.h - 26)
        }
        c.strokeStyle = ink
        c.globalAlpha = t.alpha * (0.2 + 0.8 * Math.max(t.selected, t.hover))
        c.lineWidth = 0.6 + t.selected
        c.beginPath()
        c.roundRect(t.x, t.y, t.w, t.h, 3)
        c.stroke()
        c.globalAlpha = t.alpha
        c.fillStyle = ink
        c.textAlign = 'center'
        const big = face.kind === 'element'
        c.font = `300 ${big ? 19 : 10}px "Hiragino Kaku Gothic ProN"`
        c.fillText(t.glyph, t.x + t.w / 2, big ? t.y + t.h / 2 + 7 : t.y + t.h - 7)
      }
      c.globalAlpha = 1
    },
    dispose: off,
  }
  return view
}
