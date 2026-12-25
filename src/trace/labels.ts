import { clamp, lerp } from '../core/math.ts'

export type Rect = readonly [left: number, top: number, right: number, bottom: number]

/** The figures of one vessel, before it is known where there is room for them. */
export interface Tag {
  id: number
  /** The vessel itself in the picture. */
  box: Rect
  /** Where its notes leave the comb, as long as it plays. */
  wake: Rect | null
  width: number
  height: number
  /** Height of the name alone. */
  least: number
}

export interface Place {
  /** 1 right of the vessel, −1 left of it. */
  side: 1 | -1
  /** Where along the height of the vessel it begins: 0 at the lip, 1 so that it ends at the foot. */
  slot: number
  /** Nothing but the name. */
  short: boolean
  /** The edge next to the vessel. */
  x: number
  /** The upper edge. */
  y: number
}

const APART = 18
const MARGIN = 6
/** In order of preference, and what it costs to go there. */
const SLOTS: readonly (readonly [slot: number, cost: number])[] = [[0, 0], [0.5, 0.12], [1, 0.2], [-0.6, 0.3], [1.6, 0.34], [-1.3, 0.5], [2.3, 0.55]]
const SIDES: readonly (readonly [1 | -1, number])[] = [[1, 0], [-1, 0.1]]
const ON_FIGURES = 7
const ON_A_VESSEL = 1.6
const OUTSIDE = 12
const NAME_ONLY = 0.6
/** Has to be beaten by this much, or a turning camera would make them hop to and fro. */
const LOYALTY = 0.45

export const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))

/**
 * Finds room for everybody's figures, the most important first. Pushing overlapping labels down the picture instead ends
 * with lines across half of it, and nobody can tell any more which figures belong to which vessel.
 */
export function arrange(
  tags: readonly Tag[], taken: readonly Rect[], width: number, height: number, before: ReadonlyMap<number, Place> = new Map(),
): Map<number, Place> {
  const places = new Map<number, Place>()
  const written = [...taken]
  for (const tag of tags) {
    const [x0, y0, x1, y1] = tag.box
    const was = before.get(tag.id)
    let best: Place | null = null
    let bestRect: Rect | null = null
    let least = Infinity
    for (const short of tag.least < tag.height ? [false, true] : [false]) {
      const h = short ? tag.least : tag.height
      for (const [side, aside] of SIDES)
        for (const [slot, away] of SLOTS) {
          const loyal = was !== undefined && was.side === side && was.slot === slot && was.short === short
          let cost = aside + away + (short ? NAME_ONLY : 0) - (loyal ? LOYALTY : 0)
          if (cost >= least) continue
          const x = side === 1 ? x1 + APART : x0 - APART
          // Beyond the ends it moves on by its own height, not by that of the vessel: small vessels would leave it no choice.
          const y = slot < 0 ? y0 + slot * h : slot > 1 ? y1 - h + (slot - 1) * h : lerp(y0, Math.max(y0, y1 - h), slot)
          const rect: Rect = side === 1 ? [x, y, x + tag.width, y + h] : [x - tag.width, y, x, y + h]
          const area = tag.width * h
          const inside = overlap(rect, [MARGIN, MARGIN, width - MARGIN, height - MARGIN])
          cost += (1 - clamp(inside / area, 0, 1)) * OUTSIDE
          for (const other of written) cost += (overlap(rect, other) / area) * ON_FIGURES
          for (const other of tags) {
            if (other.id !== tag.id) cost += (overlap(rect, other.box) / area) * ON_A_VESSEL
            if (other.wake) cost += (overlap(rect, other.wake) / area) * ON_A_VESSEL
          }
          if (cost >= least) continue
          least = cost
          best = { side, slot, short, x, y }
          bestRect = rect
        }
    }
    if (!best || !bestRect) continue
    places.set(tag.id, best)
    written.push(bestRect)
  }
  return places
}
