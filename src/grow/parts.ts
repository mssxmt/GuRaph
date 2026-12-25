import type { Vessel } from '../core/contract.ts'
import type { Kit, Shape } from '../pieces/kit.ts'
import type { Dice } from './dice.ts'
import type { Chord, Harmony } from './harmony.ts'

export interface Air {
  dice: Dice
  /** 0 smooth … 1 rough. */
  mood: number
  bpm: number
  harmony: Harmony
  /** Given when a wall that is already turning is written anew: its count stays what it was. */
  beats?: number
}

/** One voice of a piece: what it is made of, where it likes to stand, and what is laid on its wall. */
export interface Part {
  shape: Omit<Shape, 'at'>
  /** -1 at the back of the room … 1 right in front. */
  depth: number
  fill(k: Kit, v: Vessel): void
}

const DRY = { width: 0.012 }

/** Up like a breath, down like one. */
const breath = (peak: number, crest = 0.5) => (t: number): number =>
  peak * Math.sin(Math.PI * (t < crest ? t / (2 * crest) : 0.5 + (t - crest) / (2 * (1 - crest)))) ** 1.4
/** Slow and lopsided, like something heavy being leaned against. */
const heave = (peak: number, crest: number) => (t: number): number =>
  peak * (t < crest ? (t / crest) ** 1.7 : ((1 - t) / (1 - crest)) ** 1.2)

/** Moments on the grid of quarter beats, at least half a beat apart, the first on the one. */
function moments(dice: Dice, beats: number, count: number): number[] {
  const free = Array.from({ length: Math.floor(beats * 4) - 2 }, (_, i) => (i + 2) / 4)
  const taken = [0]
  while (taken.length < count && free.length > 0) {
    const [t] = [dice.take(free, (at) => (at % 1 === 0 ? 1.4 : at % 0.5 === 0 ? 1 : 0.7))]
    if (taken.every((x) => Math.abs(x - t) >= 0.5)) taken.push(t)
  }
  return taken.sort((a, b) => a - b)
}

/** A line that mostly steps, sometimes leaps, answers a leap by turning back, and comes to rest on the chord. */
function melody({ dice, harmony: h }: Air, count: number, floor: number, chord: Chord): number[] {
  const home = h.fold(dice.pick(chord), floor)
  const line = [home]
  let leap = 0
  while (line.length < count - 1) {
    const here = line[line.length - 1]!
    const pull = here > floor + 1300 ? -1 : here < floor ? 1 : dice.chance(0.5) ? 1 : -1
    const steps = leap !== 0 ? -Math.sign(leap) : dice.chance(0.3) ? pull * dice.whole(2, 4) : pull
    leap = Math.abs(steps) > 1 ? steps : 0
    line.push(h.climb(here, steps))
  }
  return [...line, h.fold(dice.pick(chord), floor)].slice(0, count)
}

const tilted = (dice: Dice, outline: readonly number[], by = 0.12): number[] =>
  outline.map((r) => r * (1 + dice.between(-by, by)))

// ---------------------------------------------------------------------------------------------------------------------
// What stays

export const drone = ({ dice, mood, harmony: h, beats: given }: Air): Part => {
  const beats = given ?? dice.pick([24, 28, 32])
  const root = h.fold(h.tonic, 1050)
  const fifth = h.near(root + 702)
  return {
    shape: { body: 'copper', beats, height: 1.7, outline: tilted(dice, [0.42, 0.66, 0.8, 0.74, 0.56, 0.5]), wet: 0.72, heat: 0.02 + 0.3 * mood * mood, lit: true },
    depth: -1,
    fill(k, v) {
      k.swell(v, 'copper', 0, k.tooth(v, root), beats * 0.55, breath(0.28, 0.6))
      k.swell(v, 'copper', beats * 0.48, k.tooth(v, dice.chance(0.5) ? fifth - 1200 : root), beats * 0.52, breath(0.25, 0.4))
      k.swell(v, 'copper', beats * 0.25, k.tooth(v, fifth), beats * 0.5, breath(0.2))
      k.swell(v, 'jade', beats * 0.1, k.tooth(v, root + 1200), beats * 0.8, breath(0.22))
      if (dice.chance(0.5)) k.swell(v, 'jade', beats * 0.55, k.tooth(v, fifth + 1200), beats * 0.4, breath(0.16))
    },
  }
}

