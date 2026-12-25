import { CLAY_SPECS, GOLD } from '../core/contract.ts'
import { clamp, lerp, smoothstep } from '../core/math.ts'

export const MONO = '"SF Mono", ui-monospace, Menlo, Consolas, monospace'
export const KANA = '"Hiragino Sans", "Yu Gothic", "Noto Sans JP", sans-serif'
const GOLD_LIGHT: readonly [number, number, number] = [1, 0.72, 0.3]
/** How dark a coloured line has to be to read as ink on the daylight ground. */
const DAY_INK = 0.13

/**
 * 1 light ink … 0 dark ink over a picture this bright. Both read equally well on 0.46; the change is quick because
 * anything in between would be grey on grey.
 */
export const inkOver = (brightness: number): number => 1 - smoothstep(0.43, 0.49, brightness)

/** Thin lines and small figures that stay legible over whatever is under them. */
export interface Quill {
  readonly pen: CanvasRenderingContext2D
  /** How bright the picture under this layer is at a point. */
  brightness: (x: number, y: number) => number
  /** Chooses light or dark ink for whatever is drawn next, by what lies under this point. */
  inkFor(x: number, y: number): void
  ink(alpha: number): string
  light(clay: number, alpha: number): string
  /** A dark pane, as dark as it has to be here for light to show on it, and light ink from now on. */
  pane(x: number, y: number, w: number, h: number, alpha: number): void
  line(x0: number, y0: number, x1: number, y1: number): void
  write(text: string, x: number, y: number, size?: number, align?: CanvasTextAlign, family?: string): void
  /** Makes room in the drawing itself, so figures stay legible without a panel behind them. */
  hush(x: number, y: number, w: number, h: number): void
}

export function createQuill(canvas: HTMLCanvasElement): Quill {
  const pen = canvas.getContext('2d')!
  /** 1 light ink on a dark ground … 0 dark ink on a bright one. */
  let night = 0
  const quill: Quill = {
    pen,
    brightness: () => 0,
    inkFor(x, y) {
      night = inkOver(quill.brightness(x, y))
    },
    ink(alpha) {
      const c = [lerp(24, 214, night), lerp(34, 230, night), lerp(48, 255, night)].map(Math.round)
      return `rgb(${c[0]} ${c[1]} ${c[2]} / ${clamp(alpha, 0, 1)})`
    },
    light(clay, alpha) {
      const rgb = clay === GOLD ? GOLD_LIGHT : (CLAY_SPECS[clay]?.light ?? GOLD_LIGHT)
      const deep = rgb.map((x) => x ** 2.2)
      const day = Math.min(1, DAY_INK / (0.21 * deep[0]! + 0.72 * deep[1]! + 0.07 * deep[2]!))
      const c = rgb.map((x, i) => Math.round(255 * lerp(day * deep[i]!, x, night) ** (1 / 2.2)))
      return `rgb(${c[0]} ${c[1]} ${c[2]} / ${clamp(alpha * lerp(1.3, 1, night), 0, 1)})`
    },
    pane(x, y, w, h, alpha) {
      const bright = Math.max(...[0.1, 0.5, 0.9].map((k) => quill.brightness(x + w * k, y + h / 2)))
      pen.fillStyle = `rgb(5 9 18 / ${alpha * lerp(0.42, 0.8, clamp(bright / 0.6, 0, 1))})`
      pen.fillRect(x, y, w, h)
      night = 1
    },
    line(x0, y0, x1, y1) {
      pen.beginPath()
      pen.moveTo(x0, y0)
      pen.lineTo(x1, y1)
      pen.stroke()
    },
    write(text, x, y, size = 10, align = 'left', family = MONO) {
      pen.font = `${family === KANA ? 400 : 500} ${size}px ${family}`
      pen.textAlign = align
      pen.fillText(text, x, y)
    },
    hush(x, y, w, h) {
      pen.save()
      pen.globalCompositeOperation = 'destination-out'
      const soft = pen.createLinearGradient(x, 0, x + w, 0)
      for (const [at, alpha] of [[0, 0], [0.06, 0.88], [0.86, 0.88], [1, 0]] as const) soft.addColorStop(at, `rgb(0 0 0 / ${alpha})`)
      pen.fillStyle = soft
      pen.fillRect(x, y, w, h)
      pen.restore()
    },
  }
  return quill
}
