import type { Element, Engraving, World } from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { ease } from '../core/math.ts'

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
  step(dt: number, world: World, progress: Progress, holding: Element): void
}

/** Four short sentences cut into the floor, one after the other, each next to the thing it speaks of. */
export function createGuide(finished: boolean): Guide {
  let done = finished
  let reached = 0
  let written: { lesson: number; engraving: Engraving }[] = []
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
    step(dt, world, progress, holding) {
      // Going out again does not bring an earlier lesson back.
      reached = done ? LESSONS.length : progress.vessels === 0 ? 2 : Math.max(reached, lessonFor(progress))
      if (reached >= LESSONS.length) done = true
      const current = done ? -1 : reached
      waited += dt
      if (current >= 0 && !written.some((w) => w.lesson === current)) {
        // Let the last one fade before the next one is cut.
        const place = written.length === 0 && waited > 0.8 ? placeFor(current, world) : null
        if (place) written.push({ lesson: current, engraving: { ...place, text: LESSONS[current]!, size: 0.17, align: 'center', alpha: 0 } })
      }
      for (const w of written) {
        if (w.lesson === current) {
          const place = placeFor(current, world)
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

function placeFor(lesson: number, world: World): { x: number; z: number } | null {
  const first = world.vessels[0]
  if (!first) return { x: 0, z: 0.4 }
  const front = { x: first.x, z: first.z + wheelRadius(first.beats) + 0.34 }
  if (lesson < 2) return front
  if (lesson === 2) return { x: first.x + wheelRadius(first.beats) + 1.5, z: first.z + 0.5 }
  const second = world.vessels[world.vessels.length - 1]!
  return { x: (first.x + second.x) / 2, z: Math.max(first.z, second.z) + wheelRadius(first.beats) + 0.34 }
}
