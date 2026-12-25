import { vi } from 'vitest'
import { createSoundHost } from '../../src/audio/host.ts'
import { type Element, type Mark, type SoundHost, type Vessel, type Workshop, type World, COLS, ROWS } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import type { Vec3 } from '../../src/core/math.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { type Hands, type HandsOptions, createHands } from '../../src/hands/hands.ts'
import { createLens } from '../../src/hands/lens.ts'
import { type Stance, combPoint, mouthOf, stanceOf, wallOf } from '../../src/hands/stance.ts'

export const W = 1600
export const H = 1000
export const FRAME = 1 / Number(process.env.FPS ?? 60)

export interface Point {
  x: number
  y: number
}
export interface Verb {
  name: string
  args: readonly unknown[]
}

/** The real sound before its first gesture: wheels turn and fire burns, but nothing can be heard. */
export interface SilentHost extends SoundHost {
  /** Everything the hands asked of it. */
  readonly calls: Verb[]
}

/** A whole workshop with a player in front of it, and nobody watching. */
export interface Stage {
  workshop: Workshop
  sound: SilentHost
  hands: Hands
  /** Verbs that changed the world, in order; begin and commit left out. */
  verbs: Verb[]
  count(name: string): number
  hold(element: Element, mark?: Mark): void
  wait(seconds: number): void
  /** Where a point of the world is on the screen. */
  see(p: Vec3): Point
  stance(id: number): Stance
  wall(id: number, angle: number, v: number): Point
  mouth(id: number): Point
  comb(id: number, y: number): Point
  floor(x: number, z: number): Point
  press(p: Point, keys?: { shift?: boolean; alt?: boolean; button?: 'use' | 'look' | 'pan' }): void
  slide(to: Point, seconds: number): void
  by(dx: number, dy: number, seconds: number): void
  lift(): void
  tap(p: Point): void
  /** begin() calls without their commit(). Anything but 0 after a stroke means undo is broken. */
  open(): number
}

export function world(...vessels: Vessel[]): World {
  return { ...emptyWorld(7), vessels }
}
export const jar = (id = 1, x = 0, z = 0): Vessel => ({ ...bareVessel(id, `器${id}`, x, z, 0), kindled: false })

export function createStage(initial: World = world(jar()), wishes: Pick<HandsOptions, 'still'> = {}): Stage {
  let now = 0
  let open = 0
  const verbs: Verb[] = []
  const real = createWorkshop(initial)
  const quiet = new Set(['subscribe', 'vessel', 'link', 'begin', 'commit'])
  const workshop = new Proxy(real, {
    get(target, name: keyof Workshop & string) {
      const value = target[name]
      if (typeof value !== 'function') return value
      return (...args: never[]) => {
        if (name === 'begin') open++
        if (name === 'commit') open--
        if (!quiet.has(name)) verbs.push({ name, args })
        return (value as (...a: never[]) => unknown)(...args)
      }
    },
  })
  vi.spyOn(performance, 'now').mockImplementation(() => now * 1000)
  const sound = listenTo(createSoundHost())
  sound.attach(workshop)
  const hands = createHands({ workshop, sound, width: W, height: H, ...wishes })
  let at: Point = { x: 0, y: 0 }
  let keys = { shift: false, alt: false }
  const finger = () => ({ ...at, t: now, pressure: 0.5, ...keys })
  const frame = (): void => {
    now += FRAME
    hands.step(FRAME, now, sound.runtime(), 0)
  }
  const lens = () => createLens(hands.rig.camera, W, H)
  const stance = (id: number): Stance => stanceOf(real.vessel(id)!, sound.runtime().vessels.get(id), hands.bodies.poseOf(id))
  const see = (p: Vec3): Point => lens().spot(p)

  const stage: Stage = {
    workshop, sound, hands, verbs, see, stance,
    count: (name) => verbs.filter((v) => v.name === name).length,
    hold(element, mark) {
      hands.take({ kind: 'element', element })
      if (mark) hands.take({ kind: 'mark', mark, clay: hands.held.clay })
    },
    wait(seconds) {
      for (let i = 0; i < Math.round(seconds / FRAME); i++) frame()
    },
    wall: (id, angle, v) => see(wallOf(stance(id), angle, v)),
    mouth: (id) => see(mouthOf(stance(id))),
    comb: (id, y) => see(combPoint(real.vessel(id)!, y)),
    floor: (x, z) => see([x, 0, z]),
    press(p, { shift = false, alt = false, button } = {}) {
      at = { x: p.x, y: p.y }
      keys = { shift, alt }
      hands.press(finger(), button)
    },
    slide(to, seconds) {
      const from = at
      const n = Math.max(1, Math.round(seconds / FRAME))
      for (let i = 1; i <= n; i++) {
        at = { x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n }
        hands.point(finger())
        frame()
      }
    },
    by: (dx, dy, seconds) => stage.slide({ x: at.x + dx, y: at.y + dy }, seconds),
    lift: () => hands.lift(finger()),
    tap(p) {
      stage.press(p)
      stage.wait(0.08)
      stage.lift()
    },
    open: () => open,
  }
  stage.wait(0.2)
  return stage
}

function listenTo(host: SoundHost): SilentHost {
  const calls: Verb[] = []
  const quiet = new Set(['attach', 'runtime', 'start'])
  return new Proxy(host as SilentHost, {
    get(target, name: keyof SilentHost & string) {
      if (name === 'calls') return calls
      const value = target[name]
      if (typeof value !== 'function') return value
      return (...args: never[]) => {
        if (!quiet.has(name)) calls.push({ name, args })
        return (value as (...a: never[]) => unknown)(...args)
      }
    },
  })
}

/** Total relief of one layer, as a rough "how much clay is there". */
export function clayOn(vessel: Vessel, layer: number): number {
  let sum = 0
  for (let i = layer * ROWS * COLS; i < (layer + 1) * ROWS * COLS; i++) sum += vessel.field[i]!
  return sum
}

/** Strongest relief in every column of a layer. */
export function columnsOf(vessel: Vessel, layer: number): Float32Array {
  const out = new Float32Array(COLS)
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) out[c] = Math.max(out[c]!, vessel.field[(layer * ROWS + r) * COLS + c]!)
  return out
}

/** Columns at which something begins: the attacks the ear would hear. */
export function attacksOf(vessel: Vessel, layer: number, level = 0.3): number[] {
  const columns = columnsOf(vessel, layer)
  const hits: number[] = []
  for (let c = 0; c < COLS; c++) if (columns[c]! >= level && columns[(c + COLS - 1) % COLS]! < level) hits.push(c)
  return hits
}

export function strongestAt(vessel: Vessel, layer: number): { u: number; v: number; value: number } {
  let best = 0
  for (let i = 0; i < ROWS * COLS; i++) if (vessel.field[layer * ROWS * COLS + i]! > vessel.field[layer * ROWS * COLS + best]!) best = i
  return { u: (best % COLS) / COLS, v: (Math.floor(best / COLS) + 0.5) / ROWS, value: vessel.field[layer * ROWS * COLS + best]! }
}
