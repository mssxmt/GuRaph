import { type Ray, UNITS_PER_BEAT } from '../../core/geometry.ts'
import { TAU, clamp } from '../../core/math.ts'
import { fitPath } from '../../core/workshop.ts'
import {
  type Bench, type Finger, type Grip, SLOP, type Shown, type VesselHit, contactOf, footprintOf, isBurning, openStep, setAlight, touching,
} from '../grip.ts'
import { PUT_OUT, wordsFor } from '../hints.ts'
import { burning, tidy } from '../measure.ts'
import { createMotion, isTap } from '../motion.ts'
import { type Hit, lowest, pick, trackWall } from '../pick.ts'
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
  // The foot counts as the floor. Seen from above, the belly hides it, and a way that began there was drawn too high.
  const lifted = hit.zone === 'foot' ? 0 : hit.point[1]
  const commit = openStep(workshop)
  const motion = createMotion(finger.x, finger.y, finger.t)
  const { heat } = workshop.vessel(id)!
  const shown: Partial<Shown> = { over: { vessel: id, zone: hit.zone }, words: isBurning(bench, id) ? PUT_OUT : wordsFor('kindle') }
  let heating = false
  return orAcross(bench, id, lifted, finger, commit, () => workshop.heat(id, heat), {
    shown,
    vessel: id,
    step(f) {
      const now = touching(bench, id, f)
      if (!now) return
      const { stance, at } = now
      motion.add(f.x, f.y, f.t)
      shown.contact = contactOf(stance, at, 0.05, 'fire', f)
      if (motion.reach <= TOUCH) return
      const dx = f.x - finger.x
      const dy = f.y - finger.y
      if (!heating) heating = hit.zone !== 'foot' && Math.abs(dy) > Math.abs(dx) * 1.1
      const led = Math.abs(dx) > Math.abs(dy) && at.over > 24
      if (!heating || led) {
        workshop.heat(id, heat)
        return tracing(bench, id, lifted, [finger], commit)
      }
      workshop.heat(id, clamp(heat - dy / 280, 0, 1))
      shown.words = wordsFor('heat')
      shown.figures = `熱 ${stance.vessel.heat.toFixed(2)}`
    },
    end(f) {
      if (heating) bench.did('heat')
      else if (motion.reach <= TOUCH && motion.age(f.t) < 0.9) toggleFire(bench, id)
      commit()
    },
    cancel: commit,
  })
}

/** Pixels within which a flame has only touched something. */
const TOUCH = SLOP + 2
/** Tells arriving at a vessel from passing over the ring around it. */
const ARRIVED = 0.08

/**
 * Over another vessel a flame is on its way there, whatever it has been doing until then, and led on past that one it does so
 * again. Deciding once and for all at the first movement was rejected: upwards is hotter, but it is also where the vessels
 * farther back are, and only where the finger ends up shows which of the two was meant.
 */
function orAcross(bench: Bench, from: number, lifted: number, first: Finger, commit: () => void, undo: () => void, alone: Grip): Grip {
  const walked = [first]
  let way: Grip | null = null
  let there = 0
  let reach = 0
  const isOnAnother = (f: Finger): boolean => {
    // Where one stands in front of another, a finger that only trembles touches both of them.
    reach = Math.max(reach, Math.hypot(f.x - first.x, f.y - first.y))
    if (reach <= TOUCH) return false
    const hit = pick(bench.lens, bench.scene, f.x, f.y)
    return 'id' in hit && hit.kind !== 'link' && hit.id !== from && bench.workshop.vessel(from) !== undefined
  }
  const setOut = (f: Finger): Grip => {
    undo()
    return tracing(bench, from, lifted, [...walked, f], commit)
  }
  return {
    vessel: from,
    get shown() {
      return (way ?? alone).shown
    },
    step(f, dt) {
      const last = walked.at(-1)!
      if (Math.hypot(f.x - last.x, f.y - last.y) >= STRIDE_PX) walked.push(f)
      if (way && targetUnder(bench, f, from)) return way.step(f, dt)
      way = null
      there = isOnAnother(f) ? there + dt : 0
      if (there <= ARRIVED) return alone.step(f, dt)
      way = setOut(f)
    },
    end(f) {
      if (!way && isOnAnother(f)) way = setOut(f)
      ;(way ?? alone).end(f)
    },
    cancel: commit,
  }
}

/** Turns a fire may last, from one to for ever. */
export const TURNS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 24, 32, 48, 64, 0]
const PER_TURN = 0.13

/** A flame held to the rim of the wheel: led outwards, the fire lasts for more turns before it moves on. */
export function stoking(bench: Bench, hit: Extract<Hit, { kind: 'wheel' }>, finger: Finger): Grip {
  const { workshop, sound } = bench
  const { id } = hit
  const commit = openStep(workshop)
  const { x, z, burn } = workshop.vessel(id)!
  const shown: Partial<Shown> = { over: { vessel: id, zone: 'wheel' }, words: wordsFor('burn'), figures: burning(burn) }
  const [sin, cos] = [Math.sin(hit.angle * TAU), Math.cos(hit.angle * TAU)]
  /** Along one line through the centre and out on the other side: a small wheel has no room for this between rim and foot. */
  const outwards = (f: Finger): number | null => {
    const floor = bench.lens.floor(f.x, f.y)
    return floor && (floor[0] - x) * sin + (floor[1] - z) * cos
  }
  const from = outwards(finger) ?? hit.radius
  const first = TURNS.reduce((best, t, i) => (t > 0 && Math.abs(t - burn) < Math.abs(TURNS[best]! - burn) ? i : best), 0)
  const rung = burn === 0 ? TURNS.length - 1 : first
  return orAcross(bench, id, 0, finger, commit, () => workshop.setBurn(id, burn), {
    shown,
    vessel: id,
    step(f) {
      const now = workshop.vessel(id)
      const at = outwards(f)
      if (!now || at === null) return
      const steps = Math.round((at - from) / PER_TURN)
      const turns = steps === 0 ? burn : TURNS[clamp(rung + steps, 0, TURNS.length - 1)]!
      if (turns !== now.burn) {
        workshop.setBurn(id, turns)
        sound.knock(id, 0.02, 0.12)
      }
      const beats = now.burn * now.beats
      shown.words = now.burn ? `${now.burn} 周燃える` : '消すまで燃える'
      shown.figures = now.burn ? `${tidy(beats)} 拍  ${((beats * 60) / workshop.world.bpm).toFixed(1)} 秒` : null
    },
    end() {
      if (workshop.vessel(id)?.burn !== burn) bench.did('burn')
      commit()
    },
    cancel: commit,
  })
}

