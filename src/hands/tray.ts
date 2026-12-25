import { CLAY_SPECS, type ClayId, type Element, type Mark, type Tile, type TileFace } from '../core/contract.ts'
import { letterScale } from '../core/glass.ts'
import { clamp, ease, lerp, smoothstep } from '../core/math.ts'

export interface Held {
  element: Element
  clay: ClayId
  mark: Mark
}

export const ELEMENTS: readonly Element[] = ['hand', 'earth', 'water', 'fire', 'wind', 'void']
export const MARKS: readonly Mark[] = ['line', 'comb', 'rope', 'chatter']
export const ELEMENT_GLYPH: Readonly<Record<Element, string>> = { hand: '手', earth: '土', water: '水', fire: '火', wind: '風', void: '空' }
export const MARK_GLYPH: Readonly<Record<Mark, string>> = { line: '線', comb: '櫛', rope: '環', chatter: '刻' }

export interface Tray {
  readonly tiles: Tile[]
  /** A finger rests on one of them. */
  readonly over: boolean
  /** What lies under a finger, and from where to write its name: straight from the finger it would run across the next tile. */
  tileAt(x: number, y: number): { face: TileFace; brow: number } | null
  /** Stay up for a while. */
  wake(): void
  /** Sink until somebody comes near. */
  rest(): void
  step(dt: number, now: TrayInput): void
}

export interface TrayInput {
  width: number
  height: number
  held: Held
  pointer: { x: number; y: number } | null
  /** A finger is at work in the world: keep out of its way. */
  busy: boolean
  /** Only watching. */
  hidden: boolean
}

const IDLE_SECONDS = 4
const LARGE = { w: 54, h: 70, gap: 12 }
const SMALL = { w: 44, h: 56, gap: 8 }
const MARGIN = 24
const ROW_GAP = 26
const GROUP_GAP = 28
/** What still shows of a sunken tray, so that it can be found again. */
const PEEK = 11
/** Tiles reach as far as their neighbours: whoever aims between two of them does not want a new vessel under the tray. */
const REACH = LARGE.gap / 2
const LIFT = { selected: 7, hover: 5 }
const BROW = 12

interface Slot {
  face: TileFace
  glyph: string
  x: number
  y: number
  w: number
  h: number
  upper: boolean
}

/** Where every tile belongs when the tray is fully up and the drawer of clays is open. */
export function slotsOf(width: number, height: number, clay: ClayId): Slot[] {
  const drawer = 6 * SMALL.w + 5 * SMALL.gap + GROUP_GAP + 4 * SMALL.w + 3 * SMALL.gap
  const s = clamp((width - 32) / drawer, 0.5, letterScale(width, height))
  const slots: Slot[] = []
  const row = 6 * LARGE.w + 5 * LARGE.gap
  const y = height - (MARGIN + LARGE.h) * s
  ELEMENTS.forEach((element, i) =>
    slots.push({
      face: { kind: 'element', element }, glyph: ELEMENT_GLYPH[element],
      x: width / 2 + (i * (LARGE.w + LARGE.gap) - row / 2) * s, y, w: LARGE.w * s, h: LARGE.h * s, upper: false,
    }),
  )
  const left = width / 2 - (drawer / 2) * s
  const upper = y - (ROW_GAP + SMALL.h) * s
  CLAY_SPECS.forEach((spec, i) =>
    slots.push({
      face: { kind: 'clay', clay: spec.id }, glyph: spec.name,
      x: left + i * (SMALL.w + SMALL.gap) * s, y: upper, w: SMALL.w * s, h: SMALL.h * s, upper: true,
    }),
  )
  MARKS.forEach((mark, i) =>
    slots.push({
      face: { kind: 'mark', mark, clay }, glyph: MARK_GLYPH[mark],
      x: left + (6 * (SMALL.w + SMALL.gap) - SMALL.gap + GROUP_GAP + i * (SMALL.w + SMALL.gap)) * s,
      y: upper, w: SMALL.w * s, h: SMALL.h * s, upper: true,
    }),
  )
  return slots
}

