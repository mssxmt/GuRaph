import { UNITS_PER_BEAT } from '../../core/geometry.ts'
import { clamp } from '../../core/math.ts'
import { fitPath } from '../../core/workshop.ts'
import {
  type Bench, type Finger, type Grip, SLOP, type Shown, type VesselHit, contactOf, footprintOf, isBurning, openStep, setAlight, touching,
} from '../grip.ts'
import { PUT_OUT, wordsFor } from '../hints.ts'
import { createMotion, isTap } from '../motion.ts'
import { targetUnder } from './edges.ts'

export function toggleFire(bench: Bench, id: number): void {
  const on = !isBurning(bench, id)
  const commit = openStep(bench.workshop)
  setAlight(bench, id, on)
  commit()
  bench.bodies.nudge(id, 0, 0, on ? -2.2 : 1.2)
  bench.did('kindle')
}

/** A flame held to a vessel: a tap lights it or puts it out, drawing the flame up heats it, leading it away leaves a trail. */
export function flaming(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { workshop } = bench
  const { id } = hit
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const { heat } = workshop.vessel(id)!
  const shown: Partial<Shown> = { over: { vessel: id, zone: hit.zone }, words: isBurning(bench, id) ? PUT_OUT : wordsFor('kindle') }
  let heating = false
  return {
    shown,
    vessel: id,
    step(f) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      shown.contact = contactOf(stance, at, 0.05, 'fire', f)
      if (motion.reach <= SLOP + 2) return
      const dx = f.x - finger.x
      const dy = f.y - finger.y
      if (!heating) heating = hit.zone !== 'foot' && Math.abs(dy) > Math.abs(dx) * 1.1
      const led = Math.abs(dx) > Math.abs(dy) && at.over > 24
      if (!heating || led) {
        workshop.heat(id, heat)
        return tracing(bench, id, finger, commit)
      }
      workshop.heat(id, clamp(heat - dy / 280, 0, 1))
      shown.words = wordsFor('heat')
      shown.figures = `heat ${stance.vessel.heat.toFixed(2)}`
    },
    end(f) {
      if (heating) bench.did('heat')
      else if (motion.reach <= SLOP + 2 && motion.age(f.t) < 0.9) toggleFire(bench, id)
      commit()
    },
    cancel: commit,
  }
}

const STRIDE = 0.07

/** Evenly spaced and without the trembling of the hand, but still the way that was walked. */
export function smoothPath(points: readonly (readonly [number, number])[], spacing = 0.14): number[] {
  let line = points.map((p) => [p[0], p[1]] as [number, number])
  for (let round = 0; round < 3; round++)
    line = line.map((p, i) => {
      const a = line[i - 1]
      const b = line[i + 1]
      return a && b ? [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4] : p
    })
  const out: number[] = []
  let left = 0
  line.forEach((p, i) => {
    const a = line[i - 1]
    if (!a) return void out.push(p[0], p[1])
    const d = Math.hypot(p[0] - a[0], p[1] - a[1])
    let s = spacing - left
    for (; s <= d; s += spacing) out.push(a[0] + ((p[0] - a[0]) * s) / d, a[1] + ((p[1] - a[1]) * s) / d)
    left = d - (s - spacing)
  })
  const end = line[line.length - 1]
  if (end && left > spacing * 0.3) out.push(end[0], end[1])
  return out
}

const beatsAlong = (path: readonly number[]): number => {
  let sum = 0
  for (let i = 2; i < path.length; i += 2) sum += Math.hypot(path[i]! - path[i - 2]!, path[i + 1]! - path[i - 1]!)
  return Math.max(1, Math.round(sum / UNITS_PER_BEAT))
}

/** Fire led over the floor. The way it takes is the groove, and its length is the wait. */
export function tracing(bench: Bench, from: number, finger: Finger, commit = openStep(bench.workshop)): Grip {
  const { workshop } = bench
  const source = workshop.vessel(from)!
  const home = footprintOf(source).radius
  const points: [number, number][] = []
  const shown: Partial<Shown> = { words: '火の道' }
  let target: number | null = null
  let strayed = 0
  const look = (f: Finger): void => {
    const floor = bench.lens.floor(f.x, f.y)
    if (floor && Math.hypot(floor[0] - bench.lens.eye[0], floor[1] - bench.lens.eye[2]) < 40) {
      const last = points[points.length - 1]
      if (!last || Math.hypot(floor[0] - last[0], floor[1] - last[1]) >= STRIDE) points.push([floor[0], floor[1]])
      strayed = Math.max(strayed, Math.hypot(floor[0] - source.x, floor[1] - source.z))
    }
    const hit = targetUnder(bench, f, from)
    const back = floor !== null && strayed > home + 0.7 && Math.hypot(floor[0] - source.x, floor[1] - source.z) < home
    target = hit?.id ?? (back ? from : null)
    const end = target === null ? null : workshop.vessel(target)
    const drawn = smoothPath(points)
    const path = end && target !== from ? fitPath(source, end, drawn) : [source.x, source.z, ...outside(drawn, source, home)]
    const tip = path.length >= 2 ? path.slice(-2) : [source.x, source.z]
    shown.draft = { kind: 'fire', from, to: [tip[0]!, 0, tip[1]!], target, path }
    shown.over = target === null ? null : { vessel: target, zone: 'foot' }
    shown.words = target === from ? '火の道　自分に戻る' : '火の道'
    shown.figures = `${beatsAlong(target === null ? path.slice(2) : path)} beats`
  }
  look(finger)
  return {
    shown,
    vessel: from,
    step: look,
    end(f) {
      look(f)
      if (target !== null) {
        const link = workshop.trail(from, target, target === from ? undefined : smoothPath(points))
        if (link) {
          bench.did('trail')
          // Left burning, the other vessel would drown out the one thing a trail is for: waiting until the fire arrives.
          if (target !== from && isBurning(bench, from)) setAlight(bench, target, false)
        }
      }
      commit()
    },
    cancel: commit,
  }
}

function outside(path: readonly number[], source: { x: number; z: number }, radius: number): number[] {
  const kept: number[] = []
  for (let i = 0; i + 1 < path.length; i += 2)
    if (Math.hypot(path[i]! - source.x, path[i + 1]! - source.z) > radius) kept.push(path[i]!, path[i + 1]!)
  return kept
}

/** Pulling the light down over the room. A tap hands it back to the fires. */
export function dimming(bench: Bench, finger: Finger): Grip {
  const { workshop } = bench
  const start = bench.dusk
  const motion = createMotion(finger.x, finger.y, finger.t)
  let commit: (() => void) | null = null
  const shown: Partial<Shown> = { words: wordsFor('dusk') }
  return {
    shown,
    vessel: null,
    step(f) {
      motion.add(f.x, f.y, f.t)
      commit ??= openStep(workshop)
      workshop.setDusk(clamp(start + (f.y - finger.y) / 380, 0, 1))
      shown.figures = `dusk ${(workshop.world.dusk ?? 0).toFixed(2)}`
    },
    end(f) {
      if (commit) bench.did('dusk')
      else if (isTap(motion, f.t) && workshop.world.dusk !== null) {
        workshop.setDusk(null)
        shown.words = '明るさは火にまかせる'
        shown.figures = 'dusk auto'
      }
      commit?.()
    },
    cancel() {
      commit?.()
    },
  }
}
