import { CLAYS, CLAY_SPECS, type ClayId, type ScaleId, type Vessel, type Workshop, type World, type Zone } from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'
import { Kit } from '../pieces/kit.ts'
import { Dice } from './dice.ts'
import { type ChordShape, Harmony } from './harmony.ts'
import { type Air, type Part, arc, bass, bug, buzz, choir, drone, drops, drums, eye, frost, furnace, harp, sieve, stab, storm, thunder, tide } from './parts.ts'
import { settle } from './place.ts'

/** Which voices there are and how they are tied together, before anybody has decided where they stand. */
class Plan {
  readonly parts: Part[] = []
  readonly fires: { from: number; to: number; beats: number }[] = []
  readonly waters: [from: number, to: number, amount: number][] = []
  readonly winds: [from: number, to: number, zone: Zone, amount: number][] = []

  add(part: Part, fire: { lit?: boolean; burn?: number } = {}): number {
    this.parts.push({ ...part, shape: { ...part.shape, ...fire } })
    return this.parts.length - 1
  }
  beats(i: number): number {
    return this.parts[i]!.shape.beats
  }
  /** Turns that come closest to so many beats. */
  turns(i: number, beats: number): number {
    return Math.max(1, Math.round(beats / this.beats(i)))
  }
  burn(i: number, beats: number): number {
    const burn = this.turns(i, beats)
    this.parts[i] = { ...this.parts[i]!, shape: { ...this.parts[i]!.shape, burn } }
    return burn * this.beats(i)
  }
  fire(from: number, to: number, beats: number): void {
    this.fires.push({ from, to, beats })
  }
}

/** From the end of something to the next bar line. */
const toBar = (beats: number): number => 4 - (beats % 4)

interface Form {
  mood: number
  bpm: readonly [number, number]
  scales: readonly ScaleId[]
  shapes: readonly ChordShape[]
  space: readonly [number, number]
  titles: string
  plan(air: Air): Plan
}