export function isHeld(face: TileFace, held: Held): boolean {
  if (face.kind === 'element') return face.element === held.element
  if (face.kind === 'clay') return face.clay === held.clay
  return face.kind === 'mark' && face.mark === held.mark
}

export function createTray(): Tray {
  let tiles: Tile[] = []
  let up = 0
  let open = 0
  let shown = 1
  let idle = 0
  let scale = 1
  let over = -1
  const selected: number[] = []
  const hover: number[] = []

  const at = (x: number, y: number): number => {
    const reach = REACH * scale
    return tiles.findIndex((t) => t.alpha > 0.3 && x >= t.x - reach && x <= t.x + t.w + reach && y >= t.y - reach && y <= t.y + t.h + reach)
  }

  return {
    get tiles() {
      return tiles
    },
    get over() {
      return over >= 0
    },
    tileAt(x, y) {
      const tile = tiles[at(x, y)]
      return tile ? { face: tile.face, brow: tile.y + (LIFT.selected * tile.selected + LIFT.hover * tile.hover + BROW) * scale } : null
    },
    wake() {
      idle = 0
    },
    rest() {
      idle = IDLE_SECONDS
    },
    step(dt, { width, height, held, pointer, busy, hidden }) {
      const slots = slotsOf(width, height, held.clay)
      scale = slots[0]!.w / LARGE.w
      const s = Math.max(1, scale)
      const zone = held.element === 'earth' && up > 0.5 ? 232 : 128
      const near = pointer !== null && !busy && pointer.y > height - zone * s && Math.abs(pointer.x - width / 2) < 420 * s
      idle = near ? 0 : idle + dt
      const awake = !busy && !hidden && idle < IDLE_SECONDS
      up = ease(up, awake ? 1 : 0, awake ? 9 : 4.5, dt)
      open = ease(open, awake && held.element === 'earth' ? 1 : 0, awake ? 7 : 9, dt)
      shown = ease(shown, hidden ? 0 : 1, 5, dt)

      over = pointer && !busy && !hidden ? at(pointer.x, pointer.y) : -1
      const source = slots[ELEMENTS.indexOf('earth')]!
      tiles = slots.map((slot, i) => {
        selected[i] = ease(selected[i] ?? 0, isHeld(slot.face, held) ? 1 : 0, 12, dt)
        hover[i] = ease(hover[i] ?? 0, i === over ? 1 : 0, 16, dt)
        const lift = (LIFT.selected * selected[i]! + LIFT.hover * hover[i]!) * scale
        if (!slot.upper) {
          // The outer tiles follow the inner ones a moment later.
          const lag = Math.abs(i - 2.5) * 0.055
          const rise = smoothstep(0, 1, clamp((up - lag) / (1 - 0.14), 0, 1))
          const sunk = height - (PEEK + 5 * selected[i]!) * s - slot.y
          return {
            face: slot.face, glyph: slot.glyph, w: slot.w, h: slot.h, x: slot.x, y: slot.y + sunk * (1 - rise) - lift * rise,
            selected: selected[i]!, hover: hover[i]!, alpha: shown * lerp(0.4, 1, rise),
          }
        }
        const lag = (i - 6) * 0.03
        const out = smoothstep(0, 1, clamp((open - lag) / (1 - 0.27), 0, 1))
        const x0 = source.x + (source.w - slot.w) / 2
        return {
          face: slot.face, glyph: slot.glyph, w: slot.w, h: slot.h,
          x: lerp(x0, slot.x, out), y: lerp(source.y, slot.y, out) - lift * out + (height - slot.y) * (1 - up) * 0.4,
          selected: selected[i]!, hover: hover[i]!, alpha: shown * out * smoothstep(0.1, 0.6, up),
        }
      })
    },
  }
}