/** Chords one after the other, no voice entering together with another. */
export const choir = ({ dice, mood, harmony: h, beats: given }: Air, chords: readonly Chord[], floor = 1900): Part => {
  const beats = given ?? (mood < 0.35 ? dice.pick([18, 20, 22, 24]) : 32)
  return {
    shape: {
      body: 'jade', beats, height: 2.1, outline: tilted(dice, [0.36, 0.68, 0.92, 0.84, 0.66, 0.7]), wet: 0.6 + 0.2 * dice.between(0, 1),
      heat: 0.02 + 0.2 * mood, twist: dice.between(-0.06, 0.06),
    },
    depth: -0.2,
    fill(k, v) {
      const each = beats / chords.length
      chords.forEach((chord, i) => {
        h.voiced(chord, floor).forEach((tone, n) => {
          const late = Math.min(each * 0.45, n * each * dice.between(0.05, 0.13))
          k.swell(v, 'jade', i * each + late, k.tooth(v, tone), each - late * 0.8, breath(0.44 - 0.05 * n, dice.between(0.4, 0.6)))
        })
        if (dice.chance(0.4)) k.swell(v, 'glass', i * each + each * 0.3, k.tooth(v, h.fold(chord[chord.length - 1]!, 4900)), each * 0.5, breath(0.18))
      })
    },
  }
}

/** One chord held for good, breathing against itself: what is left when everything else has burnt out. */
export const eye = ({ dice, harmony: h }: Air): Part => ({
  shape: { body: 'jade', beats: 32, height: 1.8, outline: [0.4, 0.62, 0.7, 0.62, 0.5, 0.56], wet: 0.8, heat: 0.05, lit: true },
  depth: -1,
  fill(k, v) {
    h.voiced(h.chords[0]!, 2300).slice(0, 3).forEach((tone, i) => {
      const slow = dice.whole(1, 3)
      const at = dice.between(0, 1)
      k.swell(v, 'jade', 0, k.tooth(v, tone), 32, (t) => 0.24 - 0.02 * i + 0.09 * Math.sin((t * slow + at) * 2 * Math.PI))
    })
    for (const at of [4, 18]) k.swell(v, 'glass', at, k.tooth(v, h.fold(dice.pick(h.chords[0]!), 4900)), 10, heave(0.24, 0.6))
  },
})

// ---------------------------------------------------------------------------------------------------------------------
// What falls

export const drops = (air: Air, chord: Chord, floor = 4900): Part => {
  const { dice, mood } = air
  const beats = air.beats ?? (mood < 0.4 ? dice.pick([9, 11, 13, 15, 17]) : dice.pick([5, 7, 12]))
  const count = Math.max(2, Math.round(beats * dice.between(0.42, 0.6)))
  return {
    shape: { body: 'glass', beats, height: 1.9, outline: tilted(dice, [0.4, 0.62, 0.76, 0.74, 0.68, 0.8]), wet: 0.6 + 0.2 * (1 - mood), heat: 0.05 * mood, twist: dice.between(-0.05, 0.05) },
    depth: 0.7,
    fill(k, v) {
      const line = melody(air, count, floor, chord)
      moments(dice, beats, count).forEach((at, i) => {
        const force = 0.9 - 0.4 * dice.between(0, 1) * (i % 3 === 0 ? 0.3 : 1)
        k.stroke(v, 'glass', at, k.tooth(v, line[i]!), 1.8, force)
        // A second drop close behind the first, higher and hardly there.
        if (dice.chance(0.3)) k.stroke(v, 'glass', at + dice.pick([0.25, 0.5]), k.tooth(v, air.harmony.climb(line[i]!, dice.pick([2, 3, 4]))), 1.5, force * 0.5)
      })
      k.stroke(v, 'glass', dice.pick([0, Math.floor(beats / 2)]), k.tooth(v, air.harmony.fold(chord[0]!, 3300)), 2.4, 0.66)
    },
  }
}

