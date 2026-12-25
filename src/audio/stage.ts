import type { Link, Vessel } from '../core/contract.ts'
import { lurch } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'

/** Seconds a palm needs to stop a wheel, and roughly what it needs to find the beat again. */
const BRAKE = 0.12
const CATCH = 0.17
/** Seconds the glaze keeps pinging after the fire has gone. */
export const COOLING = 9
const EPS = 1e-7

export type WheelSpec = Pick<Vessel, 'beats' | 'speed' | 'offset' | 'lean' | 'twist' | 'burn' | 'kindled'>

export interface Wheel extends WheelSpec {
  id: number
  /** World beat at which the loop stood at its downbeat. */
  anchor: number
  /** Steady turns; the lurch of a leaning vessel is added on top. */
  turns: number
  /** 0 free … 1 stopped by a palm. */
  grip: number
  held: boolean
  scrub: number
  burning: boolean
  /** World beat at which the fire leaves. Infinity burns until put out. */
  ends: number
  glow: number
  cooling: number
  gust: { heat: number; twist: number; girth: number; speed: number }
  /** What the last step did: lurched phase and steady turns at both ends, and which part of it was sung (0..1). */
  from: number
  to: number
  turnsFrom: number
  sungFrom: number
  sungTo: number
}

export interface Spark {
  link: number
  /** Beat of departure. */
  left: number
}

export type StageEvent =
  | { kind: 'ignite'; id: number; beat: number }
  | { kind: 'out'; id: number; beat: number }
  | { kind: 'ember'; link: number; beat: number }
  | { kind: 'end'; beat: number }

/** Plain data, so that a performance can move from one thread to another without missing a beat. */
export interface StageState {
  beat: number
  time: number
  dice: number
  sparks: Spark[]
  wheels: Pick<Wheel, 'id' | 'anchor' | 'turns' | 'burning' | 'ends' | 'glow' | 'cooling'>[]
}

/**
 * Time and fire, with no idea of sound. The audio thread steps it 64 samples at a time; the page
 * steps it once per frame until the audio may start, so that wheels already turn in silence.
 */
export class Stage {
  bpm = 96
  /** Every start from the top throws the same dice. */
  seed = 1
  beat = 0
  time = 0
  readonly wheels: Wheel[] = []
  readonly links: Link[] = []
  readonly sparks: Spark[] = []
  readonly events: StageEvent[] = []
  private dice = 1

  get playing(): boolean {
    return this.sparks.length > 0 || this.wheels.some((w) => w.burning)
  }

  wheel(id: number): Wheel | undefined {
    for (const w of this.wheels) if (w.id === id) return w
    return undefined
  }

  set(id: number, spec: WheelSpec): Wheel {
    const { beats, speed, offset, lean, twist, burn, kindled } = spec
    let w = this.wheel(id)
    if (!w) {
      w = {
        id, beats, speed, offset, lean, twist, burn, kindled, anchor: 0, turns: 0, grip: 0, held: false, scrub: 0,
        burning: false, ends: Infinity, glow: 0, cooling: 0, gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
        from: 0, to: 0, turnsFrom: 0, sungFrom: 0, sungTo: 0,
      }
      w.turns = this.ideal(w, this.beat)
      w.from = w.to = lurch(w.turns, lean)
      this.wheels.push(w)
      return w
    }
    const refuel = w.burning && (burn !== w.burn || beats !== w.beats)
    // Whole turns still to come, counting the one under way. What was added to the fire is added to these.
    const left = w.burn === 0 ? burn : Math.ceil((w.ends - this.beat) / w.beats - EPS) + burn - w.burn
    Object.assign(w, { beats, speed, offset, lean, twist, burn, kindled })
    if (refuel) w.ends = burn === 0 ? Infinity : this.boundary(w) + Math.max(1, left) * beats
    return w
  }

  remove(id: number): void {
    const i = this.wheels.findIndex((w) => w.id === id)
    if (i >= 0) this.wheels.splice(i, 1)
  }

  link(link: Link): void {
    const i = this.links.findIndex((l) => l.id === link.id)
    if (i >= 0) this.links[i] = link
    else this.links.push(link)
  }

  unlink(id: number): void {
    const i = this.links.findIndex((l) => l.id === id)
    if (i >= 0) this.links.splice(i, 1)
    for (let s = this.sparks.length - 1; s >= 0; s--) if (this.sparks[s]!.link === id) this.sparks.splice(s, 1)
  }

  clear(): void {
    this.wheels.length = this.links.length = this.sparks.length = this.events.length = 0
  }

  /** From the top: every wheel at its downbeat, and whatever is kindled takes fire. */
  play(): void {
    this.dice = this.seed >>> 0
    this.beat = 0
    this.sparks.length = 0
    for (const w of this.wheels) {
      w.anchor = 0
      w.turns = this.ideal(w, 0)
      w.from = w.to = lurch(w.turns, w.lean)
      w.burning = false
      w.cooling = 0
      if (w.kindled) this.light(w, 0)
    }
  }

  stop(): void {
    this.sparks.length = 0
    for (const w of this.wheels) if (w.burning) this.putOut(w, this.beat)
  }

  ignite(id: number, on: boolean): void {
    const w = this.wheel(id)
    if (!w || w.burning === on) return
    if (on) this.light(w, this.beat)
    else this.putOut(w, this.beat)
  }

  hold(id: number, held: boolean): void {
    const w = this.wheel(id)
    if (w) w.held = held
  }

  turn(id: number, turns: number): void {
    const w = this.wheel(id)
    if (w && Number.isFinite(turns)) w.scrub += turns
  }