const FORMS: readonly Form[] = [
  {
    mood: 0.06, bpm: [46, 70], scales: ['just', 'whole', 'ryukyu', 'slendro', 'dorian', 'miyako', 'hirajoshi'], shapes: ['wide', 'ninth', 'seventh', 'held'], space: [0.7, 0.92],
    titles: 'STILLNESS HUSH DORMANT AFTERGLOW WHITEOUT DRIFTWOOD SNOWFIELD SLOWLIGHT DEEPFIELD UNDERTOW ZERO-G MOONDOG FOGHORN LOWTIDE PALEBLUE HIBERNATE FARSIDE SILENCE AIRGLOW THAW',
    plan(air) {
      const { dice, harmony } = air
      const p = new Plan()
      const bed = p.add(dice.chance(0.75) ? drone(air) : eye(air))
      const half = Math.ceil(harmony.chords.length / 2)
      const day = p.add(choir(air, harmony.chords.slice(0, half)), { lit: true })
      const night = p.add(choir(air, harmony.chords.slice(half), 1700))
      for (const v of [day, night]) p.burn(v, dice.pick([20, 40]))
      p.fire(day, night, dice.pick([4, 6, 8]))
      p.fire(night, day, dice.pick([4, 6, 8]))
      const near = p.add(drops(air, harmony.chords[0]!), { lit: true })
      if (dice.chance(0.6)) {
        const far = p.add(dice.chance(0.6) ? drops(air, harmony.chords[1]!, 3700) : harp(air))
        p.burn(far, 40)
        p.fire(day, far, dice.pick([12, 14, 16]))
      }
      if (dice.chance(0.7)) p.add(frost(air))
      const swell = p.add(tide(air))
      p.winds.push([swell, day, 'body', 0.5], [swell, night, 'body', 0.4], [swell, bed, 'rim', 0.4])
      if (dice.chance(0.4)) p.waters.push([near, p.add(sieve(air, false)), 0.45])
      return p
    },
  },
  {
    mood: 0.38, bpm: [98, 126], scales: ['dorian', 'just', 'hirajoshi', 'slendro', 'miyako'], shapes: ['seventh', 'ninth', 'fourths', 'held'], space: [0.5, 0.78],
    titles: 'NIGHTLINE LOW-ORBIT CIRCUIT SLIPSTREAM ATOLL PERISCOPE UNDERPASS ROTATION WATERTOWER CRUISE TRENCH LIGHTHOUSE SHUTTLE RETURN CURRENT LAGOON NIGHTTRAIN FLOAT COURSE SUBWAY',
    plan(air) {
      const { dice, harmony } = air
      const p = new Plan()
      const chord = p.add(dice.chance(0.7) ? stab(air) : choir(air, harmony.chords, 2300), { lit: true })
      const bells = p.add(dice.chance(0.6) ? drops(air, harmony.chords[0]!) : harp(air), { lit: true })
      const beat = p.add(drums(air))
      const low = p.add(bass(air))
      const first = p.burn(bells, 24)
      const long = p.burn(beat, dice.pick([48, 64]))
      p.fire(bells, beat, toBar(first) + 4)
      p.fire(bells, low, toBar(first) + 12)
      p.burn(low, long - 8)
      p.fire(beat, bells, 8)
      p.add(frost(air))
      p.winds.push([beat, low, 'body', 0.6])
      if (dice.chance(0.55)) {
        const bed = p.add(drone(air))
        p.winds.push([beat, bed, 'body', 0.55], [bed, chord, 'mouth', 0.4])
      }
      if (dice.chance(0.65)) {
        const pool = p.add(sieve(air, dice.chance(0.3)))
        p.waters.push([bells, pool, 0.5], [chord, pool, 0.24])
      } else if (dice.chance(0.6)) p.add(bug(air), { lit: true })
      return p
    },
  },
  {
    mood: 0.7, bpm: [128, 172], scales: ['dorian', 'whole', 'hirajoshi', 'chromatic', 'miyako', 'bohlen'], shapes: ['fourths', 'seventh', 'ninth', 'rough'], space: [0.24, 0.5],
    titles: 'GLITCH RANDOM DROPOUT FAULT SPASM POLYGON ANTIPHASE SHARD SCANLINE FORK RECURSE MISFIRE INTERRUPT QUANTIZE SPIRAL SHORT LEAP REMAINDER OFFSET DIV-ZERO',
    plan(air) {
      const { dice, harmony } = air
      const p = new Plan()
      const chime = p.add(dice.chance(0.5) ? drops(air, harmony.chords[0]!) : harp(air), { lit: true })
      const whole = p.add(drums(air))
      const low = p.add(bass(air))
      const crack = p.add(drums(air, true))
      const insect = p.add(bug(air))
      const intro = p.burn(chime, 16)
      p.fire(chime, whole, toBar(intro))
      p.fire(chime, low, toBar(intro))
      const long = p.burn(whole, 32)
      p.burn(low, 32)
      p.fire(whole, crack, toBar(long))
      p.fire(whole, insect, toBar(long))
      const last = p.burn(crack, dice.pick([24, 32]))
      p.burn(insect, last)
      p.fire(crack, chime, toBar(last))
      if (dice.chance(0.4)) p.fire(whole, p.add(buzz(air)), 1)
      const veil = p.add(choir(air, harmony.chords, 2300), { lit: true })
      const gate = p.add(sieve(air, true))
      p.waters.push([veil, gate, 0.8])
      p.winds.push([whole, low, 'body', 0.7], [whole, gate, 'body', 0.7], [crack, insect, 'mouth', 0.6])
      return p
    },
  },
  {
    mood: 0.96, bpm: [56, 96], scales: ['harmonic', 'bohlen', 'chromatic', 'just', 'whole'], shapes: ['wide', 'rough', 'fourths'], space: [0.45, 0.8],
    titles: 'CRITICAL REACTOR MELTDOWN OVERLOAD PLUME SCORCH SATURATE COLLAPSE ASHFALL IGNITION FEEDBACK SUNSPOT FLASHOVER IMPLODE PROMINENCE SHOCKWAVE SUPERNOVA BOILING RUMBLE SINGULARITY',
    plan(air) {
      const { dice } = air
      const p = new Plan()
      const calm = p.add(eye(air))
      const gale = p.add(storm(air), { lit: true })
      const roll = p.add(dice.chance(0.7) ? thunder(air) : drums(air, true), { lit: true })
      const oven = p.add(furnace(air), { lit: true })
      const flash = p.add(arc(air))
      const wall = p.add(sieve(air, false))
      p.burn(gale, 32)
      p.burn(roll, 34)
      p.burn(oven, 34)
      p.burn(flash, dice.pick([20, 30]))
      p.fire(gale, flash, dice.pick([4, 6, 8]))
      p.fire(flash, gale, 8)
      p.fire(flash, roll, 8)
      p.fire(flash, oven, 12)
      p.waters.push([gale, wall, 0.36])
      p.winds.push([roll, oven, 'body', 0.95], [roll, gale, 'body', 0.45], [gale, oven, 'foot', 0.4], [gale, flash, 'rim', 0.8], [roll, calm, 'body', 0.3])
      return p
    },
  },
]