/** A chord drawn as a slope: the comb reads it from one end to the other. */
export const harp = ({ dice, mood, harmony: h }: Air): Part => {
  const beats = 8
  const clay = mood > 0.5 && dice.chance(0.6) ? 'volt' : 'glass'
  const pace = dice.pick([0.25, 0.25, 0.5])
  const way = dice.pick([1, 1, -1])
  return {
    shape: { body: clay, beats, height: 2, outline: tilted(dice, [0.44, 0.64, 0.8, 0.78, 0.66, 0.72]), wet: clay === 'glass' ? 0.6 : 0.34, heat: 0.24 * mood, twist: dice.between(-0.1, 0.1) },
    depth: 0.2,
    fill(k, v) {
      for (const [i, chord] of [h.chords[0]!, h.chords[1 % h.chords.length]!].entries()) {
        const low = h.voiced(chord, clay === 'glass' ? 3700 : 3100)
        const tones = [...low, ...low.map((c) => h.near(c + 1200))]
        if (way < 0) tones.reverse()
        const count = Math.min(tones.length, Math.floor(3.4 / pace))
        for (let n = 0; n < count; n++) k.stroke(v, clay, i * 4 + n * pace, k.tooth(v, tones[n]!), clay === 'glass' ? 1.1 : pace * 0.8, (clay === 'glass' ? 0.76 : 0.5) * (1 - 0.06 * n))
      }
    },
  }
}

/** Grains that never fall on the same place twice, and a breath behind them. */
export const frost = ({ dice, mood, harmony: h, beats: given }: Air): Part => {
  const beats = given ?? (mood < 0.35 ? dice.pick([20, 24, 28]) : dice.pick([3, 5, 7]))
  return {
    shape: { body: 'smoke', beats, height: 2.2, outline: [0.3, 0.4, 0.46, 0.52, 0.6, 0.66], wet: 0.8 - 0.5 * mood, heat: 0.1 * mood, lit: true },
    depth: -0.6,
    fill(k, v) {
      k.dust(v, 'smoke', beats > 8 ? 34 : 24, { low: k.tooth(v, 6200), high: k.tooth(v, 9000) }, [0.1, 0.3])
      if (beats > 8) k.swell(v, 'smoke', 3, k.tooth(v, h.fold(h.tonic, 4400)), beats * 0.55, breath(0.5, 0.6), { height: 0.03 })
    },
  }
}

/** Hardly heard. It is there to move the others. */
export const tide = ({ dice, harmony: h }: Air): Part => ({
  shape: { body: 'smoke', beats: dice.pick([10, 12, 14]), height: 1.1, outline: [0.3, 0.36, 0.34, 0.3], wet: 0.7, lit: true },
  depth: 1,
  fill: (k, v) => k.swell(v, 'smoke', 0, k.tooth(v, h.fold(h.tonic, 3400)), v.beats * 0.9, breath(0.5, 0.62), { height: 0.06 }),
})

// ---------------------------------------------------------------------------------------------------------------------
// What strikes

const KICKS = ['9...|9...|9...|9...', '9...|....|..8.|....', '9...|..7.|....|8...', '9..7|....|..8.|.6..', '9...|...6|..8.|..5.', '9...|....|8..7|....']
const SKINS = ['....|9...|....|9...', '....|....|9...|....', '....|8..3|..4.|8...', '....|9...|...4|9..5', '....|...5|9...|..4.']
const METAL = ['..6.|..5.|..6.|..5.', '5.4.|5.4.|5.4.|5.45', '5355|5.53|5355|5.55', '6..5|..5.|6..4|..5.', '...5|....|...6|..4.']

