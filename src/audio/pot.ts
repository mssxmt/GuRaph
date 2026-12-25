import { type ClayId, CLAYS, GOLD, LAYERS } from '../core/contract.ts'
import { MAX_TEETH } from '../core/pitch.ts'
import { type Air, BLOCK } from './air.ts'
import { CopperVoice } from './clay/copper.ts'
import { GlassVoice } from './clay/glass.ts'
import { JadeVoice, Throat } from './clay/jade.ts'
import { ObsidianVoice } from './clay/obsidian.ts'
import { SmokeVoice } from './clay/smoke.ts'
import { Sparks } from './clay/sparks.ts'
import { VoltVoice } from './clay/volt.ts'
import { Furnace } from './furnace.ts'
import type { PotSpec } from './messages.ts'
import { Lane, type LanePatch } from './score.ts'
import { Sieve } from './sieve.ts'
import type { Wheel } from './stage.ts'
import type { Mood, Voice } from './voice.ts'

const SLOTS = LAYERS * MAX_TEETH
const JADE = 1

export const makeVoice = (air: Air, clay: number, hz: number, key: number): Voice => {
  switch (clay) {
    case 0: return new GlassVoice(air, hz, key)
    case 1: return new JadeVoice(air, hz, key)
    case 2: return new CopperVoice(air, hz, key)
    case 3: return new ObsidianVoice(air, hz, key)
    case 4: return new SmokeVoice(air, hz, key)
    default: return new VoltVoice(air, hz, key)
  }
}
/** A voice belongs to a pitch, not to a place on the wall, so it survives when the wall is stretched past it. */
export const voiceKey = (hz: number): number => Math.round(Math.log2(hz) * 1200)

/** Fingers of a hand, and after them those of somebody at a keyboard. */
const [HAND, KEYS] = [5, 10]

/** A finger on the wall. */
export interface Touch {
  /** -1 while it is lifted. */
  clay: ClayId | -1
  v: number
  tooth: number
  pressure: number
  /** It has only just come here. */
  fresh: boolean
}

/** One vessel as the audio thread holds it. */
export class Pot {
  readonly id: number
  readonly wheel: Wheel
  spec: PotSpec
  teeth = 0
  hz: Float32Array = new Float32Array(0)
  v: Float32Array = new Float32Array(0)
  lanes: (Lane | null)[] = new Array<Lane | null>(SLOTS).fill(null)
  voices: (Voice | null)[] = new Array<Voice | null>(SLOTS).fill(null)
  /** Where each tooth stood at the end of the last block. */
  levels = new Float32Array(SLOTS)
  /** Voices whose tooth is gone but which still ring. */
  readonly orphans: { voice: Voice; clay: number }[] = []
  /** Highest slot in use per clay, so that empty walls cost nothing. */
  readonly used = new Uint8Array(LAYERS)

  readonly throat: Throat
  readonly furnace: Furnace
  readonly sieve: Sieve
  readonly sparks: Sparks
  readonly mood: Mood = { wet: 0, heat: 0, whir: 0 }
  readonly busL = new Float32Array(BLOCK)
  readonly busR = new Float32Array(BLOCK)
  readonly choirL = new Float32Array(BLOCK)
  readonly choirR = new Float32Array(BLOCK)
  readonly inL = new Float32Array(BLOCK)
  readonly inR = new Float32Array(BLOCK)
  /** What it sounded in the previous block; water is taken from here. */
  outL = new Float32Array(BLOCK)
  outR = new Float32Array(BLOCK)
  nextL = new Float32Array(BLOCK)
  nextR = new Float32Array(BLOCK)
  readonly felt = new Float32Array(MAX_TEETH)
  watered = false

