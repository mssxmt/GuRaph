import { CLAYS, COLS, SCAN_CLIMB } from '../core/contract.ts'
import { lurch } from '../core/geometry.ts'
import { clamp, smoothstep } from '../core/math.ts'
import { MAX_TEETH } from '../core/pitch.ts'
import { Air, BLOCK } from './air.ts'
import { Master } from './master.ts'
import type { EngineMessage, PotSpec } from './messages.ts'
import { GOLD_LAYER, Pot, makeVoice, voiceKey } from './pot.ts'
import { Reverb } from './reverb.ts'
import type { Lane } from './score.ts'
import { spill } from './sieve.ts'
import { type PotShot, packShot } from './snapshot.ts'
import { Stage, type StageEvent } from './stage.ts'
import { Hits, chance } from './voice.ts'

export type EngineEvent = StageEvent
export { BLOCK }

/** Samples by which the limiter's foresight delays everything. */
export const ENGINE_LATENCY = 96

/** Columns per block below which a straight line between two readings is as good as reading every sample. */
const STROLL = 1.5
/** What a wall takes from the sounds on its other side: this share of all of them, and most of what lies above this pitch. */
const [BEHIND, DULL] = [0.4, 650]
const GLASS_LIKE = [1, 1.506, 2.271, 3.02]
const SEAM = [1, 1.471, 2.093, 3.36]
const WALL = [1, 1.583, 2.241, 2.917]
const TAP = [1, 1.83, 2.6, 0]
/** Seconds a vessel that was taken away takes to go under. */
const SINKING = 0.25

/** The whole instrument as one function from messages to samples. Knows nothing of browsers. */
export class Engine {
  readonly rate: number
  readonly stage = new Stage()
  private readonly air: Air
  private readonly reverb: Reverb
  readonly master: Master
  private readonly pots: Pot[] = []
  /** The vessel the ear is in. */
  private attended: number | null = null
  /** Taken away, but still fading: cutting them off would leave a crack in the sound. */
  private readonly sunken: Pot[] = []
  private readonly env = new Float32Array(BLOCK)
  private readonly zero = new Float32Array(BLOCK)
  private readonly path = new Float64Array(BLOCK + 1)
  private readonly hits = new Hits()
  private readonly mixL = new Float32Array(BLOCK)
  private readonly mixR = new Float32Array(BLOCK)
  private readonly sendL = new Float32Array(BLOCK)
  private readonly sendR = new Float32Array(BLOCK)
  private readonly streams = new Map<number, number>()
  private readAt = BLOCK
  private space = 0.5

  constructor(sampleRate: number) {
    this.rate = sampleRate
    this.air = new Air(sampleRate)
    this.reverb = new Reverb(this.air)
    this.master = new Master(this.air)
  }

  post(m: EngineMessage): void {
    const { stage } = this
    switch (m.kind) {
      case 'reset':
        stage.clear()
        for (const pot of this.pots.splice(0)) this.drown(pot)
        this.streams.clear()
        return
      case 'world':
        stage.bpm = m.bpm
        stage.seed = m.seed
        this.space = m.space
        return
      case 'pot': {
        const wheel = stage.set(m.id, m.spec.wheel)
        const pot = this.pot(m.id)
        if (pot) pot.spec = m.spec
        else this.pots.push(new Pot(this.air, m.id, wheel, m.spec))
        return
      }
      case 'comb':
        this.pot(m.id)?.refit(m.hz, m.v, m.whole)
        return
      case 'lanes':
        this.pot(m.id)?.write(m.patch)
        return
      case 'sunk': {
        const i = this.pots.findIndex((p) => p.id === m.id)
        if (i >= 0) this.drown(this.pots.splice(i, 1)[0]!)
        stage.remove(m.id)
        return
      }
      case 'link':
        stage.link(m.link)
        return
      case 'unlink':
        stage.unlink(m.id)
        this.streams.delete(m.id)
        return
      case 'play':
        stage.play()
        return
      case 'stop':
        stage.stop()
        return
      case 'ignite':
        stage.ignite(m.id, m.on)
        return
      case 'hold':
        stage.hold(m.id, m.held)
        return
      case 'scrub':
        stage.turn(m.id, m.turns)
        return
      case 'touch': {
        const pot = this.pot(m.id)
        const finger = pot?.hand[m.finger ?? 0]
        if (!pot || !finger) return
        const tooth = pot.toothAt(m.v)
        finger.fresh ||= finger.clay !== m.clay || finger.tooth !== tooth
        finger.clay = m.clay
        finger.tooth = tooth
        finger.v = m.v
        finger.pressure = clamp(m.pressure, 0, 1)
        return
      }
      case 'release': {
        this.pot(m.id)?.lift(m.finger)
        return
      }
      case 'knock': {
        const pot = this.pot(m.id)
        if (pot) this.knock(pot, m.v, clamp(m.force, 0, 1))
        return
      }
      case 'ping': {
        const pot = this.pot(m.id)
        if (!pot) return
        pot.echo = 0
        pot.echoForce = clamp(m.force, 0, 1)
        return
      }
      case 'attend':
        this.attended = m.id
        return
      case 'volume':
        this.master.volume = clamp(m.volume, 0, 1.5)
        return
      case 'resume':
        stage.restore(m.state)
    }
  }