  advance(dt: number): void {
    const b0 = this.beat
    const b1 = b0 + (this.bpm / 60) * dt
    this.beat = b1
    this.time += dt

    for (const w of this.wheels) {
      w.sungFrom = 0
      w.sungTo = w.burning ? 1 : 0
    }
    for (let s = this.sparks.length - 1; s >= 0; s--) {
      const spark = this.sparks[s]!
      const link = this.links.find((l) => l.id === spark.link)
      const lands = link ? spark.left + link.beats : NaN
      if (lands > b1) continue
      this.sparks.splice(s, 1)
      const target = link && this.wheel(link.to)
      if (target && link.to !== link.from) this.land(target, Math.max(b0, lands), b0, b1)
    }
    for (const w of this.wheels) {
      if (w.burning && w.ends <= b1 + EPS) {
        // Nothing runs out under a hand that holds it.
        if (w.held) w.ends += Math.ceil((b1 - w.ends) / w.beats + EPS) * w.beats
        else this.burnOut(w, w.ends, b0, b1)
      }
      this.roll(w, dt, b0, b1)
      w.glow += ((w.burning ? 1 : 0) - w.glow) * (1 - Math.exp(-dt / (w.burning ? 0.22 : 0.9)))
      w.cooling = w.burning ? 0 : Math.max(0, w.cooling - dt / COOLING)
    }
  }

  save(): StageState {
    return {
      beat: this.beat, time: this.time, dice: this.dice, sparks: this.sparks.map((s) => ({ ...s })),
      wheels: this.wheels.map(({ id, anchor, turns, burning, ends, glow, cooling }) => ({ id, anchor, turns, burning, ends, glow, cooling })),
    }
  }

  restore(state: StageState): void {
    this.beat = state.beat
    this.time = state.time
    this.dice = state.dice
    this.sparks.splice(0, this.sparks.length, ...state.sparks)
    for (const saved of state.wheels) {
      const w = this.wheel(saved.id)
      if (w) Object.assign(w, saved, { from: lurch(saved.turns, w.lean), to: lurch(saved.turns, w.lean) })
    }
  }

  /** Where the wheel stands when nothing disturbs it. */
  private ideal(w: Wheel, beat: number): number {
    return ((beat - w.anchor) * w.speed) / w.beats + w.offset
  }

  /** The last loop start at or before now. */
  private boundary(w: Wheel): number {
    return w.anchor + Math.floor((this.beat - w.anchor) / w.beats + EPS) * w.beats
  }

  private roll(w: Wheel, dt: number, b0: number, b1: number): void {
    w.turnsFrom = w.turns
    w.from = w.to
    w.grip = w.held ? Math.min(1, w.grip + dt / BRAKE) : Math.max(0, w.grip - dt / CATCH)
    const natural = this.ideal(w, b1) - this.ideal(w, b0)
    const ease = 1 - w.grip * w.grip * (3 - 2 * w.grip)
    let move = natural * ease * (1 + w.gust.speed) + w.scrub
    w.scrub = 0
    if (!w.held && natural > 0) {
      // Only the position inside the loop matters, so the nearest whole turn is as good as the exact one.
      const error = w.turns + move - this.ideal(w, b1)
      const off = error - Math.round(error)
      if (Math.abs(off) < 1e-9) move -= off
      else move += clamp(-off * (1 - Math.exp(-dt / CATCH)), -0.9 * Math.max(0, move), Math.max(3 * natural, 0.9 * dt))
    }
    w.turns += move
    w.to = lurch(w.turns, w.lean)
  }

  private light(w: Wheel, beat: number): void {
    w.burning = true
    w.cooling = 0
    w.sungTo = 1
    w.ends = w.burn > 0 ? this.boundary(w) + w.burn * w.beats : Infinity
    this.events.push({ kind: 'ignite', id: w.id, beat })
  }

  private land(w: Wheel, beat: number, b0: number, b1: number): void {
    if (w.burning) {
      if (w.burn > 0) w.ends = Math.max(w.ends, this.boundary(w) + (w.burn + 1) * w.beats)
      return
    }
    // The loop starts from its beginning when the fire arrives. Usually the wheel has already glided there.
    w.anchor = beat
    const start = this.ideal(w, b0)
    w.turns = start + Math.round(w.turns - start)
    w.to = lurch(w.turns, w.lean)
    w.burning = true
    w.cooling = 0
    w.ends = w.burn > 0 ? beat + w.burn * w.beats : Infinity
    w.sungFrom = b1 > b0 ? (beat - b0) / (b1 - b0) : 0
    w.sungTo = 1
    this.events.push({ kind: 'ignite', id: w.id, beat })
  }

  private burnOut(w: Wheel, beat: number, b0: number, b1: number): void {
    let refuelled = false
    for (const link of this.links) {
      if (link.kind !== 'fire' || link.from !== w.id) continue
      if (this.roll01() >= link.amount) continue
      if (link.to === w.id) refuelled = true
      this.sparks.push({ link: link.id, left: beat })
      this.events.push({ kind: 'ember', link: link.id, beat })
      const target = this.wheel(link.to)
      if (target && target !== w && !target.burning) target.anchor = beat + link.beats
    }
    if (refuelled) {
      w.ends = beat + Math.max(1, w.burn) * w.beats
      return
    }
    w.sungTo = b1 > b0 ? clamp((beat - b0) / (b1 - b0), 0, 1) : 0
    this.putOut(w, beat)
  }

  private putOut(w: Wheel, beat: number): void {
    w.burning = false
    w.cooling = 1
    w.ends = Infinity
    this.events.push({ kind: 'out', id: w.id, beat })
    if (!this.playing) this.events.push({ kind: 'end', beat })
  }

  /** mulberry32, with its state in the open so that it can travel in a StageState. */
  private roll01(): number {
    this.dice = (this.dice + 0x6d2b79f5) >>> 0
    let t = this.dice
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