/**
 * A piece out of nothing. The seed decides which one, the mood how rough it is allowed to get: 0 hardly moves,
 * 1 is a storm in a furnace. What comes out is an ordinary world, made with the same verbs as everything else,
 * so whatever has grown can be kneaded on.
 */
export function grow(seed: number, mood: number): World {
  const m = clamp(mood, 0, 1)
  for (let attempt = 0; ; attempt++) {
    const dice = new Dice(Math.imul(Math.floor(seed) + 1, 0x9e3779b1) + attempt * 7919)
    // The borders between the forms are soft: the same place on the scale does not always lead to the same kind.
    const form = dice.weighed(FORMS.map((f) => [f, Math.exp(-(((m - f.mood) / 0.13) ** 2))] as const))
    const [scale, root] = [dice.pick(form.scales), dice.whole(0, 11)]
    const bpm = Math.round(dice.between(...form.bpm))
    const harmony = new Harmony(dice, scale, root, dice.pick([3, 4, 4]), form.shapes)
    const plan = form.plan({ dice, mood: m, bpm, harmony })
    const spots = settle(dice, plan.parts.map(({ shape, depth }) => ({ radius: wheelRadius(shape.beats), depth })), plan.fires)
    if (!spots) {
      if (attempt > 40) throw new Error('置き場所が見つかりませんでした')
      continue
    }
    const kit = Kit.fresh({ title: dice.pick(form.titles.split(' ')), bpm, scale, root, space: dice.between(...form.space), seed: Math.floor(seed) >>> 0 })
    const vessels = plan.parts.map(({ shape }, i) => kit.vessel({ ...shape, at: spots[i]! }))
    plan.parts.forEach(({ fill }, i) => fill(kit, vessels[i]!))
    for (const [from, to, amount] of plan.waters) kit.water(vessels[from]!, vessels[to]!, amount)
    for (const [from, to, zone, amount] of plan.winds) kit.wind(vessels[from]!, vessels[to]!, zone, amount)
    for (const { from, to, beats } of plan.fires) kit.fire(vessels[from]!, vessels[to]!, beats)
    return kit.world
  }
}

/** The chords everybody in this room draws on, whoever writes on a wall and whenever. */
export const harmonyOf = ({ seed, scale, root }: Pick<World, 'seed' | 'scale' | 'root'>): Harmony =>
  new Harmony(new Dice(seed), scale, root, 4, ['seventh', 'ninth', 'held', 'fourths'])

/** What a wall of this clay is good for, at this roughness and in this count. */
function partFor(clay: ClayId, air: Air): Part {
  const { dice, mood, harmony } = air
  const slow = air.beats! >= 14
  switch (CLAY_SPECS.find((c) => c.id === clay)!.key) {
    case 'glass':
      return drops(air, dice.pick(harmony.chords), dice.pick([3700, 4900, 4900]))
    case 'jade':
      return choir(air, slow ? harmony.chords : [dice.pick(harmony.chords)], dice.pick([1900, 2400]))
    case 'copper':
      return slow && mood < 0.45 ? drone(air) : bass(air)
    case 'obsidian':
      return drums(air, mood > 0.55 && dice.chance(0.5))
    case 'smoke':
      return mood > 0.75 ? storm(air) : frost(air)
    default:
      return mood > 0.8 ? arc(air) : bug(air)
  }
}

/** Writes one wall anew and leaves everything else about the vessel as it is: its shape, its count, its fire. */
export function sow(shop: Workshop, vessel: Vessel, seed: number, mood: number): void {
  const { world } = shop
  const air: Air = { dice: new Dice(seed), mood: clamp(mood, 0, 1), bpm: world.bpm, harmony: harmonyOf(world), beats: vessel.beats }
  const blank = { data: new Float32Array(1), cols: 1, rows: 1, mode: 'replace' as const }
  shop.begin()
  try {
    for (let clay = 0; clay < CLAYS; clay++) shop.imprint(vessel.id, clay as ClayId, blank)
    partFor(vessel.body, air).fill(new Kit(shop), vessel)
  } finally {
    shop.commit()
  }
}
