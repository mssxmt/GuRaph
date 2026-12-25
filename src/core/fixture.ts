import {
  type ClayId, COLS, FIELD_SIZE, GOLD, type Link, ROWS, type Vessel, type World,
} from './contract.ts'
import { defaultProfile } from './geometry.ts'
import { teethOf } from './pitch.ts'

/**
 * A small piece with every feature in it, built without the Workshop so that sound and picture
 * can be developed and tested before (and independently of) the tools that normally make one.
 */
export function bareVessel(id: number, name: string, x: number, z: number, body: ClayId): Vessel {
  return {
    id, name, body, x, z,
    height: 2, profile: defaultProfile(), twist: 0, lean: 0, beats: 4, speed: 1, offset: 0, shift: 0,
    wet: 0.3, heat: 0.15, burn: 0, kindled: true, field: new Float32Array(FIELD_SIZE),
  }
}

/** One mark: sharp front at u, tail stretched in reading order. */
export function dab(field: Float32Array, layer: number, u: number, v: number, amount: number, width: number, sigmaRows = 1.1): void {
  const c0 = Math.round(u * COLS)
  const n = Math.max(3, Math.round(width * COLS))
  const r0 = v * ROWS - 0.5
  for (let r = Math.max(0, Math.floor(r0 - 4 * sigmaRows)); r <= Math.min(ROWS - 1, Math.ceil(r0 + 4 * sigmaRows)); r++) {
    const across = Math.exp(-0.5 * ((r - r0) / sigmaRows) ** 2)
    for (let i = -2; i < n; i++) {
      const along = i < 0 ? 1 + i / 3 : Math.exp((-3 * i) / n)
      const at = (layer * ROWS + r) * COLS + ((((c0 + i) % COLS) + COLS) % COLS)
      field[at] = Math.max(field[at]!, amount * across * along)
    }
  }
}

/** A mark of even thickness all the way around: a drone. */
export function ring(field: Float32Array, layer: number, v: number, amount: number, sigmaRows = 1.1): void {
  const r0 = v * ROWS - 0.5
  for (let r = Math.max(0, Math.floor(r0 - 4 * sigmaRows)); r <= Math.min(ROWS - 1, Math.ceil(r0 + 4 * sigmaRows)); r++) {
    const across = amount * Math.exp(-0.5 * ((r - r0) / sigmaRows) ** 2)
    for (let c = 0; c < COLS; c++) {
      const at = (layer * ROWS + r) * COLS + c
      field[at] = Math.max(field[at]!, across * (0.8 + 0.2 * Math.sin((c / COLS) * Math.PI * 4 + r0)))
    }
  }
}

export function fixtureWorld(): World {
  const tuning = { scale: 'ritsu', root: 2 } as const

  const jar = bareVessel(1, '薄氷', 0, 0, 1)
  jar.beats = 8
  jar.wet = 0.6
  const jt = teethOf(jar, tuning)
  for (const k of [6, 10, 13]) ring(jar.field, 1, jt.v[k]!, 0.7)
  const tune = [20, 22, 19, 24, 21, 17, 22, 26, 20, 18]
  tune.forEach((k, i) => dab(jar.field, 0, (i * 3 % 16) / 16 + (i > 5 ? 1 / 32 : 0), jt.v[k]!, 0.9 - (i % 3) * 0.15, 0.03))
  for (let i = 0; i < 40; i++) dab(jar.field, 4, frac(i * 0.381966), 0.86 + 0.1 * frac(i * 0.7548), 0.5, 0.006, 0.8)

  const drum = bareVessel(2, '遠雷', -2.9, -1.6, 3)
  drum.height = 1.5
  drum.heat = 0.45
  drum.wet = 0.08
  drum.profile = defaultProfile(1.12)
  for (const s of [0, 3, 6, 8, 11]) dab(drum.field, 3, s / 16, 0.07, 0.95, 0.05, 2)
  for (const s of [4, 12]) dab(drum.field, 3, s / 16, 0.47, 0.9, 0.04, 2)
  for (let s = 0; s < 32; s++) if (s % 8 !== 0) dab(drum.field, 3, s / 32, 0.9, s % 4 === 2 ? 0.75 : 0.4, 0.008, 1.4)
  for (let i = 0; i < 260; i++) {
    const t = i / 260
    dab(drum.field, GOLD, frac(0.55 + 0.22 * t + 0.02 * Math.sin(t * 19)), 0.05 + 0.9 * t, 0.9, 0.003, 0.7)
  }

  const bowl = bareVessel(3, '時雨', 2.5, 1.1, 5)
  bowl.height = 1.05
  bowl.beats = 3
  bowl.shift = 12
  bowl.twist = 0.18
  bowl.lean = 0.35
  bowl.profile = defaultProfile(0.95).map((r, i, p) => r * (0.7 + 0.65 * (i / (p.length - 1))))
  const bt = teethOf(bowl, tuning)
  for (const k of [2, 5]) for (const s of [0, 0.34, 0.67]) dab(bowl.field, 2, s, bt.v[k]!, 0.8, 0.12)
  for (let i = 0, u = 0.4, gap = 0.03; i < 14; i++, u += gap, gap *= 0.86) dab(bowl.field, 5, u, bt.v[8 + (i % 5)]!, 0.85, 0.008)

  const links: Link[] = [
    { id: 1, kind: 'fire', from: 1, to: 2, amount: 1, beats: 8, path: [0, 0, -0.6, 1.3, -2.1, 0.9, -2.9, -1.6], zone: 'foot' },
    { id: 2, kind: 'water', from: 3, to: 1, amount: 0.6, beats: 0, path: [], zone: 'mouth' },
    { id: 3, kind: 'wind', from: 2, to: 1, amount: 0.4, beats: 0, path: [], zone: 'rim' },
  ]
  return {
    version: 1, seed: 7, title: '習作', bpm: 96, ...tuning, space: 0.55, dusk: null,
    vessels: [jar, drum, bowl], links,
  }
}

const frac = (x: number): number => x - Math.floor(x)
