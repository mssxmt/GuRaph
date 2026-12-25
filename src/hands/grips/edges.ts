import type { Zone } from '../../core/contract.ts'
import { type Vec3, clamp } from '../../core/math.ts'
import { type Bench, type Finger, type Grip, type Shown, openStep } from '../grip.ts'
import { LINK_WORDS, WIND_MOVES, wordsFor } from '../hints.ts'
import { linkFigures } from '../measure.ts'
import { type Hit, pick, trackWall } from '../pick.ts'
import { HOVER } from '../../core/geometry.ts'
import { mouthOf, wallOf, zoneHeight } from '../stance.ts'

/** A loose end jumps to a vessel this near. */
const MAGNET_PX = 46

/** The vessel a loose end would connect to, and where on it. */
export function targetUnder(bench: Bench, f: Finger, from: number): { id: number; zone: Zone } | null {
  const { lens, scene } = bench
  const hit = pick(lens, scene, f.x, f.y)
  if (hit.kind === 'vessel' && hit.id !== from) return { id: hit.id, zone: hit.zone }
  if (hit.kind === 'wheel' && hit.id !== from) return { id: hit.id, zone: 'foot' }
  if (hit.kind === 'comb' && hit.id !== from) return { id: hit.id, zone: 'body' }
  let best: { id: number; zone: Zone } | null = null
  let least = MAGNET_PX
  for (const s of scene.stances) {
    if (s.vessel.id === from) continue
    const at = trackWall(lens, s, f.x, f.y)
    if (at.depth < 0.1) continue
    const top = lens.spot(mouthOf(s)).y
    const bottom = lens.spot([s.x, s.y, s.z]).y
    const off = Math.hypot(at.over, Math.max(0, top - f.y, f.y - bottom))
    if (off >= least) continue
    least = off
    best = { id: s.vessel.id, zone: at.v > 0.9 ? 'rim' : at.v < 0.1 ? 'foot' : 'body' }
  }
  return best
}

/** A point under the finger at the depth of the vessel it came from, never below the floor. */
function floating(bench: Bench, f: Finger, from: number): Vec3 {
  const { lens } = bench
  const s = bench.stance(from)
  const depth = s ? lens.spot([s.x, s.y + s.height / 2, s.z]).depth : lens.camera.distance
  const { origin, dir } = lens.ray(f.x, f.y)
  const along = dir[0] * lens.forward[0] + dir[1] * lens.forward[1] + dir[2] * lens.forward[2]
  let t = depth / Math.max(0.2, along)
  if (origin[1] + dir[1] * t < HOVER && dir[1] < 0) t = (HOVER - origin[1]) / dir[1]
  return [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t]
}

/** Water and wind drawn from one vessel towards another. */
export function linking(bench: Bench, kind: 'water' | 'wind', from: number, finger: Finger, commit = openStep(bench.workshop)): Grip {
  const { workshop, sound } = bench
  const shown: Partial<Shown> = { words: LINK_WORDS[kind] }
  let target: { id: number; zone: Zone } | null = null
  sound.release(from)
  const look = (f: Finger): void => {
    target = targetUnder(bench, f, from)
    const s = target && bench.stance(target.id)
    const to = s && target ? (kind === 'water' ? mouthOf(s) : wallOf(s, 0, zoneHeight(target.zone))) : floating(bench, f, from)
    shown.draft = { kind, from, to, target: target?.id ?? null, path: [] }
    shown.over = target && { vessel: target.id, zone: kind === 'water' ? 'mouth' : target.zone }
    shown.words = target && kind === 'wind' ? `送る　${WIND_MOVES[target.zone]}` : kind === 'water' ? '注ぐ' : '送る'
    const name = target && workshop.vessel(target.id)?.name
    shown.figures = `${workshop.vessel(from)?.name ?? ''} → ${name ?? ''}`
  }
  look(finger)
  return {
    shown,
    vessel: from,
    step: look,
    end(f) {
      look(f)
      if (target) {
        const link = kind === 'water' ? workshop.pour(from, target.id) : workshop.blow(from, target.id, target.zone)
        if (link) {
          bench.bodies.nudge(target.id, 0, 0, 2.4)
          bench.did(kind === 'water' ? 'pour' : 'blow')
        }
      }
      commit()
    },
    cancel: commit,
  }
}

/** Any edge swells or thins under a hand that strokes it up or down. */
export function thickening(bench: Bench, hit: Extract<Hit, { kind: 'link' }>, finger: Finger): Grip {
  const { workshop } = bench
  const commit = openStep(workshop)
  const link = workshop.link(hit.id)!
  const { amount } = link
  const shown: Partial<Shown> = { words: wordsFor('amount'), figures: linkFigures(link, bench.runtime) }
  return {
    shown,
    vessel: null,
    step(f) {
      const now = workshop.link(hit.id)
      if (!now || Math.abs(f.y - finger.y) < 2) return
      workshop.setLinkAmount(hit.id, clamp(amount + (finger.y - f.y) / 230, 0, 1))
      shown.figures = linkFigures(now, bench.runtime)
    },
    end() {
      if (workshop.link(hit.id)?.amount !== amount) bench.did('amount')
      commit()
    },
    cancel: commit,
  }
}