  /** Any length will do: sound is made in blocks of its own and handed out from there. */
  process(left: Float32Array, right: Float32Array): void {
    for (let i = 0; i < left.length; i++) {
      if (this.readAt === BLOCK) {
        this.step()
        this.readAt = 0
      }
      left[i] = this.mixL[this.readAt]!
      right[i] = this.mixR[this.readAt++]!
    }
  }

  drain(): EngineEvent[] {
    return this.stage.events.splice(0)
  }

  /** Energy each vessel has put into the room so far. The meters of the snapshot are for the eye and saturate. */
  given(): Map<number, number> {
    return new Map(this.pots.map((p) => [p.id, p.given]))
  }

  snapshot(time = this.stage.time): Float64Array {
    const { stage } = this
    const dt = BLOCK / this.rate
    const pots: PotShot[] = this.pots.map((p) => {
      const w = p.wheel
      return {
        id: p.id, phase: w.to, rate: (w.to - w.from) / dt, burning: w.burning, glow: w.glow,
        turnsLeft: w.burning && w.ends < Infinity ? (w.ends - stage.beat) / w.beats : NaN,
        cooling: w.cooling, level: p.level, low: p.low, mid: p.mid, high: p.high, gust: w.gust,
      }
    })
    const embers = stage.sparks.map((s) => {
      const link = stage.links.find((l) => l.id === s.link)
      return { link: s.link, t: link ? clamp((stage.beat - s.left) / link.beats, 0, 1) : 0 }
    })
    const streams = [...this.streams].map(([link, level]) => ({ link, level }))
    return packShot(time, stage.beat, stage.playing, this.master.level, pots, embers, streams)
  }

  private pot(id: number): Pot | undefined {
    for (const p of this.pots) if (p.id === id) return p
    return undefined
  }

  /** The stage lets go of the wheel. It stands still, nothing on it is struck any more, and what rings goes under. */
  private drown(pot: Pot): void {
    const { wheel } = pot
    wheel.from = wheel.to
    wheel.turnsFrom = wheel.turns
    wheel.burning = false
    wheel.sungFrom = wheel.sungTo = wheel.cooling = 0
    pot.lift()
    pot.echo = -1
    pot.inL.fill(0)
    pot.inR.fill(0)
    pot.sinking = Math.ceil((SINKING * this.rate) / BLOCK)
    this.sunken.push(pot)
  }

  private step(): void {
    const { stage, pots, mixL, mixR, sendL, sendR } = this
    this.air.tick()
    this.blow()
    stage.advance(BLOCK / this.rate)
    this.pour()
    mixL.fill(0)
    mixR.fill(0)
    sendL.fill(0)
    sendR.fill(0)
    for (const pot of pots) this.sing(pot)
    for (let s = this.sunken.length - 1; s >= 0; s--) {
      const pot = this.sunken[s]!
      this.sing(pot)
      if (--pot.sinking === 0) this.sunken.splice(s, 1)
    }
    for (const pot of pots) {
      const { outL, outR } = pot
      pot.outL = pot.nextL
      pot.outR = pot.nextR
      pot.nextL = outL
      pot.nextR = outR
    }
    this.reverb.set(this.space)
    this.reverb.process(sendL, sendR, mixL, mixR)
    this.master.process(mixL, mixR)
  }

