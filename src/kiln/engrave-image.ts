import { CLAY_SPECS, COLS, type ClayId, ROWS } from '../core/contract.ts'
import { TAU, clamp, frac, lerp, smoothstep } from '../core/math.ts'
import type { Relief, Wall } from './engrave.ts'

/** RGBA, top row first. */
export interface Picture {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Rows and columns a picture is looked at with, at most: a bit more than two rows for each row of the wall. */
export const FINE = [256, 1400] as const
/** Share of the wall's height a picture takes up, unless it is too broad for that. */
const [TALL, BROAD] = [0.86, 0.92]
/** Share of the wall that may be covered. Sound is written everywhere it is, so everything else has to go. */
const COVER = 0.085
/** What stands out less than this is paper, not drawing. An edge stands out by a ninth of its step in lightness. */
const PAPER = 0.009
/** A new vessel for a picture is straight, or the picture would bulge, and turns slowly enough for its lines to be told apart. */
export const STRAIGHT: readonly number[] = [0.5, 0.58, 0.62, 0.63, 0.62, 0.58, 0.54, 0.56]
export const SLOW = 16

/**
 * A picture on a wall is played like a score, so what is taken from it are its lines: a filled area would be all the
 * notes of its height at once, for as long as it is broad. Thickness is how clearly something stands out from what lies
 * around it, and the colour of every line decides for one of the clays. Its middle goes to column `u` of the turn.
 */
export function engravePicture(picture: Picture, wall: Pick<Wall, 'height' | 'vessel'>, u: number): Relief | null {
  const { width: w, height: h } = picture
  if (w < 2 || h < 2) return null
  const radii = Float32Array.from(wall.vessel?.profile ?? STRAIGHT)
  // What is square in the picture is square on the wall.
  const around = (TAU * radii.reduce((a, b) => a + b, 0)) / radii.length / wall.height
  const tall = Math.min(TALL, (BROAD * around * h) / w)
  const share = (tall * w) / h / around
  const [rows, cols] = [tall * ROWS, share * COLS]
  const foot = (ROWS - rows) / 2
  // On a wall of its own it begins on a beat, near enough to where it was wanted.
  const left = (wall.vessel ? u - share / 2 : Math.round((u - share / 2) * SLOW) / SLOW) * COLS

  const drawn = linesIn(picture, (COVER * ROWS * COLS * w * h) / (rows * cols))
  if (!drawn) return null
  const { lines, clays } = drawn

  const planes = new Map<ClayId, Float32Array<ArrayBuffer>>()
  const reach = Math.max(0, Math.round(h / rows / 2 - 0.5))
  for (let row = Math.floor(foot); row < Math.ceil(foot + rows); row++) {
    const y = Math.floor((1 - (row + 0.5 - foot) / rows) * h)
    for (let c = 0; c < cols; c++) {
      const x = clamp(((c + 0.5) / cols) * w - 0.5, 0, w - 1)
      const [x0, k] = [Math.floor(x), x - Math.floor(x)]
      let high = 0
      let clay = -1
      for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j++) {
        const [a, b] = [j * w + x0, j * w + Math.min(w - 1, x0 + 1)]
        const v = lerp(lines[a]!, lines[b]!, k)
        if (v <= high) continue
        high = v
        clay = clays[lines[a]! > lines[b]! ? a : b]!
      }
      if (high < 0.05 || clay < 0) continue
      let plane = planes.get(clay as ClayId)
      if (!plane) planes.set(clay as ClayId, (plane = new Float32Array(ROWS * COLS)))
      plane[row * COLS + (Math.floor(frac((left + c) / COLS) * COLS) % COLS)] = high
    }
  }
  if (planes.size === 0) return null
  const all = [...planes].map(([clay, data]) => ({ clay, data })).toSorted((a, b) => a.clay - b.clay)
  const weight = (data: Float32Array): number => data.reduce((a, b) => a + b, 0)
  const body = all.reduce((a, b) => (weight(b.data) > weight(a.data) ? b : a)).clay
  return { planes: all, body, ...(wall.vessel ? {} : { beats: SLOW, profile: [...STRAIGHT] }) }
}

/** What a picture consists of, point by point. */
export interface Lines {
  /** How clearly it stands out as part of a line, 0 … 1. */
  lines: Float32Array
  /** The clay that looks most like it, or -1 where there is no line. */
  clays: Int8Array
}

/** How a picture is looked at. */
export interface Gaze {
  /** From the stroke of a pen to that of a broad brush: standard deviations in rows of the picture. */
  nibs: readonly number[]
  /** How much a colour stands out, compared to lightness. */
  vivid: number
  /** Rows around a point that decide what it takes to stand out there. 0: the same everywhere. */
  near: number
}
export const DRAWING: Gaze = { nibs: [1.1, 2, 3.6], vivid: 0, near: 0 }
/**
 * A room is lit unevenly: beside a sheet of paper under a lamp nothing else would count. And a red pen is hardly lighter
 * than the desk it lies on.
 */
