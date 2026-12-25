import { PROFILE_N, type ScaleId, type Vessel, type World } from './contract.ts'
import { clamp } from './math.ts'
import { radiusAt } from './geometry.ts'

/** C1: what the foot of an untransposed vessel sounds. */
export const FOOT_HZ = 32.70319566257483
export const MAX_TEETH = 96
const TOP_HZ = 12000

export interface ScaleSpec {
  readonly id: ScaleId
  readonly name: string
  /** Cents of each degree inside one period. Empty = harmonic series. */
  readonly cents: readonly number[]
  readonly period: number
}

export const SCALES: readonly ScaleSpec[] = [
  { id: 'ritsu', name: '律', cents: [0, 200, 500, 700, 900], period: 1200 },
  { id: 'hirajoshi', name: '平調子', cents: [0, 200, 300, 700, 800], period: 1200 },
  { id: 'miyako', name: '都節', cents: [0, 100, 500, 700, 800], period: 1200 },
  { id: 'ryukyu', name: '琉球', cents: [0, 400, 500, 700, 1100], period: 1200 },
  { id: 'slendro', name: 'スレンドロ', cents: [0, 231, 474, 717, 955], period: 1208 },
  { id: 'dorian', name: 'ドリア', cents: [0, 200, 300, 500, 700, 900, 1000], period: 1200 },
  { id: 'just', name: '純正', cents: [0, 203.91, 386.31, 498.04, 701.96, 884.36, 1088.27], period: 1200 },
  { id: 'harmonic', name: '倍音', cents: [], period: 1200 },
  { id: 'whole', name: '全音', cents: [0, 200, 400, 600, 800, 1000], period: 1200 },
  { id: 'bohlen', name: 'ボーレン', cents: [0, 146.3, 438.9, 585.2, 877.8, 1024.1, 1316.7, 1463, 1755.7], period: 1901.96 },
  { id: 'chromatic', name: '無調', cents: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100], period: 1200 },
]

export const scaleSpec = (id: ScaleId): ScaleSpec => SCALES.find((s) => s.id === id) ?? SCALES[0]!

/** A default vessel (height 2) spans seven octaves; stretching the clay opens the intervals. */
export const octaves = (height: number): number => clamp(3.5 * height, 1.5, 9)
export const hzAt = (v: number, height: number, shift: number): number =>
  FOOT_HZ * 2 ** (octaves(height) * v + shift / 12)

export interface Teeth {
  n: number
  hz: Float32Array
  /** Height of each tooth on the wall. */
  v: Float32Array
}

/**
 * The comb's teeth: every degree of the world's scale that this wall reaches, low to high.
 * Shifting a vessel moves the wall past the teeth, never the teeth themselves: whatever is done to
 * a single vessel, it stays in tune with the others.
 */
export function teethOf(vessel: Pick<Vessel, 'height' | 'shift'>, world: Pick<World, 'scale' | 'root'>): Teeth {
  const spec = scaleSpec(world.scale)
  const foot = vessel.shift * 100
  const span = octaves(vessel.height) * 1200
  const ceiling = 1200 * Math.log2(TOP_HZ / FOOT_HZ)
  const key = world.root * 100
  const cents: number[] = []
  if (spec.cents.length === 0) {
    for (let n = 1; n <= 512; n++) cents.push(key + 1200 * Math.log2(n))
  } else {
    const first = Math.floor((foot - key) / spec.period) - 1
    for (let k = first; key + k * spec.period <= foot + span; k++)
      for (const c of spec.cents) cents.push(key + k * spec.period + c)
  }
  const kept = cents
    .filter((c) => c >= foot - 1e-6 && c <= Math.min(foot + span, ceiling) + 1e-6)
    .sort((a, b) => a - b)
    .slice(0, MAX_TEETH)
  const teeth: Teeth = { n: kept.length, hz: new Float32Array(kept.length), v: new Float32Array(kept.length) }
  kept.forEach((c, i) => {
    teeth.v[i] = clamp((c - foot) / span, 0, 1)
    teeth.hz[i] = FOOT_HZ * 2 ** (c / 1200)
  })
  return teeth
}

export function nearestTooth(teeth: Teeth, v: number): number {
  let best = 0
  for (let i = 1; i < teeth.n; i++) if (Math.abs(teeth.v[i]! - v) < Math.abs(teeth.v[best]! - v)) best = i
  return best
}

/** Radius that neither boosts nor cuts. */
export const NEUTRAL_RADIUS = 0.6
/** The silhouette is the EQ curve: a belly lifts the notes at its height, a neck holds them back. Linear gain. */
export const girthGain = (radius: number): number => clamp((radius / NEUTRAL_RADIUS) ** 2, 0.02, 4)
export const girthGainAt = (profile: Float32Array, v: number): number => girthGain(radiusAt(profile, v))

export const profileIndex = (v: number): number => Math.round(clamp(v, 0, 1) * (PROFILE_N - 1))
