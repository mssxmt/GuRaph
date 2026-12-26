import type { World } from '../core/contract.ts'
import { Kit } from './kit.ts'

/** Up like a breath, down like one. */
const breath = (peak: number, crest = 0.5) => (t: number): number =>
  peak * Math.sin(Math.PI * (t < crest ? t / (2 * crest) : 0.5 + (t - crest) / (2 * (1 - crest)))) ** 1.4

/**
 * 凪 — nothing here has the same length as anything else, so the bells and the breath never meet twice in the same
 * place. Two choirs share one fire: while the first sings of D the second is cold, and the other way round.
 */
export function calm(): World {
  const k = Kit.fresh({ title: 'CALM', bpm: 56, scale: 'just', root: 2, space: 0.88, seed: 20 })

  const ground = k.vessel({
    name: 'HORIZON', at: [0.2, -2.9], body: 'copper', beats: 32, height: 1.7, outline: [0.42, 0.66, 0.8, 0.74, 0.56, 0.5], wet: 0.72, heat: 0.02, lit: true,
  })
  k.swell(ground, 'copper', 0, 'D2', 16, breath(0.27, 0.6))
  k.swell(ground, 'copper', 15, 'A1', 17, breath(0.24, 0.4))
  k.swell(ground, 'copper', 8, 'A2', 15, breath(0.2))
  k.swell(ground, 'jade', 3, 'D3', 26, breath(0.2))

  const day = k.vessel({
    name: 'BREATH', at: [-2.6, 0.1], body: 'jade', beats: 20, height: 2.1, outline: [0.34, 0.66, 0.92, 0.84, 0.66, 0.7], wet: 0.62, heat: 0.02, twist: 0.05, burn: 2, lit: true,
  })
  k.swell(day, 'jade', 0, 'D3', 10, breath(0.42, 0.42))
  k.swell(day, 'jade', 0.6, 'A3', 9.6, breath(0.42, 0.45))
  k.swell(day, 'jade', 1.6, 'F♯4', 9, breath(0.4, 0.5))
  k.swell(day, 'jade', 3.6, 'C♯5', 6.5, breath(0.26, 0.6))
  k.swell(day, 'jade', 10, 'B2', 10, breath(0.4, 0.4))
  k.swell(day, 'jade', 10.8, 'F♯3', 9.2, breath(0.4, 0.45))
  k.swell(day, 'jade', 11.8, 'D4', 8.4, breath(0.4, 0.5))
  k.swell(day, 'jade', 13.4, 'E4', 6.6, breath(0.34, 0.6))
  k.swell(day, 'jade', 14.4, 'A4', 5.4, breath(0.22, 0.6))

  const dusk = k.vessel({
    name: 'FAR BREATH', at: [2.6, 0.3], body: 'jade', beats: 22, height: 2, outline: [0.4, 0.72, 0.84, 0.72, 0.62, 0.72], wet: 0.7, heat: 0.02, twist: -0.05, burn: 2,
  })
  k.swell(dusk, 'jade', 0, 'G2', 11, breath(0.4, 0.42))
  k.swell(dusk, 'jade', 0.8, 'D3', 10.4, breath(0.4, 0.45))
  k.swell(dusk, 'jade', 2, 'B3', 9.6, breath(0.42, 0.5))
  k.swell(dusk, 'jade', 4, 'F♯4', 7.4, breath(0.32, 0.6))
  k.swell(dusk, 'jade', 11, 'E3', 11, breath(0.4, 0.4))
  k.swell(dusk, 'jade', 12, 'B3', 9.6, breath(0.38, 0.45))
  k.swell(dusk, 'jade', 13.2, 'G4', 8.4, breath(0.36, 0.5))
  k.swell(dusk, 'jade', 15.4, 'D5', 6, breath(0.24, 0.6))

  const drops = k.vessel({
    name: 'DRIP', at: [0.1, 2.3], body: 'glass', beats: 13, height: 1.9, outline: [0.4, 0.62, 0.74, 0.72, 0.66, 0.8], wet: 0.6, lit: true,
  })
  for (const [at, pitch, force] of [
    [0, 'A5', 0.92], [2.5, 'F♯5', 0.7], [3, 'E6', 0.42], [5.75, 'D5', 0.9], [8.5, 'B5', 0.62], [9, 'F♯6', 0.34], [10.75, 'E5', 0.8],
  ] as const) k.stroke(drops, 'glass', at, pitch, 1.8, force)
  k.stroke(drops, 'glass', 5.75, 'D4', 2.4, 0.66)

  const far = k.vessel({
    name: 'FAR DRIP', at: [5.1, -2.7], body: 'glass', beats: 17, height: 1.8, outline: [0.5, 0.86, 0.92, 0.78, 0.66, 0.8], wet: 0.9, twist: -0.04, burn: 3,
  })
  for (const [at, pitch, force] of [
    [0, 'D4', 0.95], [0.25, 'A4', 0.6], [5.5, 'E4', 0.86], [5.75, 'B4', 0.52], [9, 'G4', 0.8], [12.5, 'F♯4', 0.76], [12.75, 'C♯5', 0.46], [15.5, 'A3', 0.8],
  ] as const) k.stroke(far, 'glass', at, pitch, 2.8, force)

  const frost = k.vessel({
    name: 'FROST', at: [-5, -2.8], body: 'smoke', beats: 24, height: 2.2, outline: [0.3, 0.4, 0.46, 0.52, 0.6, 0.66], wet: 0.8, lit: true,
  })
  k.dust(frost, 'smoke', 34, { low: 'D6', high: 'A8' }, [0.12, 0.3])
  k.swell(frost, 'smoke', 3, 'A4', 13, breath(0.5, 0.6), { height: 0.03 })

  const tide = k.vessel({
    name: 'TIDE', at: [-2.8, 3], body: 'smoke', beats: 10, height: 1.1, outline: [0.3, 0.36, 0.34, 0.3], wet: 0.7, lit: true,
  })
  k.swell(tide, 'smoke', 0, 'D4', 9, breath(0.5, 0.62), { height: 0.06 })

  k.wind(tide, day, 'body', 0.5)
  k.wind(tide, dusk, 'body', 0.4)
  k.wind(tide, ground, 'rim', 0.4)
  k.fire(day, dusk, 6)
  k.fire(day, far, 14)
  k.fire(dusk, day, 8)
  return k.world
}
