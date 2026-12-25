import type { App } from '../app/app.ts'
import { CLAY_SPECS, COLS, COMB_ANGLE, type Vessel } from '../core/contract.ts'
import { wallPoint } from '../core/geometry.ts'
import { clamp, frac } from '../core/math.ts'
import { nearestTooth, teethOf } from '../core/pitch.ts'
import { createQuill } from '../trace/quill.ts'
import { noteName } from '../trace/units.ts'
import { type Sight, crossingsOf, heightOf } from './engrave-sight.ts'

/** CSS pixels: how tall the picture may be, how narrow, how far it keeps from the comb and from the edge of the screen. */
const TALL = [170, 460] as const
const [NARROW, APART, EDGE] = [200, 64, 20]
/** How many of the things under the line get their name written beside them. */
const NAMED = 5
/** Turns after which the light the line has left behind is gone. */
const AFTERGLOW = 0.16

export interface Finder {
  draw(pot: Vessel, phase: number, sight: Sight | null, delay: number): void
}

/**
 * Shows what is being looked at beside the comb, as high as the wall: whatever the line crosses in the picture runs
 * straight across into the tooth it sounds on.
 */
export function createFinder(app: App, overlay: HTMLCanvasElement, video: HTMLVideoElement, mirrored: boolean, name: string): Finder {
  const quill = createQuill(overlay)
  const { pen, ink, light, line, write } = quill
  const plate = document.createElement('canvas')
  const etching = plate.getContext('2d')!
  const film = document.createElement('canvas')
  const grain = film.getContext('2d')!
  let developed: Sight | null = null
  let covered = 0

  /** The lines that have been found, in the light of their clays. */
  function develop(sight: Sight): void {
    if (sight === developed) return
    developed = sight
    const { width, height, lines, clays } = sight
    film.width = width
    film.height = height
    const image = grain.createImageData(width, height)
    covered = 0
    for (let i = 0; i < lines.length; i++) {
      const clay = clays[i]!
      if (clay < 0) continue
      covered++
      CLAY_SPECS[clay]!.light.forEach((x, k) => void (image.data[i * 4 + k] = 255 * x ** (1 / 2.2)))
      image.data[i * 4 + 3] = 255 * lines[i]!
    }
    covered /= lines.length
    grain.putImageData(image, 0, 0)
  }

  return {
    draw(pot, phase, sight, delay) {
      const { lens } = app.hands
      // It hangs on the same glass as the measurements, which have stretched it over the picture already.
      const { size } = app.trace
      const [width, height] = [innerWidth / size, innerHeight / size]
      const lift = app.frame.poses.get(pot.id)?.lift ?? 0
      const on = (v: number): { x: number; y: number; depth: number } => {
        const [x, y, z] = wallPoint(pot, COMB_ANGLE, v, phase)
        const spot = lens.spot([x, y + lift, z])
        return { x: spot.x / size, y: spot.y / size, depth: spot.depth }
      }
      const [top, foot] = [on(heightOf(0)), on(heightOf(1))]
      const seen = Math.min(top.depth, foot.depth) > 0.05
      const shape = clamp((sight ?? { width: video.videoWidth, height: video.videoHeight }).width / (sight?.height ?? video.videoHeight), 0.5, 2.2)
      const beside = seen ? Math.min(top.x, foot.x) - APART : width / 2
      const w = Math.min(shape * clamp(seen ? foot.y - top.y : 0, TALL[0], Math.min(TALL[1], 0.6 * height)), Math.max(NARROW, beside - EDGE))
      const h = w / shape
      const x = clamp(beside - w, EDGE, width - EDGE - w)
      const y = clamp((seen ? (top.y + foot.y) / 2 : height / 2) - h / 2, 86, Math.max(86, height - h - 60))
      const at = frac(phase)
      const scale = overlay.width / width

      const pw = Math.min(1100, Math.round(w * scale))
      const ph = Math.round(pw / shape)
      if (plate.width !== pw || plate.height !== ph) {
        plate.width = pw
        plate.height = ph
      }
      etching.globalCompositeOperation = 'copy'
      etching.setTransform(mirrored ? -1 : 1, 0, 0, 1, mirrored ? pw : 0, 0)
      etching.drawImage(video, 0, 0, pw, ph)
      etching.setTransform(1, 0, 0, 1, 0, 0)
      const wash = (how: GlobalCompositeOperation, colour: string): void => {
        etching.globalCompositeOperation = how
        etching.fillStyle = colour
        etching.fillRect(0, 0, pw, ph)
      }
      // Cold and dim, so that only what is going to sound has a colour.
      wash('saturation', '#808080')
      wash('multiply', '#3f5a78')
      if (sight) {
        develop(sight)
        etching.globalCompositeOperation = 'lighter'
        etching.drawImage(film, 0, 0, pw, ph)
      }
      const tail = etching.createLinearGradient((at - AFTERGLOW) * pw, 0, at * pw, 0)
      tail.addColorStop(0, 'rgb(120 190 255 / 0)')
      tail.addColorStop(1, 'rgb(150 210 255 / .34)')
      etching.globalCompositeOperation = 'lighter'
      etching.fillStyle = tail
      etching.fillRect((at - AFTERGLOW) * pw, 0, AFTERGLOW * pw, ph)

      pen.save()
      quill.pane(x, y, w, h, 1)
      pen.globalAlpha = 0.92
      pen.drawImage(plate, x, y, w, h)
      pen.globalAlpha = 1
      pen.lineWidth = 1
      pen.strokeStyle = ink(0.75)
      const c = 9
      for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
        line(cx - 3 * sx, cy - 3 * sy, cx + c * sx, cy - 3 * sy)
        line(cx - 3 * sx, cy - 3 * sy, cx - 3 * sx, cy + c * sy)
      }

      const needle = x + at * w
      const teeth = teethOf(pot, app.workshop.world)
      const crossings = crossingsOf(pot.field, Math.floor(at * COLS)).slice(0, 12)
      const named: number[] = []
      for (const { clay, v, high } of crossings) {
        const cy = y + ((heightOf(0) - v) / (heightOf(0) - heightOf(1))) * h
        pen.strokeStyle = light(clay, 0.25 + 0.5 * high)
        line(needle, cy, x + w, cy)
        const tooth = on(v)
        if (seen) line(x + w, cy, tooth.x, tooth.y)
        const r = 4 + 5 * high
        pen.strokeStyle = light(clay, 0.95)
        if (named.length < NAMED) pen.strokeRect(needle - r, cy - r, 2 * r, 2 * r)
        if (named.length >= NAMED || named.some((other) => Math.abs(other - cy) < 14)) continue
        named.push(cy)
        const name = teeth.n > 0 ? noteName(teeth.hz[nearestTooth(teeth, v)]!) : ''
        const label = `${name} ${high < 0.995 ? high.toFixed(2).slice(1) : '1.0'}`
        const right = needle < x + 0.72 * w
        const [from, broad] = [needle + (right ? r + 5 : -r - 5), 5.8 * label.length]
        pen.fillStyle = 'rgb(5 9 18 / .72)'
        pen.fillRect((right ? from : from - broad) - 3, cy - 14, broad + 6, 13)
        pen.fillStyle = light(clay, 1)
        write(label, from, cy - 4, 9.5, right ? 'left' : 'right')
      }
      pen.strokeStyle = 'rgb(214 238 255 / .95)'
      line(needle, y - 7, needle, y + h + 7)

      pen.fillStyle = ink(0.85)
      write(name.slice(0, 28) || '—', x - 2, y - 11, 10)
      write(`${video.videoWidth}×${video.videoHeight}`, x + w + 2, y - 11, 10, 'right')
      write(`${(at * pot.beats).toFixed(2).padStart(5, '0')} / ${pot.beats}`, x - 2, y + h + 19, 10)
      write(`線 ${(100 * covered).toFixed(1)} %   解析 ${delay.toFixed(0)} ms`, x + w + 2, y + h + 19, 10, 'right')
      pen.restore()
    },
  }
}