  /** Wind: how loud one vessel is moves something on another. */
  private blow(): void {
    for (const { wheel } of this.pots) wheel.gust.heat = wheel.gust.twist = wheel.gust.girth = wheel.gust.speed = 0
    for (const link of this.stage.links) {
      if (link.kind !== 'wind') continue
      const from = this.pot(link.from)
      const to = this.pot(link.to)
      if (!from || !to) continue
      const push = from.breath * link.amount
      const { gust } = to.wheel
      if (link.zone === 'mouth') gust.heat += push
      else if (link.zone === 'rim') gust.twist += push * 0.5
      // Wind presses a body inwards: the louder the one, the slimmer and quieter the other.
      else if (link.zone === 'body') gust.girth -= push * 0.92
      else gust.speed += push * 2
    }
  }

  /** Water: last block's sound of every source runs into its target. */
  private pour(): void {
    for (const pot of this.pots) {
      if (pot.watered) {
        pot.inL.fill(0)
        pot.inR.fill(0)
      }
      pot.watered = false
    }
    for (const link of this.stage.links) {
      if (link.kind !== 'water') continue
      const from = this.pot(link.from)
      const to = this.pot(link.to)
      if (!from || !to) continue
      to.watered = true
      let peak = 0
      for (let i = 0; i < BLOCK; i++) {
        const l = spill(from.outL[i]! * link.amount)
        const r = spill(from.outR[i]! * link.amount)
        to.inL[i]! += l
        to.inR[i]! += r
        peak = Math.max(peak, Math.abs(l), Math.abs(r))
      }
      const was = this.streams.get(link.id) ?? 0
      this.streams.set(link.id, Math.max(Math.min(1, peak * 1.6), was * 0.988))
    }
  }

  private sing(pot: Pot): void {
    const { wheel, mood, spec, busL, busR, choirL, choirR } = pot
    const dt = BLOCK / this.rate
    const ease = this.air.blockEase(0.03)
    mood.wet += (spec.wet - mood.wet) * ease
    mood.heat += (Math.min(1, spec.heat + wheel.gust.heat) - mood.heat) * ease
    pot.twistFrom = pot.twistTo
    pot.twistTo += (spec.wheel.twist + wheel.gust.twist - pot.twistTo) * ease
    pot.girthTo += ((1 + clamp(wheel.gust.girth, -0.97, 1)) ** 2 - pot.girthTo) * this.air.blockEase(0.008)
    const speed = Math.abs(wheel.to - wheel.from) / dt
    mood.whir = smoothstep(16, 46, speed)
    const travel = Math.abs(wheel.to - wheel.from) * COLS
    const base = Math.floor(wheel.from)
    if (travel > STROLL * 0.8) {
      const { path } = this
      for (let i = 0; i <= BLOCK; i++)
        path[i] = lurch(wheel.turnsFrom + ((wheel.turns - wheel.turnsFrom) * i) / BLOCK, wheel.lean) - base
    }

    busL.fill(0)
    busR.fill(0)
    choirL.fill(0)
    choirR.fill(0)
    if (pot.watered) {
      this.feel(pot, base)
      pot.sieve.process(pot.inL, pot.inR, pot.felt, mood.wet, busL, busR)
    }
    const sung = wheel.sungTo > wheel.sungFrom
    for (let clay = 0; clay <= GOLD_LAYER; clay++) this.sweep(pot, clay, base, sung)
    for (let o = pot.orphans.length - 1; o >= 0; o--) {
      const { voice, clay } = pot.orphans[o]!
      const [L, R] = pot.busFor(clay)
      this.hits.n = 0
      voice.render(this.zero, 0, this.hits, mood, L, R)
      if (voice.asleep) pot.orphans.splice(o, 1)
    }
    if (pot.echo >= 0 && (pot.echo += dt) > SCAN_CLIMB + 1) pot.echo = -1
    for (const f of pot.hand) f.fresh = false
    pot.throat.render(choirL, choirR, mood.heat, busL, busR)
    pot.furnace.process(busL, busR, mood.heat)
    this.cool(pot)
    pot.sparks.render(busL, busR)
    this.place(pot)
  }

