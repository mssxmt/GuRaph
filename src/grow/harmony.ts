import type { ScaleId } from '../core/contract.ts'
import { teethOf } from '../core/pitch.ts'
import { type Dice } from './dice.ts'

/** Pitches in cents above C1, low to high. */
export type Chord = readonly number[]

/**
 * What stands on a root, by ear and not by degree: the comb pulls every tone to its nearest tooth, so that the same
 * shape is sweet in one scale, hollow in the next and strange in the third.
 */
const SHAPES = {
  wide: [0, 702, 1586, 2288],
  ninth: [0, 702, 1404, 1586],
  seventh: [0, 702, 1088, 1586],
  fourths: [0, 498, 996, 1494],
  held: [0, 498, 702, 1404],
  rough: [0, 112, 702, 1312],
} as const
export type ChordShape = keyof typeof SHAPES

/** Roots are chosen by how they lean on the first one. */
const LEANINGS: readonly (readonly [cents: number, weight: number])[] = [
  [498, 1], [702, 0.7], [884, 0.9], [316, 0.6], [204, 0.5], [996, 0.5], [-316, 0.9], [-498, 0.8], [-204, 0.4],
]

export class Harmony {
  /** Everything the comb can sound in this world. */
  private readonly rungs: readonly number[]
  readonly tonic: number
  readonly chords: readonly Chord[]
  /** The lowest tone of each chord, before it was folded towards its neighbours. */
  readonly roots: readonly number[]

  constructor(dice: Dice, scale: ScaleId, root: number, count: number, shapes: readonly ChordShape[]) {
    // The tallest wall that can be made reaches everywhere.
    const { hz } = teethOf({ height: 2.6, shift: 0 }, { scale, root })
    this.rungs = [...hz].map((f) => 1200 * Math.log2(f / 32.70319566257483))
    this.tonic = root * 100
    const roots = [this.tonic]
    const free = [...LEANINGS]
    while (roots.length < count && free.length > 0) {
      const [cents] = dice.take(free, ([, weight]) => weight)
      const next = this.near(this.tonic + cents)
      if (!roots.some((r) => Math.abs(((r - next + 6000) % 1200)) < 30)) roots.push(next)
    }
    this.roots = roots
    let last: Chord = []
    this.chords = roots.map((r) => (last = this.lead(last, this.stack(r, SHAPES[dice.pick(shapes)]))))
  }

  /** The nearest pitch that exists. */
  near(cents: number): number {
    let best = this.rungs[0]!
    for (const r of this.rungs) if (Math.abs(r - cents) < Math.abs(best - cents)) best = r
    return best
  }

  /** So many steps up or down the scale. */
  climb(cents: number, steps: number): number {
    const at = this.rungs.indexOf(this.near(cents))
    return this.rungs[Math.max(0, Math.min(this.rungs.length - 1, at + steps))]!
  }

  /** The same tone in the octave that begins at `floor`. */
  fold(cents: number, floor: number): number {
    return this.near(floor + ((((cents - floor) % 1200) + 1200) % 1200))
  }

  /** A chord moved so that its lowest tone lies in the octave above `floor`. */
  voiced(chord: Chord, floor: number): number[] {
    const by = 1200 * Math.ceil((floor - chord[0]!) / 1200)
    return tidy(chord.map((c) => this.near(c + by)))
  }

  private stack(root: number, shape: readonly number[]): Chord {
    return tidy(shape.map((c) => this.near(root + 2400 + c)))
  }

  /** Every voice goes to the nearest tone that is left. That alone turns a list of chords into a movement. */
  private lead(from: Chord, to: Chord): Chord {
    if (from.length === 0) return to
    const free = [...to]
    const moved: number[] = []
    for (const voice of from) {
      if (free.length === 0) break
      const reach = (c: number): number => voice + ((((c - voice + 600) % 1200) + 1200) % 1200) - 600
      free.sort((a, b) => Math.abs(reach(a) - voice) - Math.abs(reach(b) - voice))
      moved.push(this.near(reach(free.shift()!)))
    }
    return tidy(moved)
  }
}

const tidy = (tones: readonly number[]): number[] => [...new Set(tones)].sort((a, b) => a - b)