export const CAMERA: Gaze = { nibs: [0.9, 1.5, 2.6], vivid: 1.3, near: 14 }

/** Its clearest lines, as many as fit into `room` points. */
export function linesIn(picture: Picture, room: number, gaze = DRAWING): Lines | null {
  const { width: w, height: h } = picture
  const colours = labOf(picture)
  const drawn = linesOf(colours, w, h, room, gaze)
  return drawn && { lines: drawn.lines, clays: claysOf(colours, drawn, w, h) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------------------------------------------------

interface Lab {
  /** Lightness as it is seen, 0 … 1. */
  l: Float32Array
  a: Float32Array
  b: Float32Array
  /** Lightness of what lies behind something that has been cut out. */
  paper: number | null
}

/** Oklab: equal steps look equally far apart, which RGB cannot claim. */
export function toLab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))

function labOf({ data, width, height }: Picture): Lab {
  const n = width * height
  const lab: Lab = { l: new Float32Array(n), a: new Float32Array(n), b: new Float32Array(n), paper: null }
  let [light, solid] = [0, 0]
  for (let i = 0; i < n; i++) {
    const [l, a, b] = toLab(LINEAR[data[i * 4]!]!, LINEAR[data[i * 4 + 1]!]!, LINEAR[data[i * 4 + 2]!]!)
    const alpha = data[i * 4 + 3]! / 255
    lab.l[i] = l
    lab.a[i] = a * alpha
    lab.b[i] = b * alpha
    light += l * alpha
    solid += alpha
  }
  if (solid > 0.98 * n) return lab
  // It is held up against the night, unless it is as dark itself.
  const paper = light > 0.3 * solid ? 0 : 1
  for (let i = 0; i < n; i++) lab.l[i] = lerp(paper, lab.l[i]!, data[i * 4 + 3]! / 255)
  return { ...lab, paper }
}

// ---------------------------------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------------------------------

interface Drawing {
  /** How clearly every point stands out as part of a line, 0 … 1. */
  lines: Float32Array
  /** Drawn in the dark on something bright. */
  ink: boolean
}

/** The lines of a picture, for no more than about `room` points. */
function linesOf({ l, a, b, paper }: Lab, w: number, h: number, room: number, { nibs, vivid, near }: Gaze): Drawing | null {
  const against = (x: Float32Array, s: number): Float32Array => {
    const [fine, broad] = [gauss(x, w, h, s), gauss(x, w, h, 1.6 * s)]
    return fine.map((v, k) => v - broad[k]!)
  }
  const ink = paper === null ? isInk(l, against(l, nibs[0]!)) : paper === 1
  const seen = vivid > 0 ? l.map((v, i) => v + (ink ? -vivid : vivid) * Math.hypot(a[i]!, b[i]!)) : l
  let out = new Float32Array(w * h)
  for (const s of nibs) {
    const d = against(seen, s)
    for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, ink ? -d[i]! : d[i]!)
  }
  if (near > 0) out = evened(out, w, h, near)

  const strong = out.toSorted()
  // The water rises until no more is above it than there is room for. Lines get thinner that way, but none of them breaks off.
  for (let share = 1.8; ; share *= 0.85) {
    const top = strong.length - 1
    const least = Math.max(PAPER, strong[clamp(Math.floor(strong.length - share * room), 0, top)]!)
    const pieces = piecesOf(out, w, least)
    const heaviest = pieces.reduce((m, p) => Math.max(m, p.weight), 0)
    // A speck is a click, and texture is a hundred of them.
    const kept = pieces.filter((p) => p.weight === heaviest || (p.cells.length >= 14 && p.weight > 0.02 * heaviest))
    if (least < strong[top]! && kept.reduce((sum, p) => sum + p.cells.length, 0) > room) continue
    if (kept.length === 0) return null
    const above = kept.flatMap((p) => p.cells.map((i) => out[i]!)).toSorted((a, b) => a - b)
    const full = Math.max(1.2 * least, above[Math.floor(0.9 * (above.length - 1))]!)
    const lines = new Float32Array(w * h)
    for (const { cells } of kept) for (const i of cells) lines[i] = 0.35 + 0.65 * smoothstep(least, full, out[i]!)
    return { lines, ink }
  }
}

/** Everything measured by what is usual around it, and of what is broad only its ridge. */
function evened(x: Float32Array, w: number, h: number, near: number): Float32Array<ArrayBuffer> {
  const clear = x.map((v) => Math.max(0, v - PAPER))
  const usual = gauss(clear, w, h, near)
  const mean = usual.reduce((sum, v) => sum + v, 0) / usual.length + 1e-6
  return clear.map((v, i) => {
    const y = Math.floor(i / w)
    let top = v
    for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2); j++) top = Math.max(top, clear[j * w + (i % w)]!)
    return v < 0.72 * top ? 0 : (PAPER * v) / (0.5 * (usual[i]! + mean))
  })
}

