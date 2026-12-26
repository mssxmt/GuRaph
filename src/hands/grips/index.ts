import type { Bench, Finger, Grip, VesselHit } from '../grip.ts'
import type { Hit } from '../pick.ts'
import { chattering, laying, rolling, scooping } from './earth.ts'
import { linking, thickening } from './edges.ts'
import { dimming, flaming, stoking, toggleFire } from './fire.ts'
import { carrying, copying, kneading, leaning, shaping, sliding, wheeling, wringing } from './hand.ts'
import { looking, resting, tapping } from './look.ts'
import { severing, scraping, sinking } from './void.ts'
import { smoothing, wetting } from './water.ts'
import { hurrying, spinning } from './wind.ts'

/** The whole table of the concept in one place: what is held × where it touches. */
export function gripFor(bench: Bench, hit: Hit, finger: Finger): Grip {
  const { element } = bench.held
  switch (hit.kind) {
    case 'comb':
      return sliding(bench, hit, finger)
    case 'wheel':
      if (element === 'fire') return stoking(bench, hit, finger)
      return element === 'wind' ? spinning(bench, hit.id, finger, true) : wheeling(bench, hit, finger)
    case 'link':
      return element === 'void' ? severing(bench, hit.id, finger) : thickening(bench, hit, finger)
    case 'sky':
      return looking(bench, finger)
    case 'ground':
      return resting(bench, hit.x, hit.z, finger, onFloor(bench, hit.x, hit.z, finger))
    case 'vessel':
      return onVessel(bench, hit, finger)
  }
}

function onFloor(bench: Bench, x: number, z: number, finger: Finger): Grip {
  switch (bench.held.element) {
    case 'hand':
      return looking(bench, finger)
    case 'earth':
      return scooping(bench, x, z, finger)
    case 'water':
      return wetting(bench, finger)
    case 'fire':
      return dimming(bench, finger)
    case 'wind':
      return hurrying(bench, finger)
    case 'void':
      return severing(bench, null, finger)
  }
}

function onVessel(bench: Bench, hit: VesselHit, finger: Finger): Grip {
  const { held } = bench
  const { id, zone } = hit
  if (zone === 'mouth' && held.element !== 'fire') {
    // Fire goes in through the mouth, whatever else the hand is holding. Nobody has to be told where.
    const pours = held.element === 'water' || held.element === 'wind' ? held.element : null
    const on = pours && ((f: Finger): Grip => linking(bench, pours, id, f))
    return tapping(finger, () => toggleFire(bench, id), on, { over: { vessel: id, zone } }, id)
  }
  // The disc belongs to the wheel, not to the wall: it is what one picks a vessel up by.
  const onDisc = zone === 'foot' && hit.point[1] <= 0
  const lifting = (): Grip => (finger.alt ? copying : carrying)(bench, id, finger)
  switch (held.element) {
    case 'hand':
      if (zone === 'foot') return finger.shift ? leaning(bench, id, finger) : lifting()
      // The mouth is small. A tap that lands beside it was meant for it, and it is the first thing anybody is asked to do.
      if (zone === 'rim') return tapping(finger, () => toggleFire(bench, id), () => wringing(bench, hit, finger), { over: { vessel: id, zone } }, id)
      return hit.edge ? shaping(bench, hit, finger) : kneading(bench, hit, finger)
    case 'earth':
      if (onDisc) return lifting()
      return held.mark === 'rope' ? rolling(bench, hit, finger) : held.mark === 'chatter' ? chattering(bench, hit, finger) : laying(bench, hit, finger)
    case 'water':
      return onDisc ? lifting() : zone === 'rim' ? linking(bench, 'water', id, finger) : smoothing(bench, hit, finger)
    case 'fire':
      return flaming(bench, hit, finger)
    case 'wind':
      return spinning(bench, id, finger, false)
    case 'void':
      return zone === 'foot' ? sinking(bench, id, finger) : scraping(bench, hit, finger)
  }
}