/** The same bar again, except that somebody was not quite paying attention. */
function varied(dice: Dice, bar: string, slips: number): string {
  const steps = [...bar.replaceAll('|', '')]
  for (let n = 0; n < slips; n++) {
    const at = dice.whole(1, 15)
    const to = Math.max(1, Math.min(15, at + dice.pick([-2, -1, 1, 2])))
    if (steps[at] !== '.' && dice.chance(0.6)) [steps[at], steps[to]] = [steps[to]!, steps[at]!]
    else if (dice.chance(0.5)) steps[at] = steps[at] === '.' ? String(dice.whole(3, 6)) : '.'
  }
  return steps.join('')
}
const bars = (dice: Dice, bar: string, beats: number, slips: number): string =>
  Array.from({ length: Math.ceil(beats / 4) }, (_, i) => varied(dice, bar, i === 0 ? 0 : slips)).join('').slice(0, Math.max(1, beats * 4))

export const drums = ({ dice, mood, harmony: h, beats: given }: Air, broken = false): Part => {
  const steady = mood < 0.5
  const beats = given ?? (steady ? 4 * dice.pick([1, 2]) : dice.weighed([[8, 6], [7, 1], [6, 1], [16, 1]]))
  const slips = broken ? 4 : steady ? 1 : 3
  const [kick, skin] = steady ? [dice.pick(KICKS.slice(0, 3)), dice.pick(SKINS.slice(0, 3))] : [dice.pick(KICKS.slice(1)), dice.pick(SKINS)]
  const loud = 0.62 + 0.3 * mood
  return {
    shape: {
      body: 'obsidian', beats, height: 2.1, outline: tilted(dice, [0.76, 0.82, 1.02, 1.06, 1, 1.04].map((r) => r * loud), 0.06), wet: steady ? 0.12 : 0.06,
      heat: 0.16 + 0.36 * mood, lean: dice.between(0, 0.05),
    },
    depth: 0.4,
    fill(k, v) {
      const at = (cents: number): string => String(k.tooth(v, cents))
      const deep = steady ? { width: 0.05 * (4 / beats) * 2 } : DRY
      k.lines(v, 'obsidian', { [at(h.fold(h.tonic, 350))]: bars(dice, kick, beats, slips) }, deep)
      k.lines(v, 'obsidian', { [at(3000 + dice.between(0, 400))]: bars(dice, skin, beats, slips) }, { width: 0.02 })
      k.lines(v, 'obsidian', { [at(7500 + dice.between(0, 300))]: bars(dice, dice.pick(METAL), beats, slips) }, DRY)
      if (steady) k.lines(v, 'smoke', { [at(6000)]: bars(dice, '....|6...|....|6...', beats, 0) }, { height: 0.02 })
      // Wood runs in its own count against the bar.
      const steps = beats * 4
      k.cord(v, 'obsidian', k.tooth(v, 3700 + dice.between(0, 900)), Math.round(steps * dice.pick([3 / 16, 5 / 16, 7 / 16])), steps, 0.42, dice.whole(0, 5), 0.6, DRY)
      if (!steady) {
        const bursts = broken ? 4 : 2
        for (let n = 0; n < bursts; n++) {
          const long = dice.pick([0.5, 1, 1.5, 2])
          k.burst(v, dice.chance(0.7) ? 'obsidian' : 'volt', dice.whole(1, beats * 2 - 1) / 2, k.tooth(v, dice.between(3000, 7600)), long, Math.round(long * dice.between(9, 22)), 0.66, dice.between(0.82, 1.1), dice.between(-26, 20))
        }
      }
      if (broken) k.shop.shatter(v.id, dice.between(0.42, 0.72), { u: dice.between(0, 1), v: dice.between(0.35, 0.65) }, dice.whole(1, 1e6))
    },
  }
}

