import type { World } from '../core/contract.ts'
import { Kit } from './kit.ts'

/** Slow and lopsided, like something heavy being leaned against. */
const heave = (peak: number, crest: number) => (t: number): number =>
  peak * (t < crest ? (t / crest) ** 1.7 : ((1 - t) / (1 - crest)) ** 1.2)

/**
 * GLOW — a furnace turning so fast that its wall is heard as a wave, a storm poured through a wall of glass, and thunder
 * that presses both of them down whenever it strikes. When the storm has burnt out there is nothing for a while but
 * the glaze cracking, and one quiet chord that was there all along.
 */
export function glow(): World {
  const k = Kit.fresh({ title: 'GLOW', bpm: 66, scale: 'harmonic', root: 0, space: 0.7, seed: 99 })

  const eye = k.vessel({
    name: 'EYE', at: [0.2, -3.4], body: 'jade', beats: 32, height: 1.8, outline: [0.4, 0.62, 0.7, 0.62, 0.5, 0.56], wet: 0.8, heat: 0.05, lit: true,
  })
  k.swell(eye, 'jade', 0, 'C3', 32, () => 0.3)
  k.swell(eye, 'jade', 0, 'G3', 32, (t) => 0.22 + 0.1 * Math.sin(t * 2 * Math.PI))
  k.swell(eye, 'jade', 0, 'E4', 32, (t) => 0.2 + 0.1 * Math.cos(t * 4 * Math.PI))
  k.swell(eye, 'glass', 4, 'D5', 10, heave(0.24, 0.6))
  k.swell(eye, 'glass', 18, 'G5', 11, heave(0.2, 0.6))

  const storm = k.vessel({
    name: 'STORM', at: [-3.1, -0.9], body: 'smoke', beats: 16, height: 2.4, outline: [0.8, 1.06, 1.2, 1.16, 1.1, 1.2], wet: 0.34, heat: 0.7, twist: 0.1, burn: 2, lit: true,
  })
  for (const [at, pitch, beats, peak, crest] of [
    [0, 'C2', 9, 0.9, 0.7], [1, 'G3', 8, 0.96, 0.8], [2, 'E5', 7, 1, 0.86], [3, 'D7', 6, 1, 0.92],
    [9, 'C3', 7, 0.92, 0.3], [9, 'C5', 6, 1, 0.24], [9.5, 'G6', 5, 0.98, 0.2], [12, 'E4', 4, 0.9, 0.7], [13, 'C7', 3, 0.94, 0.9],
  ] as const) k.swell(storm, 'smoke', at, pitch, beats, heave(peak, crest), { height: 0.12 })
  k.dust(storm, 'volt', 30, { at: 8, beats: 8, low: 'C4', high: 'C8' }, [0.3, 0.8], { width: 0.004 })

  const furnace = k.vessel({
    name: 'FURNACE', at: [0.1, 0.4], body: 'copper', beats: 2, height: 1.5, outline: [0.96, 1.2, 1.24, 1.1, 0.96], wet: 0.2, heat: 1, speed: 78, burn: 17, lit: true,
  })
  k.lines(furnace, 'copper', { 'C1': '9--.7-9-', 'G1': '9-8-..8-', 'C2': '..9-7-..', 'G2': '9-.79-8-', 'B♭3': '8.8.8.8.', 'E3': '9-7-9-7-' }, { height: 0.05 })
  k.lines(furnace, 'obsidian', { 'C2': '8.......', 'C4': '..5...7.' })

  const thunder = k.vessel({
    name: 'THUNDER', at: [2.9, 1.5], body: 'obsidian', beats: 7, height: 2.2, outline: [0.74, 0.76, 0.6, 0.52, 0.5, 0.6], wet: 0.5, heat: 0.7, lean: 0.16, burn: 5, lit: true,
  })
  k.lines(thunder, 'obsidian', { 'C1': '9---|....|....|....|....|..8-|....', 'G2': '....|....|....|7-..|....|....|...6', 'E4': '..5.|....|.6..|....|..6.|...7|....' })
  k.burst(thunder, 'obsidian', 1.8, 'C3', 1.4, 15, 0.9, 0.84, -12)
  k.burst(thunder, 'obsidian', 5.4, 'C6', 1.5, 26, 0.8, 0.93, -26)
  k.burst(thunder, 'smoke', 3, 'C7', 0.7, 13, 0.9, 1.1)
  k.shop.shatter(thunder.id, 0.5, { u: 0.3, v: 0.4 }, 5)

  const arc = k.vessel({
    name: 'ARC', at: [-1.6, 2.9], body: 'volt', beats: 5, height: 1.9, outline: [0.5, 0.74, 0.86, 0.8, 0.7, 0.8], wet: 0.16, heat: 0.86, twist: 0.3, burn: 6,
  })
  k.lines(arc, 'volt', { 'C2': '9--.|....|7-..|....|.8-.', 'B♭4': '...8|....|..9.|....|....', 'D6': '....|.7.7|....|7.7.|....' })
  k.burst(arc, 'volt', 1, 'C4', 2, 40, 0.94, 0.95, 38)
  k.burst(arc, 'volt', 3.6, 'G6', 1.2, 30, 0.84, 1.04, -44)
  k.shop.shatter(arc.id, 0.7, { u: 0.6, v: 0.6 }, 3)

  const wall = k.vessel({
    name: 'RESONANCE', at: [3.6, -2.2], body: 'glass', beats: 11, height: 2.1, outline: [0.5, 0.8, 0.98, 0.96, 0.8, 0.86], wet: 0.6, heat: 0.2, twist: -0.2,
  })
  for (const [pitch, at, beats] of [['C3', 0, 7], ['G3', 3, 6], ['C4', 6, 5], ['E4', 0, 4], ['B♭4', 4, 5], ['D5', 8, 3], ['F♯5', 1, 6], ['G6', 6, 5]] as const)
    k.swell(wall, 'smoke', at, pitch, beats, heave(0.9, 0.5), { height: 0.03 })

  k.water(storm, wall, 0.36)
  k.wind(thunder, furnace, 'body', 0.95)
  k.wind(thunder, storm, 'body', 0.45)
  k.wind(storm, furnace, 'foot', 0.4)
  k.wind(storm, arc, 'rim', 0.8)
  k.fire(storm, arc, 6)
  k.fire(arc, storm, 8)
  k.fire(arc, thunder, 8)
  k.fire(arc, furnace, 12)
  return k.world
}
