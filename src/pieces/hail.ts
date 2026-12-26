import type { World } from '../core/contract.ts'
import { Kit } from './kit.ts'

/** Struck and gone. A long mark would let the low skins ring into each other. */
const DRY = { width: 0.012 }

/**
 * HAIL — sixteen beats of glass, thirty-two of whole drums, a bar of nothing or of buzzing, twenty-four of the same drums
 * broken and mended with gold, and around again. Half of the grooves only sometimes carry the fire, so no two rounds
 * are played by the same cast. The pad has no rhythm of its own: it is poured through a wall that has nothing but rhythm.
 */
export function hail(): World {
  const k = Kit.fresh({ title: 'HAIL', bpm: 148, scale: 'dorian', root: 4, space: 0.4, seed: 82 })

  const chime = k.vessel({
    name: 'CHIME', at: [0.3, 3], body: 'glass', beats: 5, height: 1.8, outline: [0.34, 0.5, 0.58, 0.58, 0.54, 0.7], wet: 0.36, heat: 0.05, burn: 3, lit: true,
  })
  k.lines(chime, 'glass', {
    'E5': '9...|....|..7.|....|....', 'B5': '....|..7.|....|...8|....', 'F♯6': '..5.|....|7...|....|.5..', 'G4': '....|8...|....|....|..9.', 'D5': '....|...6|....|.7..|....',
  })
  k.lines(chime, 'volt', { 'E7': '....|....|...3|....|..4.' })

  const core = k.vessel({
    name: 'CORE', at: [0, 0.2], body: 'obsidian', beats: 8, height: 2.1, outline: [0.5, 0.66, 0.86, 1, 0.98, 1.04], wet: 0.05, heat: 0.46, lean: 0.03, burn: 4,
  })
  k.lines(core, 'obsidian', { 'E1': '8...|..6.|....|7.5.|8...|....|..7.|.5..' }, DRY)
  k.lines(core, 'obsidian', { 'G3': '....|9...|....|9...|....|9...|....|9..5' }, { width: 0.02 })
  k.lines(core, 'obsidian', {
    'B3': '..3.|...4|.4..|...3|..4.|..3.|4..3|....', 'E5': '....|..5.|...4|....|.5..|....|...5|..4.',
    'E7': '7.5.|7.57|7.5.|7.5.|7.57|7.5.|7555|7.5.', 'B7': '4.4.|4.4.|4.4.|4.4.|4.4.|4.4.|4.4.|4.4.',
  }, DRY)
  k.lines(core, 'obsidian', { 'D7': '..6-|....|..6-|....|..6-|....|..6-|....' })
  k.burst(core, 'obsidian', 7.02, 'E7', 0.95, 12, 0.72, 0.86, 12)
  k.burst(core, 'obsidian', 3.52, 'D6', 0.46, 6, 0.6, 1.12, -7)
  k.burst(core, 'volt', 5.5, 'E5', 0.5, 9, 0.6, 0.8, 19)

  const floor = k.vessel({
    name: 'FLOOR', at: [2.9, 1.9], body: 'copper', beats: 16, height: 1.5, outline: [0.7, 0.96, 1, 0.84, 0.74], wet: 0.12, heat: 0.42, burn: 2,
  })
  k.lines(floor, 'copper', {
    'E2': '9---|....|..9-|-...|....|8-..|....|....|....|....|....|....|....|....|....|....',
    'G2': '....|....|....|..8-|....|....|..8-|....|....|....|....|....|....|....|....|..7-',
    'C♯2': '....|....|....|....|....|....|....|....|9---|....|..9-|-...|....|....|....|....',
    'D2': '....|....|....|....|....|....|....|....|....|....|....|....|9---|8-..|..9-|....',
  })
  k.stroke(floor, 'copper', 11, 'E3', 0.8, 0.5, 'C♯3')

  const buzz = k.vessel({
    name: 'BUZZ', at: [2.5, -1], body: 'volt', beats: 3, height: 1.7, outline: [0.36, 0.44, 0.4, 0.36], wet: 0.2, heat: 0.5, speed: 66, twist: 0.3, burn: 1,
  })
  k.lines(buzz, 'volt', { 'E4': '5.5.', 'B4': '.4.4', 'G5': '3..3' })

  const crack = k.vessel({
    name: 'CRACK', at: [-3, 1.9], body: 'obsidian', beats: 8, height: 2.1, outline: [0.44, 0.58, 0.72, 0.76, 0.7, 0.84], wet: 0.1, heat: 0.45, burn: 3,
  })
  k.lines(crack, 'obsidian', { 'E1': '9...|..8.|....|8..7|....|9...|..6.|....' }, DRY)
  k.lines(crack, 'obsidian', { 'G3': '....|9...|..5.|9...|.5..|9.4.|....|9.55' }, { width: 0.02 })
  k.lines(crack, 'obsidian', { 'E7': '7777|5.7.|7.77|5777|7.7.|5777|.7.7|5557', 'E5': '...5|....|.6..|....|...5|....|.6..|....' }, DRY)
  k.lines(crack, 'volt', { 'E3': '7...|...6|....|.7..|..6.|....|8...|....', 'D5': '....|.5..|....|...7|....|..6.|....|.5.4' })
  k.burst(crack, 'obsidian', 1.5, 'G4', 1.5, 16, 0.7, 0.9, 12)
  k.burst(crack, 'obsidian', 6, 'G3', 2, 22, 0.75, 0.9, -5)
  k.burst(crack, 'volt', 4, 'E6', 1, 24, 0.66, 0.94, -24)
  k.shop.shatter(crack.id, 0.62, { u: 0.55, v: 0.5 }, 11)

  const bug = k.vessel({
    name: 'BUG', at: [-2.6, -1.3], body: 'volt', beats: 6, height: 1.6, outline: [0.5, 0.74, 0.78, 0.7, 0.76], wet: 0.12, heat: 0.4, burn: 4,
  })
  k.lines(bug, 'volt', { 'E3': '7-..|..6.|....|7-..|....|.6..', 'G3': '....|6...|..7-|....|..6.|....', 'D4': '..5.|....|6...|...7|....|...5', 'B4': '....|...4|....|....|6...|....' })
  k.stroke(bug, 'volt', 3.25, 'E4', 0.7, 0.7, 'B2')

  const veil = k.vessel({
    name: 'VEIL', at: [-3.6, -4.3], body: 'jade', beats: 32, height: 2.2, outline: [0.34, 0.6, 0.86, 0.96, 0.8, 0.7], wet: 0.5, heat: 0.1, twist: 0.02, lit: true,
  })
  for (const [at, chord] of [[0, ['E3', 'B3', 'F♯4', 'G4']], [8, ['C♯3', 'G3', 'E4', 'B4']], [16, ['A2', 'E3', 'C♯4', 'G4']], [24, ['D3', 'A3', 'F♯4', 'C♯5']]] as const)
    chord.forEach((pitch, i) => k.stroke(veil, 'jade', at, pitch, 7.8, 0.44 - 0.04 * i))

  const sieve = k.vessel({
    name: 'SIEVE', at: [0.3, -2.7], body: 'glass', beats: 4, height: 2, outline: [0.36, 0.5, 0.6, 0.66, 0.66, 0.7], wet: 0.16, twist: 0.12,
  })
  k.lines(sieve, 'smoke', {
    'E3': '9..9|..9.|.9..|9.9.', 'B3': '9.9.|.9..|9..9|..9.', 'F♯4': '..9.|9..9|..9.|9.9.', 'G4': '.9..|9.9.|.9.9|...9', 'C♯5': '9..9|....|9.9.|.9..', 'E5': '9...|.9..|9...|9..9', 'B5': '..9.|..9.|..9.|..99',
  }, { height: 0.05 })

  k.water(veil, sieve, 0.8)
  k.wind(core, floor, 'body', 0.7)
  k.wind(core, sieve, 'body', 0.7)
  k.wind(crack, bug, 'mouth', 0.6)
  k.fire(chime, core, 1)
  k.fire(chime, floor, 1)
  k.fire(core, buzz, 1, 0.7)
  k.fire(core, crack, 4)
  k.fire(core, bug, 4, 0.7)
  k.fire(crack, chime, 4)
  k.fire(crack, floor, 8, 0.5)
  k.fire(bug, buzz, 8, 0.6)
  k.fire(bug, crack, 4, 0.4)
  return k.world
}
