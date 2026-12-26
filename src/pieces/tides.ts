import type { World } from '../core/contract.ts'
import { Kit } from './kit.ts'

const ROUND = { width: 0.05 }

/**
 * TIDES — a room with the lights off. One chord comes in a little after the second beat and takes the rest of the bar to leave;
 * the hats run around it in threes, the bells in twelves, the low string in eights, so the same bar never comes back.
 */
export function tides(): World {
  const k = Kit.fresh({ title: 'TIDES', bpm: 116, scale: 'dorian', root: 9, space: 0.74, seed: 41 })

  const chord = k.vessel({
    name: 'WAVE', at: [-3.9, 0.5], body: 'jade', beats: 8, height: 2.2, outline: [0.4, 0.7, 0.96, 0.92, 0.72, 0.6], wet: 0.92, heat: 0.22, twist: 0.012, lit: true,
  })
  for (const [i, pitch] of (['A3', 'C4', 'E4', 'G4', 'B4'] as const).entries()) {
    k.stroke(chord, 'jade', 1.5, pitch, 0.42, 0.5 - 0.035 * i, pitch, { height: 0.012 })
    k.stroke(chord, 'copper', 1.5, pitch, 0.2, 0.3 - 0.03 * i)
  }
  for (const [i, pitch] of (['G3', 'C4', 'E4', 'A4'] as const).entries()) {
    k.stroke(chord, 'jade', 5.5, pitch, 0.42, 0.42 - 0.035 * i, pitch, { height: 0.012 })
    k.stroke(chord, 'copper', 5.5, pitch, 0.2, 0.26 - 0.03 * i)
  }
  k.stroke(chord, 'jade', 6.75, 'E4', 0.3, 0.26)
  k.stroke(chord, 'jade', 6.75, 'B4', 0.3, 0.24)

  const drum = k.vessel({
    name: 'DRUM', at: [-0.9, 1.2], body: 'obsidian', beats: 4, height: 1.7, outline: [0.78, 0.82, 0.86, 0.84, 0.8, 0.86], wet: 0.08, heat: 0.24, lean: 0.05, burn: 16,
  })
  k.lines(drum, 'obsidian', { 'A1': '9...|9...|9...|9...' }, ROUND)
  k.lines(drum, 'obsidian', { 'A4': '....|6...|....|6..2', 'E3': '....|...3|....|..3.' }, { width: 0.008 })
  k.lines(drum, 'smoke', { 'E6': '..6.|..5.|..6.|..5.', 'B5': '....|7...|....|7...' }, { height: 0.02 })

  const low = k.vessel({
    name: 'LOW', at: [1.9, 2.9], body: 'copper', beats: 8, height: 1.4, outline: [0.98, 1.2, 1.1, 0.8, 0.6], wet: 0.12, heat: 0.5, burn: 7,
  })
  k.lines(low, 'copper', {
    'A1': '..7-|....|..7-|-...|..7-|....|....|....',
    'A2': '..9-|....|..9-|-...|..8-|....|....|....',
    'G1': '....|....|....|....|....|....|..7-|-...',
    'G2': '....|....|....|....|....|....|..9-|-...',
    'E3': '....|..7.|....|....|....|..7.|....|..8.',
  })

  const dust = k.vessel({
    name: 'DUST', at: [5.2, 0.9], body: 'smoke', beats: 3, height: 1.9, outline: [0.4, 0.5, 0.6, 0.76, 0.84, 0.8], wet: 0.3, heat: 0.1, lean: 0.07, lit: true,
  })
  k.lines(dust, 'smoke', { 'A6': '4.3.|5.2.|4.35', 'E7': '..2.|3...|2.2.' }, { height: 0.014 })
  k.lines(dust, 'glass', { 'E6': '...2|....|..3.' }, { width: 0.006 })
  k.dust(dust, 'smoke', 34, { low: 'A4', high: 'A6' }, [0.06, 0.2])

  const bells = k.vessel({
    name: 'BELL', at: [3.2, -1.9], body: 'glass', beats: 12, height: 2, outline: [0.5, 0.8, 1, 1.04, 0.9, 0.96], wet: 0.8, heat: 0.06, twist: 0.03, burn: 2, lit: true,
  })
  for (const [at, pitch, force] of [[0.75, 'E5', 0.9], [3.5, 'B5', 0.8], [5.25, 'D5', 0.86], [8, 'G5', 0.9], [8.75, 'A5', 0.66], [10.5, 'E6', 0.6]] as const)
    k.stroke(bells, 'glass', at, pitch, 0.5, force)

  const swell = k.vessel({
    name: 'SWELL', at: [-3.6, -3.2], body: 'jade', beats: 32, height: 2.3, outline: [0.6, 0.86, 0.94, 0.82, 0.7, 0.74], wet: 0.9, heat: 0.12, lit: true,
  })
  for (const [at, pitch, beats, peak] of [[0, 'A2', 18, 0.4], [16, 'G2', 16, 0.4], [4, 'E3', 14, 0.3], [18, 'D3', 14, 0.3], [8, 'C4', 12, 0.24], [22, 'B3', 10, 0.24]] as const)
    k.swell(swell, 'jade', at, pitch, beats, (t) => peak * Math.sin(Math.PI * t) ** 1.2)
  k.swell(swell, 'smoke', 6, 'A4', 20, (t) => 0.3 * Math.sin(Math.PI * t) ** 2, { height: 0.06 })

  const pool = k.vessel({
    name: 'POOL', at: [0.2, -3.9], body: 'glass', beats: 16, height: 1.9, outline: [0.6, 1, 1.16, 1.1, 0.96, 0.8], wet: 0.86, heat: 0.05, twist: 0.2,
  })
  for (const [pitch, at, beats] of [['A3', 0, 9], ['E4', 3, 8], ['G4', 9, 6], ['B4', 6, 7], ['D5', 12, 5], ['A5', 1, 6], ['E6', 8, 7]] as const)
    k.swell(pool, 'glass', at, pitch, beats, (t) => 0.8 * Math.sin(Math.PI * t), { height: 0.02 })

  k.wind(drum, low, 'body', 0.6)
  k.wind(drum, swell, 'body', 0.55)
  k.wind(swell, chord, 'mouth', 0.5)
  k.water(bells, pool, 0.5)
  k.water(chord, pool, 0.24)
  k.fire(bells, drum, 8)
  k.fire(bells, low, 16)
  k.fire(drum, bells, 8)
  return k.world
}
