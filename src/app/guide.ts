import type { Element, Engraving, Tile, World } from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { TAU, ease } from '../core/math.ts'

/** What a newcomer has already managed to do. */
export interface Progress {
  lit: boolean
  laid: boolean
  vessels: number
  tied: boolean
}

export const LESSONS = ['口に触れる', '回る壁に触れる', '床をすくい上げる', '火で結ぶ'] as const

export const lessonFor = (p: Progress): number => (p.vessels === 0 ? 2 : !p.lit ? 0 : !p.laid ? 1 : p.vessels < 2 ? 2 : !p.tied ? 3 : LESSONS.length)

/** What has to be in the hand for it. */
const NEEDS: readonly (Element | null)[] = [null, 'earth', 'earth', 'fire']

export interface Guide {
  readonly engravings: Engraving[]
  /** The tile that should draw attention to itself. */
  readonly beckons: Element | null
  /** All four are done; nothing will be written any more. */
  readonly finished: boolean
  restart(): void
  /** Enough said. */
  dismiss(): void
  /** `yaw` is where the player stands, in turns: words are cut on the near side. */
  step(dt: number, world: World, progress: Progress, holding: Element, yaw?: number): void
}

/** Four short sentences cut into the floor, one after the other, each next to the thing it speaks of. */
export function createGuide(finished: boolean): Guide {
  let done = finished
  let reached = 0
  let written: { lesson: number; yaw: number; engraving: Engraving }[] = []
  let beckons: Element | null = null
  let waited = 0
  return {
    get engravings() {
      return written.map((w) => w.engraving)
    },
    get beckons() {
      return beckons
    },
    get finished() {
      return done
    },
    restart() {
      done = false
      reached = 0
    },
    dismiss() {
      done = true
    },
    step(dt, world, progress, holding, yaw = 0) {
      // Going out again does not bring an earlier lesson back.
      reached = done ? LESSONS.length : progress.vessels === 0 ? 2 : Math.max(reached, lessonFor(progress))
      if (reached >= LESSONS.length) done = true
      const current = done ? -1 : reached
      waited += dt
      if (current >= 0 && !written.some((w) => w.lesson === current)) {
        // Let the last one fade before the next one is cut.
        const place = written.length === 0 && waited > 0.8 ? placeFor(current, world, yaw) : null
        if (place) written.push({ lesson: current, yaw, engraving: { ...place, text: LESSONS[current]!, size: 0.085, align: 'center', alpha: 0, yaw } })
      }
      for (const w of written) {
        if (w.lesson === current) {
          // Cut once, it stays: walking around the vessel does not drag the words along.
          const place = placeFor(current, world, w.yaw)
          if (place) Object.assign(w.engraving, place)
        }
        w.engraving.alpha = ease(w.engraving.alpha, w.lesson === current ? 1 : 0, w.lesson === current ? 1.6 : 3.2, dt)
      }
      const before = written.length
      written = written.filter((w) => w.lesson === current || w.engraving.alpha > 0.02)
      if (written.length < before) waited = 0
      const needs = current >= 0 ? NEEDS[current]! : null
      beckons = needs !== null && needs !== holding ? needs : null
    },
  }
}

/** The tile that is needed next breathes slowly, like something that would like to be picked up. */
export function beckon(tiles: readonly Tile[], element: Element, time: number): void {
  const tile = tiles.find((t) => t.face.kind === 'element' && t.face.element === element)
  if (!tile) return
  const breath = 0.5 - 0.5 * Math.cos(time * 2.6)
  tile.hover = Math.max(tile.hover, breath)
  tile.y -= 6 * breath
}

function placeFor(lesson: number, world: World, yaw: number): { x: number; z: number } | null {
  const near = { x: Math.sin(yaw * TAU), z: Math.cos(yaw * TAU) }
  const right = { x: near.z, z: -near.x }
  const first = world.vessels[0]
  if (!first) return { x: near.x * 0.4, z: near.z * 0.4 }
  const wheel = wheelRadius(first.beats)
  const from = (x: number, z: number, towards: number, aside = 0): { x: number; z: number } => ({
    x: x + near.x * towards + right.x * aside, z: z + near.z * towards + right.z * aside,
  })
  if (lesson < 2) return from(first.x, first.z, wheel + 0.26)
  if (lesson === 2) return from(first.x, first.z, 0.4, wheel + 1.3)
  const second = world.vessels[world.vessels.length - 1]!
  return from((first.x + second.x) / 2, (first.z + second.z) / 2, wheel + 0.5)
}