  twistFrom = 0
  twistTo = 0
  girthTo = 1
  readonly hand: readonly Touch[] = Array.from({ length: HAND + KEYS }, () => ({ clay: -1, v: 0, tooth: -1, pressure: 0, fresh: false }))
  /** Seconds since a scan touched the foot. Negative = none. */
  echo = -1
  echoForce = 0
  coolIn = 0
  coolCount = 0
  /** Blocks until a vessel that was taken away can no longer be heard. 0 while it stands on the floor. */
  sinking = 0
  breath = 0
  /**
   * Energy it has put into the room since it was raised, for whoever has to weigh the vessels against each other.
   * Below 170 Hz it counts for less and less, as it does for ears at living-room levels: by plain energy, or by LUFS,
   * a kick nobody would call loud outweighs everything else.
   */
  given = 0
  deepL = 0
  deepR = 0
  /** 0 heard as it stands in the room … 1 through the wall of the vessel the ear is in. */
  veil = 0
  veilL = 0
  veilR = 0
  /** 1 while the ear is in this one. */
  around = 0
  gainL = 0
  gainR = 0
  send = 0
  level = 0
  low = 0
  mid = 0
  high = 0
  lpL = 0
  lpH = 0

  constructor(air: Air, id: number, wheel: Wheel, spec: PotSpec) {
    this.id = id
    this.wheel = wheel
    this.spec = spec
    this.throat = new Throat(air, id * 7919)
    this.furnace = new Furnace(air)
    this.sieve = new Sieve(air)
    this.sparks = new Sparks(air)
    this.mood.wet = spec.wet
    this.mood.heat = spec.heat
    this.twistFrom = this.twistTo = spec.wheel.twist
  }

  /** The wall now reaches other pitches. Whatever still sounds keeps sounding. */
  refit(hz: Float32Array, v: Float32Array, whole: LanePatch | null): void {
    const voices = new Array<Voice | null>(SLOTS).fill(null)
    const levels = new Float32Array(SLOTS)
    const lanes = new Array<Lane | null>(SLOTS).fill(null)
    const spare: Lane[] = []
    for (const lane of this.lanes) if (lane) spare.push(lane)
    const place = new Map<number, number>()
    for (let k = 0; k < hz.length; k++) place.set(voiceKey(hz[k]!), k)
    for (let clay = 0; clay < CLAYS; clay++)
      for (let k = 0; k < this.teeth; k++) {
        const slot = clay * MAX_TEETH + k
        const voice = this.voices[slot]
        if (!voice) continue
        const to = place.get(voiceKey(this.hz[k]!))
        if (to !== undefined) {
          voices[clay * MAX_TEETH + to] = voice
          levels[clay * MAX_TEETH + to] = this.levels[slot]!
        } else if (!voice.asleep) this.orphans.push({ voice, clay })
      }
    this.teeth = hz.length
    this.hz = hz
    this.v = v
    this.voices = voices
    this.levels = levels
    this.lanes = lanes
    this.used.fill(0)
    this.sieve.fit(hz)
    for (const f of this.hand) if (f.tooth >= 0) f.tooth = this.toothAt(f.v)
    if (whole) this.write(whole, spare)
  }

  write(patch: LanePatch, spare: Lane[] = []): void {
    for (let i = 0; i < patch.lanes.length; i++) {
      const slot = patch.lanes[i]!
      let lane = this.lanes[slot]
      if (!lane) {
        lane = spare.pop() ?? new Lane()
        lane.silence()
        this.lanes[slot] = lane
      }
      lane.write(patch.col0, patch.cols, patch.data, i * patch.cols)
      lane.settle()
      const layer = (slot / MAX_TEETH) | 0
      this.used[layer] = Math.max(this.used[layer]!, slot - layer * MAX_TEETH + 1)
    }
  }

  /** One finger, or without a number the whole hand. */
  lift(finger?: number): void {
    for (const [i, f] of this.hand.entries()) if (finger === undefined ? i < HAND : finger === i) f.clay = f.tooth = -1
  }

  /** The finger that presses hardest on one tooth of one clay. */
  touchOn(clay: number, tooth: number): Touch | null {
    let hardest: Touch | null = null
    for (const f of this.hand) if (f.clay === clay && f.tooth === tooth && f.pressure >= (hardest?.pressure ?? 0)) hardest = f
    return hardest
  }

  toothAt(v: number): number {
    let best = -1
    for (let k = 0; k < this.teeth; k++) if (best < 0 || Math.abs(this.v[k]! - v) < Math.abs(this.v[best]! - v)) best = k
    return best
  }

  busFor(clay: number): readonly [Float32Array, Float32Array] {
    return clay === JADE ? this.choirPair : this.busPair
  }
  private readonly choirPair = [this.choirL, this.choirR] as const
  private readonly busPair = [this.busL, this.busR] as const
}

export const GOLD_LAYER = GOLD