  private sweep(pot: Pot, clay: number, base: number, sung: boolean): void {
    const { lanes, voices, levels, mood } = pot
    const { hits, env } = this
    const gold = clay === GOLD_LAYER
    let touched = -1
    for (const f of pot.hand) if (f.clay === clay) touched = Math.max(touched, f.tooth)
    const last = Math.max(pot.used[clay]!, touched + 1)
    const [L, R] = pot.busFor(clay)
    for (let k = 0; k < last; k++) {
      const slot = clay * MAX_TEETH + k
      const lane = lanes[slot]
      let voice = voices[slot]
      const written = lane !== null && lane !== undefined && lane.peak > 0
      const finger = k <= touched ? pot.touchOn(clay, k) : null
      if (!written && !finger && (!voice || voice.asleep) && levels[slot] === 0) continue
      hits.n = 0
      let top = 0
      const gain = Math.min(2, pot.spec.gains[k] ?? 1) ** 0.75
      if (written && sung) top = this.read(pot, lane, slot, k, base, gain)
      else top = this.settle(slot, levels, 0)
      if (written && pot.echo >= 0) top = Math.max(top, this.answer(pot, lane, k, slot, gain))
      if (finger) {
        const press = finger.pressure * gain
        if (finger.fresh) hits.add(0, 0.35 + 0.65 * press, 0.09, slot * 31 + this.stage.seed)
        for (let i = 0; i < BLOCK; i++) env[i] = Math.max(env[i]!, press)
        levels[slot] = Math.max(levels[slot]!, press)
        top = Math.max(top, press)
      }
      if (gold) {
        for (let h = 0; h < hits.n; h++) this.seam(pot, hits.at[h]!, hits.force[h]!, pot.hz[k]!, hits.seed[h]!)
        continue
      }
      if (top === 0 && hits.n === 0 && (!voice || voice.asleep)) continue
      if (!voice) voice = voices[slot] = makeVoice(this.air, clay, pot.hz[k]!, voiceKey(pot.hz[k]!) + pot.id * 100003)
      voice.render(env, top, hits, mood, L, R)
    }
  }

  /** Ramp a tooth to a new height across the block. Returns the highest point. */
  private settle(slot: number, levels: Float32Array, to: number): number {
    const from = levels[slot]!
    levels[slot] = to
    if (from === 0 && to === 0) {
      this.env.fill(0)
      return 0
    }
    const step = (to - from) / BLOCK
    for (let i = 0; i < BLOCK; i++) this.env[i] = from + step * (i + 1)
    return Math.max(from, to)
  }

  /** What passes under one tooth during this block: the relief sample by sample, and the marks that begin in it. */
  private read(pot: Pot, lane: Lane, slot: number, k: number, base: number, gain: number): number {
    const { wheel } = pot
    const height = pot.v[k]! - 0.5
    const a = (wheel.from - base - pot.twistFrom * height) * COLS
    const b = (wheel.to - base - pot.twistTo * height) * COLS
    const travel = b - a
    const pace = Math.abs(travel)
    if (lane.struck && pace > 0 && pace < 320) this.collect(lane, a, b, wheel.sungFrom, wheel.sungTo, slot, gain, pot.mood.whir)
    if (pace < STROLL) return this.settle(slot, pot.levels, wheel.burning ? lane.at(b) * gain : 0)

    const { env, path } = this
    const from = wheel.sungFrom * BLOCK
    const to = wheel.burning ? BLOCK : wheel.sungTo * BLOCK
    let x = a
    let area = lane.area(x)
    let top = 0
    for (let i = 0; i < BLOCK; i++) {
      const bend = pot.twistFrom + ((pot.twistTo - pot.twistFrom) * (i + 1)) / BLOCK
      const y = (path[i + 1]! - bend * height) * COLS
      const next = lane.area(y)
      const e = i >= from && i < to ? (Math.abs(y - x) > 1e-6 ? (next - area) / (y - x) : lane.at(y)) * gain : 0
      env[i] = e
      if (e > top) top = e
      x = y
      area = next
    }
    pot.levels[slot] = env[BLOCK - 1]!
    return top
  }

  private collect(
    lane: Lane, a: number, b: number, from: number, to: number, slot: number, gain: number, whir: number,
  ): void {
    const forward = b >= a
    const travel = b - a
    const seconds = BLOCK / this.rate / Math.abs(travel)
    const loud = gain * (1 - whir)
    if (loud <= 0.001) return
    const first = forward ? Math.ceil(a) : Math.floor(a)
    const step = forward ? 1 : -1
    for (let c = first; forward ? c < b : c > b; c += step) {
      const j = c & (COLS - 1)
      const force = lane.fronts[j]!
      if (force === 0) continue
      const t = (c - a) / travel
      // The downbeat after the last turn no longer belongs to the fire that has just gone out.
      if (t < from - 1e-6 || (to < 1 && t >= to - 1e-6)) continue
      this.hits.add(t * BLOCK, force * loud, lane.tails[j]! * seconds, slot * 2003 + j)
    }
  }