const WALKS = ['..9-|....|..9-|-...', '9---|....|..9-|....', '9---|---.|....|..8-', '..9-|..7.|..9-|....', '9-..|..8-|-...|8-..', '9---|----|----|--..']

export const bass = ({ dice, mood, harmony: h, beats: given }: Air): Part => {
  const beats = given ?? 16
  const walk = dice.pick(mood < 0.55 ? WALKS : WALKS.slice(1))
  const loud = 0.8 + 0.2 * mood
  return {
    shape: { body: 'copper', beats, height: 1.5, outline: tilted(dice, [0.96, 1.2, 1.1, 0.84, 0.66].map((r) => r * loud), 0.06), wet: 0.12, heat: 0.3 + 0.24 * mood },
    depth: 0.9,
    fill(k, v) {
      const count = Math.ceil(beats / 4)
      const hold = h.roots.length >= 4 ? 1 : 2
      for (let bar = 0; bar < count; bar++) {
        const root = h.fold(h.roots[Math.floor(bar / hold) % h.roots.length]!, 1050)
        const rest = '.'.repeat(16)
        const place = (text: string): string => (rest.repeat(bar) + text.replaceAll('|', '') + rest.repeat(count - 1 - bar)).slice(0, Math.max(1, beats * 4))
        const own = varied(dice, walk, bar % 2)
        k.lines(v, 'copper', { [String(k.tooth(v, root))]: place(own), [String(k.tooth(v, root + 1200))]: place(own.replaceAll('9', '6').replaceAll('8', '5')) })
        if (dice.chance(0.4)) k.stroke(v, 'copper', bar * 4 + 3, k.tooth(v, root + 1200), 0.8, 0.6, k.tooth(v, h.climb(root + 1200, dice.pick([-2, -1, 1, 2]))))
      }
    },
  }
}

/** One chord a little too late, and the rest of the bar to leave. */
export const stab = ({ dice, mood, harmony: h }: Air): Part => ({
  shape: { body: 'jade', beats: 8, height: 2.2, outline: tilted(dice, [0.4, 0.7, 0.94, 0.9, 0.72, 0.6]), wet: 0.92, heat: 0.18 + 0.2 * mood, twist: 0.012, lit: true },
  depth: -0.1,
  fill(k, v) {
    const late = dice.pick([1.5, 1.5, 0.75, 2.5])
    for (const [i, chord] of [h.chords[0]!, h.chords[1 % h.chords.length]!].entries()) {
      h.voiced(chord, 3000).forEach((tone, n) => {
        k.stroke(v, 'jade', i * 4 + late, k.tooth(v, tone), 0.42, 0.5 - 0.04 * n - 0.06 * i, k.tooth(v, tone), { height: 0.012 })
        k.stroke(v, 'copper', i * 4 + late, k.tooth(v, tone), 0.2, 0.3 - 0.03 * n)
      })
    }
  },
})

/** Small and electric, in a count of its own. */
export const bug = ({ dice, mood, harmony: h, beats: given }: Air): Part => {
  const beats = given ?? dice.pick([3, 5, 6, 7])
  return {
    shape: { body: 'volt', beats, height: 1.7, outline: tilted(dice, [0.5, 0.72, 0.78, 0.7, 0.74]), wet: 0.12 + 0.2 * (1 - mood), heat: 0.2 + 0.36 * mood, twist: dice.chance(0.3) ? dice.between(-0.3, 0.3) : 0 },
    depth: 0.1,
    fill(k, v) {
      const steps = beats * 4
      const tones = h.voiced(dice.pick(h.chords), 2700)
      tones.forEach((tone, i) => {
        k.cord(v, 'volt', k.tooth(v, tone + (i > 2 ? 1200 : 0)), dice.whole(2, Math.max(3, Math.round(beats * 0.8))), steps, (0.4 + 0.24 * mood) * (1 - 0.08 * i), dice.whole(0, steps - 1), 0.5, { width: 0.5 / steps })
      })
      k.stroke(v, 'volt', dice.whole(1, beats * 2 - 2) / 2, k.tooth(v, dice.pick(tones) + 1200), 0.7, 0.4 + 0.26 * mood, k.tooth(v, dice.pick(tones)))
      if (mood > 0.6) k.burst(v, 'volt', dice.whole(0, beats - 1), k.tooth(v, 5200), 1, dice.whole(12, 26), 0.6, dice.between(0.84, 1), dice.between(-26, 26))
    },
  }
}