/** Dark lines on bright paper, or light in the dark? Most of what is photographed is seen by its light. */
function isInk(l: Float32Array, fine: Float32Array): boolean {
  if (l.toSorted()[l.length >> 1]! > 0.85) return true
  let [skew, spread] = [0, 1e-12]
  for (const d of fine) {
    skew += d ** 3
    spread += d ** 2
  }
  // Lines leave more behind on their own side than on the other.
  return skew / l.length / (spread / l.length) ** 1.5 < -1.2
}

interface Piece {
  cells: number[]
  weight: number
}

/** What hangs together above a height, corners included. */
function piecesOf(x: Float32Array, w: number, least: number): Piece[] {
  const seen = new Uint8Array(x.length)
  const found: Piece[] = []
  for (let start = 0; start < x.length; start++) {
    if (seen[start] || x[start]! < least) continue
    seen[start] = 1
    const cells = [start]
    let weight = 0
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k]!
      weight += x[i]!
      const col = i % w
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * w + dx
          if (col + dx < 0 || col + dx >= w || j < 0 || j >= x.length || seen[j] || x[j]! < least) continue
          seen[j] = 1
          cells.push(j)
        }
    }
    found.push({ cells, weight })
  }
  return found
}

export function gauss(x: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const reach = Math.ceil(3 * sigma)
  const kernel = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2))
  const sum = kernel.reduce((a, b) => a + b, 0)
  const half = new Float32Array(x.length)
  const out = new Float32Array(x.length)
  const pass = (from: Float32Array, to: Float32Array, n: number, step: number, lines: number, next: number): void => {
    for (let line = 0; line < lines; line++)
      for (let i = 0; i < n; i++) {
        let v = 0
        for (let k = -reach; k <= reach; k++) v += kernel[k + reach]! * from[line * next + clamp(i + k, 0, n - 1) * step]!
        to[line * next + i * step] = v / sum
      }
  }
  pass(x, half, w, 1, h, w)
  pass(half, out, h, w, w, 1)
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Clay
// ---------------------------------------------------------------------------------------------------------------------

/** None of the glazes is green: by distance alone every leaf in a photograph would turn into black glass. */
const LEAF = { clay: 1, colour: toLab(0.2, 0.56, 0.42) }
const GLAZES = [...CLAY_SPECS.map(({ glaze }, clay) => ({ clay, colour: toLab(...glaze) })), LEAF]
/** Hue says more about a material than how brightly it happens to be lit. */
const LIGHTNESS = 0.55
/** Colourfulness of the clays that have any. */
const VIVID = 0.13

/** Neighbours agree on a clay, or it would be a mosaic. */
function claysOf({ l, a, b }: Lab, { lines, ink }: Drawing, w: number, h: number): Int8Array {
  // The colour of a line is that of its middle. Along its edges and at its ends it is mixed with the paper.
  const pure = lines.map((v, i) => (v * (ink ? 1 - l[i]! : l[i]!)) ** 4)
  const weight = gauss(pure, w, h, 2.6)
  const soft = [l, a, b].map((x) => gauss(x.map((v, i) => v * pure[i]!), w, h, 2.6).map((v, i) => v / (weight[i]! + 1e-12))) as [Float32Array, Float32Array, Float32Array]
  const chroma: number[] = []
  for (let i = 0; i < lines.length; i++) if (lines[i]! > 0) chroma.push(Math.hypot(soft[1][i]!, soft[2][i]!))
  // Photographs are paler than glaze. Their strongest colours count as full ones, but grey stays grey.
  const top = chroma.toSorted((x, y) => x - y)[Math.floor(0.9 * (chroma.length - 1))] ?? 0
  const lift = clamp(VIVID / (top + 1e-6), 0.7, 2.5)

  const votes = CLAY_SPECS.map(() => new Float32Array(lines.length))
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === 0) continue
    let [best, apart] = [0, Infinity]
    for (const { clay, colour } of GLAZES) {
      const d = (LIGHTNESS * (soft[0][i]! - colour[0])) ** 2 + (lift * soft[1][i]! - colour[1]) ** 2 + (lift * soft[2][i]! - colour[2]) ** 2
      if (d < apart) {
        apart = d
        best = clay
      }
    }
    votes[best]![i] = lines[i]!
  }
  const counted = votes.map((v) => (v.some((x) => x > 0) ? gauss(v, w, h, 3) : v))
  return Int8Array.from(lines, (v, i) => (v === 0 ? -1 : counted.reduce((m, c, clay) => (c[i]! > counted[m]![i]! ? clay : m), 0)))
}