  /** A scan climbs the wall: each tooth answers once with the loudest thing written on it. */
  private answer(pot: Pot, lane: Lane, k: number, slot: number, gain: number): number {
    const at = pot.v[k]! * SCAN_CLIMB
    const dt = BLOCK / this.rate
    const since = pot.echo - at
    if (since < -dt) return 0
    const force = lane.peak * gain * pot.echoForce
    if (since < 0) this.hits.add((-since / dt) * BLOCK, force * 0.8, 0.1, slot * 17 + 5)
    let top = 0
    const fall = Math.exp(-1 / (this.rate * 0.13))
    let e = since < 0 ? 0 : force * 0.7 * Math.exp(-since / 0.13)
    const start = since < 0 ? (-since / dt) * BLOCK : 0
    for (let i = 0; i < BLOCK; i++) {
      if (since < 0 && i >= start && e === 0) e = force * 0.7
      if (e < 1e-3) continue
      if (e > this.env[i]!) this.env[i] = e
      top = Math.max(top, e)
      e *= fall
    }
    pot.levels[slot] = Math.max(pot.levels[slot]!, e < 1e-3 ? 0 : e)
    return top
  }

  private feel(pot: Pot, base: number): void {
    const { felt, wheel } = pot
    for (let k = 0; k < pot.teeth; k++) {
      const x = (wheel.to - base - pot.twistTo * (pot.v[k]! - 0.5)) * COLS
      let high = 0
      for (let clay = 0; clay < CLAYS; clay++) {
        const lane = pot.lanes[clay * MAX_TEETH + k]
        if (lane && lane.peak > 0) high = Math.max(high, lane.at(x))
      }
      felt[k] = high * Math.min(2, pot.spec.gains[k] ?? 1)
    }
  }

  private seam(pot: Pot, at: number, force: number, tooth: number, seed: number): void {
    let hz = tooth
    while (hz < 2300) hz *= 2
    while (hz > 6400) hz /= 2
    const r = chance(seed, 1)
    pot.sparks.spawn(at, 0.055 * force * (0.5 + r), hz * (1 + 0.004 * chance(seed, 2)), 0.05 + 0.22 * r * r, SEAM, chance(seed, 3) * 1.4 - 0.7)
  }

  private knock(pot: Pot, v: number, force: number): void {
    const { height, girth, body } = pot.spec
    const deep = 190 / (height ** 0.7 * Math.max(0.2, girth))
    const ring = body === 0 ? 1.1 : body === 3 ? 0.16 : body === 4 ? 0.12 : 0.42
    pot.sparks.spawn(0, 0.42 * force, deep * (1 + 0.5 * v), ring, WALL, 0, body === 0 ? 0.6 : 1.6)
    pot.sparks.spawn(0, 0.12 * force, 1900 + 1500 * v, 0.02, TAP, 0)
  }

  /** After the fire: glaze contracting in the cold, one crack at a time, further and further apart. */
  private cool(pot: Pot): void {
    const { wheel } = pot
    if (wheel.burning || wheel.cooling <= 0) {
      pot.coolIn = 0.15
      pot.coolCount = 0
      return
    }
    pot.coolIn -= BLOCK / this.rate
    if (pot.coolIn > 0 || pot.teeth === 0) return
    const n = pot.coolCount++
    const seed = this.stage.seed * 131 + pot.id * 8191 + n * 37
    const c = wheel.cooling
    pot.coolIn = (0.07 + 1.5 * (1 - c) ** 1.6) * (0.35 + 1.5 * chance(seed, 1))
    let hz = pot.hz[Math.floor(pot.teeth * (0.45 + 0.55 * chance(seed, 2)))]!
    while (hz < 1500) hz *= 2
    while (hz > 5200) hz /= 2
    const r = chance(seed, 3)
    pot.sparks.spawn(
      chance(seed, 4) * (BLOCK - 1), (0.012 + 0.05 * r * r) * (0.35 + 0.65 * c), hz * (1 + 0.012 * (chance(seed, 5) - 0.5)),
      0.35 + 1.5 * chance(seed, 6) * (0.4 + pot.mood.wet), GLASS_LIKE, chance(seed, 7) * 1.6 - 0.8, 0.8,
    )
  }