/** Turning so fast that its wall is a waveform. The speed is a pitch, and it is in tune. */
export const furnace = ({ dice, bpm, harmony: h }: Air): Part => {
  const beats = 2
  const hz = 32.7 * 2 ** (h.fold(h.tonic, dice.pick([200, 700])) / 1200)
  return {
    shape: { body: 'copper', beats, height: 1.5, outline: [0.96, 1.2, 1.24, 1.1, 0.96], wet: 0.2, heat: 0.95, speed: (hz * 60 * beats) / bpm },
    depth: 0.1,
    fill(k, v) {
      const pattern = (): string => Array.from({ length: 8 }, () => dice.pick(['9', '7', '-', '.', '8', '.'])).join('')
      for (const cents of [0, 1200, 2400, 3100, 4300]) k.lines(v, 'copper', { [String(k.tooth(v, h.tonic + cents))]: `9${pattern().slice(1)}` }, { height: 0.05 })
      k.lines(v, 'obsidian', { [String(k.tooth(v, h.tonic + 1200))]: '8.......', [String(k.tooth(v, h.tonic + 3600))]: '..5...7.' })
    },
  }
}

/** The same trick, but gone again after a bar. */
export const buzz = ({ dice, bpm, harmony: h }: Air): Part => ({
  shape: { body: 'volt', beats: 3, height: 1.7, outline: [0.36, 0.44, 0.4, 0.36], wet: 0.2, heat: 0.5, speed: (32.7 * 2 ** (h.fold(h.tonic, 300) / 1200) * 180) / bpm, twist: 0.3, burn: 1 },
  depth: -0.3,
  fill(k, v) {
    h.voiced(dice.pick(h.chords), 3900).slice(0, 3).forEach((tone, i) => k.lines(v, 'volt', { [String(k.tooth(v, tone))]: ['5.5.', '.4.4', '3..3'][i]! }))
  },
})

// ---------------------------------------------------------------------------------------------------------------------
// What burns

export const storm = ({ dice, harmony: h, beats: given }: Air): Part => {
  const beats = given ?? 16
  return {
    shape: { body: 'smoke', beats, height: 2.4, outline: tilted(dice, [0.8, 1.06, 1.2, 1.16, 1.1, 1.2]), wet: 0.34, heat: 0.7, twist: dice.between(-0.2, 0.2) },
    depth: -0.2,
    fill(k, v) {
      // Two gusts a turn: each begins in the depth and tears open upwards.
      for (const from of [0, (beats * dice.pick([7, 8, 9])) / 16]) {
        const crest = dice.between(0.3, 0.86)
        for (let n = 0; n < 5; n++) {
          const at = from + n * dice.between(0.3, 1)
          k.swell(v, 'smoke', at, k.tooth(v, h.near(1000 + n * 1450 + dice.between(-300, 300))), (beats * (dice.between(5, 9) - n * 0.5)) / 16, heave(0.94, Math.min(0.94, crest + 0.03 * n)), { height: 0.12 })
        }
      }
      k.dust(v, 'volt', 30, { at: beats / 2, beats: beats / 2, low: k.tooth(v, 3600), high: k.tooth(v, 8200) }, [0.3, 0.8], { width: 0.004 })
    },
  }
}