/** Between two points of a trail that is being drawn. */
const STRIDE_PX = 4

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

type Flat = readonly [x: number, z: number]
/** A finger that points at the horizon means nothing that far away. */
const FAR = 40

/**
 * Where a flame is over the floor that is carried along this ray, never higher than `most`: as close as it gets to the way
 * from a to b. The floor under the finger was what counted before. Behind a vessel that is far away, and fire led straight
 * from one mouth to the next took twenty metres.
 */
function shadow({ origin: [x, y, z], dir: [dx, dy, dz] }: Ray, most: number, a: Flat, b: Flat): Flat | null {
  const flat = Math.hypot(dx, dz)
  const reach = FAR / Math.max(1e-6, flat)
  const [low, high] = [-y / dy, (most - y) / dy]
  const [from, to] = dy < 0 ? [Math.max(0, high), Math.min(reach, low)] : [0, y > most ? -1 : Math.min(reach, dy > 0 ? high : reach)]
  if (from > to) return null
  const [ex, ez] = [b[0] - a[0], b[1] - a[1]]
  const long = ex * ex + ez * ez
  const off = (t: number): number => {
    const [px, pz] = [x + dx * t - a[0], z + dz * t - a[1]]
    const along = long > 0 ? clamp((px * ex + pz * ez) / long, 0, 1) : 0
    return Math.hypot(px - ex * along, pz - ez * along)
  }
  const t = lowest(off, from, to)
  return [x + dx * t, z + dz * t]
}

/** Fire taken from so high up on a vessel and led to another one. The way it takes is the groove, and its length is the wait. */
function tracing(bench: Bench, from: number, lifted: number, walked: readonly Finger[], commit: () => void): Grip {
  const { workshop } = bench
  const source = workshop.vessel(from)!
  const home = footprintOf(source).radius
  const start: Flat = [source.x, source.z]
  const rays: Ray[] = []
  let last: Finger | null = null
  const shown: Partial<Shown> = { words: '火の道' }
  let target: number | null = null
  let strayed = 0
  let drawn: number[] = []
  const follow = (f: Finger): Ray => {
    // Asked for anew each time: the eye may still be on its way.
    const ray = bench.lens.ray(f.x, f.y)
    if (!last || Math.hypot(f.x - last.x, f.y - last.y) >= STRIDE_PX) {
      rays.push(ray)
      last = f
    }
    return ray
  }
  const look = (f: Finger): void => {
    const { lens } = bench
    const ray = follow(f)
    const tip = shadow(ray, lifted, start, start)
    const away = tip ? Math.hypot(tip[0] - source.x, tip[1] - source.z) : 0
    strayed = Math.max(strayed, away)
    const under = targetUnder(bench, f, from)
    const back = tip !== null && strayed > home + 0.7 && away < home
    target = under?.id ?? (back ? from : null)
    const end = target === null ? null : workshop.vessel(target)
    const stance = under && under.zone !== 'foot' ? bench.stance(under.id) : null
    const most = Math.max(lifted, stance ? stance.y + stance.height * trackWall(lens, stance, f.x, f.y).v : 0)
    const goal: Flat = end ? [end.x, end.z] : start
    const points = [...rays, ray].map((r) => shadow(r, most, start, goal)).filter((p) => p !== null)
    drawn = smoothPath(points)
    const path = end && target !== from ? fitPath(source, end, drawn) : [source.x, source.z, ...outside(drawn, source, home)]
    const [x, z] = path.slice(-2) as [number, number]
    shown.draft = { kind: 'fire', from, to: [x, 0, z], target, path }
    shown.over = target === null ? null : { vessel: target, zone: 'foot' }
    shown.words = target === from ? '火の道　自分に戻る' : '火の道'
    shown.figures = `${beatsAlong(target === null ? path.slice(2) : path)} 拍`
  }
  walked.slice(0, -1).forEach(follow)
  look(walked.at(-1)!)
  return {
    shown,
    vessel: from,
    step: look,
    end(f) {
      look(f)
      if (target !== null) {
        const link = workshop.trail(from, target, target === from ? undefined : drawn)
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
      shown.figures = `暗 ${(workshop.world.dusk ?? 0).toFixed(2)}`
    },
    end(f) {
      if (commit) bench.did('dusk')
      else if (isTap(motion, f.t) && workshop.world.dusk !== null) {
        workshop.setDusk(null)
        shown.words = '明るさは火にまかせる'
        shown.figures = null
      }
      commit?.()
    },
    cancel() {
      commit?.()
    },
  }
}
