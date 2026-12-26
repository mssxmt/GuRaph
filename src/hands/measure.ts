import type { Link, Runtime, Vessel, World } from '../core/contract.ts'
import { frac, turnDelta } from '../core/math.ts'
import { girthGainAt, hzAt, nearestTooth, octaves, scaleSpec, teethOf } from '../core/pitch.ts'
import { beats, decibels, hertz, noteName } from '../trace/units.ts'
import type { Lens } from './lens.ts'
import type { Hit } from './pick.ts'
import type { Held } from './tray.ts'

/**
 * Real values only: every figure here is what the sound engine will use, not decoration. The measuring layer writes
 * a label next to every vessel and next to every finger on clay; whatever stands there is not said again here.
 */

const GAP = '  '

export const signed = (x: number, digits: number): string => `${x < -(0.5 / 10 ** digits) ? '−' : '+'}${Math.abs(x).toFixed(digits)}`
export const tidy = (x: number): string => (Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100))
export const gain = (g: number): string => `${signed(20 * Math.log10(Math.max(1e-6, g)), 1)} dB`

/** The tooth that will read a mark at this height. */
export function pitchAt(vessel: Vessel, world: World, v: number): number {
  const teeth = teethOf(vessel, world)
  return teeth.n ? teeth.hz[nearestTooth(teeth, v)]! : hzAt(v, vessel.height, vessel.shift)
}

export const burning = (turns: number): string => (turns ? `燃 ${turns} 周` : '燃 消すまで')

/** Beats by which the loop comes in after the beat of the world; negative when it comes in before. Never more than half a turn. */
export function lateness({ offset, beats: of }: Pick<Vessel, 'offset' | 'beats'>): number {
  const late = -turnDelta(0, offset) * of
  return Math.abs(late) < 1e-6 ? 0 : late
}

export const beatAt = (u: number, of: number): string => `${beats(frac(u) * of)} / ${tidy(of)} 拍`

/** Slow wheels in seconds per turn, fast ones in turns per second: whichever a person can picture. */
export const turning = (rate: number): string =>
  rate <= 1e-4 ? '止' : rate < 0.5 ? `${(1 / rate).toFixed(2)} s/rev` : `${rate.toFixed(rate < 10 ? 2 : 1)} rev/s`

export function figuresAt(hit: Hit, held: Held, world: World, runtime: Runtime, lens: Lens): string {
  switch (hit.kind) {
    case 'vessel': {
      const vessel = world.vessels.find((v) => v.id === hit.id)
      return vessel ? wallFigures(hit, held, vessel, world) : ''
    }
    case 'comb': {
      const vessel = world.vessels.find((v) => v.id === hit.id)
      if (!vessel) return ''
      const [low, high] = [0, 1].map((v) => noteName(hzAt(v, vessel.height, vessel.shift)))
      return `${scaleSpec(world.scale).name}${GAP}${low} – ${high}`
    }
    case 'wheel': {
      const vessel = world.vessels.find((v) => v.id === hit.id)
      if (!vessel) return ''
      if (held.element === 'fire') return burning(vessel.burn)
      const late = lateness(vessel)
      return `${tidy(vessel.beats)} 拍${late ? `${GAP}頭 ${signed(late, 2)}` : ''}${GAP}${turning(Math.abs(runtime.vessels.get(hit.id)?.rate ?? 0))}`
    }
    case 'link': {
      const link = world.links.find((l) => l.id === hit.id)
      return link ? linkFigures(link, runtime) : ''
    }
    default:
      if (held.element === 'water') return `響 ${world.space.toFixed(2)}`
      if (held.element === 'wind') return `♩ ${tidy(world.bpm)}`
      if (held.element === 'fire') return `暗 ${world.dusk === null ? '火まかせ' : world.dusk.toFixed(2)}`
      if (hit.kind === 'ground') return `x ${signed(hit.x, 2)}${GAP}z ${signed(hit.z, 2)}`
      return `方位 ${signed((frac(lens.camera.yaw + 0.5) - 0.5) * 360, 0)}°${GAP}仰角 ${(lens.camera.pitch * 360).toFixed(0)}°`
  }
}

function wallFigures(hit: Extract<Hit, { kind: 'vessel' }>, held: Held, vessel: Vessel, world: World): string {
  if (hit.zone === 'mouth' || held.element === 'fire') return ''
  if (held.element === 'wind') return `×${tidy(vessel.speed)}`
  if (held.element === 'hand') {
    if (hit.zone === 'rim') return `捻 ${signed(vessel.twist, 2)}${GAP}${octaves(vessel.height).toFixed(1)} oct`
    if (hit.zone === 'foot') return `x ${signed(vessel.x, 2)}${GAP}z ${signed(vessel.z, 2)}`
    if (hit.edge !== 0) return gain(girthGainAt(vessel.profile, hit.v))
  }
  const hz = pitchAt(vessel, world, hit.v)
  return `${noteName(hz)}${GAP}${hertz(hz)} Hz${GAP}${beatAt(hit.u, vessel.beats)}`
}

export function linkFigures(link: Link, runtime: Runtime): string {
  const amount = `${Math.round(link.amount * 100)} %`
  if (link.kind === 'fire') return `${tidy(link.beats)} 拍${GAP}${amount}`
  const flow = runtime.streams.get(link.id) ?? 0
  return link.kind === 'water' && flow > 0 ? `${amount}${GAP}${decibels(flow)} dB` : amount
}