  /** Where the vessel stands: left and right, near and far, and how much of it was poured away. */
  private place(pot: Pot): void {
    const { busL, busR, nextL, nextR, spec, mood } = pot
    let away = 0
    for (const link of this.stage.links) if (link.kind === 'water' && link.from === pot.id && this.pot(link.to)) away += link.amount
    const ease = this.air.blockEase(0.22)
    pot.around += (Number(pot.id === this.attended) - pot.around) * ease
    pot.veil += (Number(this.attended !== null && pot.id !== this.attended) - pot.veil) * ease
    // From inside, it is neither to one side nor far away.
    const pan = clamp(spec.x / 5.5, -1, 1) * 0.78 * (1 - pot.around)
    const far = clamp((2.5 - spec.z) / 11, 0, 1) * (1 - pot.around)
    const near = (1 - 0.5 * far) * (1 - BEHIND * pot.veil) * Math.max(0, 1 - away)
    const toL = near * Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2
    const toR = near * Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2
    const toSend = (0.05 + 0.85 * mood.wet ** 1.3) * (0.7 + 0.6 * far) * Math.max(0, 1 - away)
    const { sendL, sendR, mixL, mixR } = this
    const girth = pot.girthTo
    let gl = pot.gainL
    let gr = pot.gainR
    let gs = pot.send
    // Going under starts from where the vessel was heard last. Its water is cut already, and by its own place it would
    // come up once more before it goes.
    const under = (pot.sinking - 1) / pot.sinking
    const endL = pot.sinking > 0 ? gl * under : toL * girth
    const endR = pot.sinking > 0 ? gr * under : toR * girth
    const endS = pot.sinking > 0 ? gs * under : toSend * girth
    const sl = (endL - gl) / BLOCK
    const sr = (endR - gr) / BLOCK
    const ss = (endS - gs) / BLOCK
    let sum = 0
    let low = 0
    let high = 0
    let given = 0
    let { lpL, lpH, deepL, deepR, veilL, veilR } = pot
    const { veil } = pot
    const dull = 1 - Math.exp((-2 * Math.PI * DULL) / this.rate)
    for (let i = 0; i < BLOCK; i++) {
      gl += sl
      gr += sr
      gs += ss
      const l = busL[i]!
      const r = busR[i]!
      nextL[i] = l
      nextR[i] = r
      veilL += (l - veilL) * dull
      veilR += (r - veilR) * dull
      const throughL = l + (veilL - l) * veil
      const throughR = r + (veilR - r) * veil
      const heardL = throughL * gl
      const heardR = throughR * gr
      mixL[i]! += heardL
      mixR[i]! += heardR
      deepL += (heardL - deepL) * 0.022
      deepR += (heardR - deepR) * 0.022
      given += (heardL - deepL) * (heardL - deepL) + (heardR - deepR) * (heardR - deepR)
      sendL[i]! += (throughL * 0.8 + throughR * 0.2) * gs
      sendR[i]! += (throughR * 0.8 + throughL * 0.2) * gs
      const m = (l + r) * 0.5
      lpL += (m - lpL) * 0.022
      lpH += (m - lpH) * 0.26
      sum += m * m
      low += lpL * lpL
      high += (m - lpH) * (m - lpH)
    }
    pot.gainL = endL
    pot.gainR = endR
    pot.veilL = veilL
    pot.veilR = veilR
    pot.send = endS
    pot.lpL = lpL
    pot.lpH = lpH
    pot.deepL = deepL
    pot.deepR = deepR
    pot.given += given
    const meter = (was: number, power: number, gain: number): number => {
      const now = Math.min(1, Math.sqrt(power / BLOCK) * gain)
      return now > was ? was + (now - was) * 0.35 : was * 0.991
    }
    pot.level = meter(pot.level, sum, 2.6)
    pot.low = meter(pot.low, low, 3)
    pot.mid = meter(pot.mid, Math.max(0, sum - low - high), 3.4)
    pot.high = meter(pot.high, high, 7)
    const loud = Math.min(1, Math.sqrt(sum / BLOCK) * 3.2)
    pot.breath += (loud - pot.breath) * this.air.blockEase(loud > pot.breath ? 0.006 : 0.17)
  }
}

export type { PotSpec }
