import type { Link, Runtime, Vessel, World } from '../core/contract.ts'
import { hzAt, girthGainAt, nearestTooth, octaves, scaleSpec, teethOf } from '../core/pitch.ts'
import { TAU, frac } from '../core/math.ts'
import type { Lens } from './lens.ts'
import type { Hit } from './pick.ts'
import type { Held } from './tray.ts'

/** Real values only: every figure here is what the sound engine will use, not decoration. */

const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const
const GAP = '  '

/** Nearest equal-tempered name, and how many cents the pitch is off it when that is audible. */
export function noteOf(hz: number): string {
  const midi = 69 + 12 * Math.log2(hz / 440)
  const near = Math.round(midi)
  const cents = Math.round((midi - near) * 100)
  const name = `${NOTES[((near % 12) + 12) % 12]}${Math.floor(near / 12) - 1}`
  return Math.abs(cents) < 6 ? name : `${name}${cents > 0 ? '+' : '−'}${Math.abs(cents)}`
}

export const signed = (x: number, digits: number): string => `${x < -(0.5 / 10 ** digits) ? '−' : '+'}${Math.abs(x).toFixed(digits)}`
export const hertz = (hz: number): string => (hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(1)} Hz`)
export const decibels = (gain: number): string => `${signed(20 * Math.log10(Math.max(1e-6, gain)), 1)} dB`

/** The tooth that will read a mark at this height. */
export function pitchAt(vessel: Vessel, world: World, v: number): number {
  const teeth = teethOf(vessel, world)
  return teeth.n ? teeth.hz[nearestTooth(teeth, v)]! : hzAt(v, vessel.height, vessel.shift)
}

/** Position in the loop counted the way musicians do: the first beat is 1. */
export const beatAt = (u: number, beats: number): string => `${(frac(u) * beats + 1).toFixed(2)}/${tidy(beats)}`
export const tidy = (x: number): string => (Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100))

/** Slow wheels in seconds per turn, fast ones in turns per second: whichever a person can picture. */
export const turning = (rate: number): string =>
  rate <= 1e-4 ? '0 rev/s' : rate < 0.5 ? `${(1 / rate).toFixed(2)} s/rev` : `${rate.toFixed(rate < 10 ? 2 : 1)} rev/s`

export function figuresAt(hit: Hit, held: Held, world: World, runtime: Runtime, lens: Lens): string {
  switch (hit.kind) {
    case 'vessel': {
      const vessel = world.vessels.find((v) => v.id === hit.id)
      return vessel ? wallFigures(hit, held, vessel, world, runtime) : ''
    }
    case 'comb': {
      const vessel = world.vessels.find((v) => v.id === hit.id)
      if (!vessel) return ''
      const spec = scaleSpec(world.scale)
      return `${NOTES[world.root]} ${spec.name}${GAP}${noteOf(hzAt(0, vessel.height, vessel.shift))}–${noteOf(hzAt(1, vessel.height, vessel.shift))}`
    }
    case 'wheel': {
      const vessel = world.vessels.find((v) => v.id === hit.id)
      return vessel ? `${tidy(vessel.beats)} beats${GAP}${turning(runtime.vessels.get(hit.id)?.rate ?? 0)}` : ''
    }
    case 'link': {
      const link = world.links.find((l) => l.id === hit.id)
      return link ? linkFigures(link, runtime) : ''
    }
    default:
      if (held.element === 'water') return `space ${world.space.toFixed(2)}`
      if (held.element === 'wind') return `${tidy(world.bpm)} BPM`
      if (held.element === 'fire') return world.dusk === null ? 'dusk auto' : `dusk ${world.dusk.toFixed(2)}`
      if (hit.kind === 'ground') return `x ${signed(hit.x, 2)}${GAP}z ${signed(hit.z, 2)}`
      return `az ${signed(((frac(lens.camera.yaw + 0.5) - 0.5) * 360), 0)}°${GAP}el ${(lens.camera.pitch * 360).toFixed(0)}°`
  }
}

function wallFigures(hit: Extract<Hit, { kind: 'vessel' }>, held: Held, vessel: Vessel, world: World, runtime: Runtime): string {
  const live = runtime.vessels.get(vessel.id)
  const pitch = pitchAt(vessel, world, hit.v)
  if (hit.zone === 'mouth') return `heat ${vessel.heat.toFixed(2)}${GAP}wet ${vessel.wet.toFixed(2)}`
  if (hit.zone === 'rim' && held.element === 'hand') return `twist ${signed(vessel.twist, 2)}${GAP}${octaves(vessel.height).toFixed(1)} oct`
  if (hit.zone === 'foot' && held.element === 'hand') return `x ${signed(vessel.x, 2)}${GAP}z ${signed(vessel.z, 2)}`
  if (hit.edge !== 0 && held.element === 'hand') return `${decibels(girthGainAt(vessel.profile, hit.v))}${GAP}${noteOf(pitch)}`
  if (held.element === 'wind') return `×${tidy(vessel.speed)}${GAP}${turning(live?.rate ?? 0)}`
  if (held.element === 'fire') return `heat ${vessel.heat.toFixed(2)}${GAP}${burnFigures(live?.turnsLeft)}`
  return `${noteOf(pitch)}${GAP}${hertz(pitch)}${GAP}${beatAt(hit.u, vessel.beats)}`
}

const burnFigures = (turnsLeft: number | undefined): string =>
  turnsLeft === undefined || Number.isNaN(turnsLeft) ? '∞' : `${turnsLeft.toFixed(1)} rev`

export function linkFigures(link: Link, runtime: Runtime): string {
  const amount = `${Math.round(link.amount * 100)} %`
  if (link.kind === 'fire') return `${tidy(link.beats)} beats${GAP}${amount}`
  if (link.kind === 'water') return `${amount}${GAP}${decibels(runtime.streams.get(link.id) ?? 0)}`
  return amount
}

/** Direction the camera looks along the floor, for things that should face the player. */
export const headingOf = (yaw: number): [number, number] => [-Math.sin(yaw * TAU), -Math.cos(yaw * TAU)]