export const thunder = ({ dice, harmony: h }: Air): Part => {
  const beats = dice.pick([5, 7, 7, 9])
  return {
    shape: { body: 'obsidian', beats, height: 2.2, outline: tilted(dice, [0.74, 0.76, 0.6, 0.52, 0.5, 0.6]), wet: 0.5, heat: 0.7, lean: 0.16 },
    depth: 0.6,
    fill(k, v) {
      for (const [i, at] of moments(dice, beats, dice.whole(3, 5)).entries()) k.stroke(v, 'obsidian', at, k.tooth(v, h.fold(h.tonic, i % 2 ? 1500 : 0)), 0.8, 0.95 - 0.08 * i)
      k.burst(v, 'obsidian', dice.between(1, 2.5), k.tooth(v, 2400), 1.4, dice.whole(12, 18), 0.9, 0.84, -12)
      k.burst(v, 'obsidian', dice.between(3, beats - 1.5), k.tooth(v, 6000), 1.5, dice.whole(20, 34), 0.8, 0.93, dice.between(-30, 10))
      k.burst(v, 'smoke', dice.between(2, 4), k.tooth(v, 7200), 0.7, 13, 0.9, 1.1)
      k.shop.shatter(v.id, dice.between(0.35, 0.6), { u: dice.between(0, 1), v: 0.4 }, dice.whole(1, 1e6))
    },
  }
}

export const arc = ({ dice, harmony: h, beats: given }: Air): Part => {
  const beats = given ?? dice.pick([5, 6, 7])
  return {
    shape: { body: 'volt', beats, height: 1.9, outline: tilted(dice, [0.5, 0.74, 0.86, 0.8, 0.7, 0.8]), wet: 0.16, heat: 0.86, twist: dice.between(-0.4, 0.4) },
    depth: 0.8,
    fill(k, v) {
      const steps = beats * 4
      for (const [cents, pulses] of [[1200, 3], [3400, 3], [5000, 5]] as const)
        k.cord(v, 'volt', k.tooth(v, h.tonic + cents), pulses, steps, 0.8, dice.whole(0, steps - 1), 0.5, { width: 0.6 / steps })
      for (let n = 0; n < 3; n++)
        k.burst(v, 'volt', dice.between(0, Math.max(0, beats - 1)), k.tooth(v, dice.between(3000, 7000)), dice.between(1, 2.4), dice.whole(24, 48), 0.9, dice.between(0.92, 1.06), dice.between(-46, 40))
      k.shop.shatter(v.id, dice.between(0.5, 0.75), { u: dice.between(0, 1), v: 0.6 }, dice.whole(1, 1e6))
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// What is heard through

/** Never lit. Its wall holds the chord as a row of openings, wide and slow, or chopped into steps. */
export const sieve = ({ dice, mood, harmony: h }: Air, chopped: boolean): Part => {
  const beats = chopped ? 4 : dice.pick([11, 13, 16])
  return {
    shape: {
      body: 'glass', beats, height: 2, outline: chopped ? [0.36, 0.5, 0.6, 0.66, 0.66, 0.7] : [0.54, 0.84, 0.96, 0.92, 0.8, 0.7],
      wet: chopped ? 0.16 : 0.8, heat: 0.2 * mood, twist: dice.between(-0.2, 0.2),
    },
    depth: -0.8,
    fill(k, v) {
      const tones = h.voiced(h.chords[0]!, 2700)
      const wide = [...tones, ...tones.map((c) => h.near(c + 1200)), ...tones.slice(0, 2).map((c) => h.near(c + 2400))]
      wide.forEach((tone) => {
        if (chopped) k.cord(v, 'smoke', k.tooth(v, tone), dice.whole(5, 9), 16, 0.95, dice.whole(0, 15), 0.2, { width: 0.05, height: 0.05 })
        else k.swell(v, 'smoke', dice.between(0, beats), k.tooth(v, tone), dice.between(0.35, 0.65) * beats, breath(0.86), { height: 0.026 })
      })
    },
  }
}
