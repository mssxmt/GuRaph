import { COLS, COMB_ANGLE, type ClayId, ROWS, type Vessel, type Workshop } from '../core/contract.ts'
import { columnAt } from '../core/geometry.ts'
import { clamp, turnDelta } from '../core/math.ts'
import { FOOT_HZ, type Teeth, nearestTooth, octaves, teethOf } from '../core/pitch.ts'
import { PitchEar } from './pitch.ts'

/** Samples handed over at a time. Everything here advances in steps of this. */
export const CHUNK = 512

/** One moment of a voice. */
export interface Breath {
  /** The core of the voice has a pitch; for breath and consonants it is where their noise lies. */
  hz: number
  voiced: boolean
  /** 0 … 1, compared to the loudest this voice has been. */
  loud: number
}

/** The same, before anybody has looked at what came before it and after it. */
interface Moment {
  /** 0 when it has no pitch. */
  hz: number
  /** Where its noise lies, if it is noise. */
  tone: number
  /** Certainly not a voice. */
  hisses: boolean
  /** 0 while nobody says anything. */
  loud: number
}

/** Sure enough of a pitch to begin with one, and to stay with it. */
const [BEGIN, STAY] = [0.66, 0.5]
/** Seconds in which the memory of the loudest moment fades by half, and in which the room may get twice as loud. */
const [FORGET, SETTLE] = [25, 5]
/** A microphone hears less than this in a quiet room, and more when somebody speaks to it. */
const [HUSH, SPEAKING] = [0.0022, 0.012]
/** How many times as loud as the room somebody has to be. */
const ABOVE = 3.5
/** Moments spent on getting to know the room. */
const HELLO = 24
/** Moments on either side that have a say in what a moment was. The wall comes around so much later that waiting costs nothing. */
const AROUND = 5
/** A pitch that lasts fewer moments than this was noise that happened to repeat itself. */
const RUN = 3
/** Consonants lie above so many Hz and never resemble themselves as much as this. The rest is a voice setting in, or somebody blowing. */
const HISS = { tone: 1500, sure: 0.45 }
/** Noise fainter than this, compared to the voice, is only the end of a note. */
const FAINT = 0.08

/** Listens to a microphone, piece by piece. */
export class Throat {
  /** Seconds between the newest sample and the moment `hear` tells about. */
  readonly late: number
  private readonly ear: PitchEar
  private readonly rate: number
  private readonly past: Float32Array
  private readonly moments: Moment[] = []
  private readonly first: number[] = []
  private hz = 0
  private top = SPEAKING
  private room = 0

  constructor(rate: number) {
    this.rate = rate
    this.ear = new PitchEar(rate)
    this.past = new Float32Array(this.ear.n)
    this.late = (this.ear.n / 2 + AROUND * CHUNK) / rate
  }

  /** Null while nobody says anything. */
  hear(chunk: Float32Array): Breath | null {
    const { moments } = this
    moments.push(this.listen(chunk))
    if (moments.length <= 2 * AROUND) return null
    if (moments.length > 2 * AROUND + 1) moments.shift()
    return judge(moments)
  }

  private listen(chunk: Float32Array): Moment {
    const { past, rate } = this
    const n = past.length
    past.copyWithin(0, chunk.length)
    past.set(chunk, n - chunk.length)
    // How loud it is right in the middle. The whole window would let every syllable swell and fade.
    let [power, before, crossings] = [0, 0, 0]
    for (let i = (n - CHUNK) / 2; i < (n + CHUNK) / 2; i++) {
      const x = past[i]!
      power += x * x
      if (x * before < 0) crossings++
      before = x
    }
    const loud = Math.sqrt(power / CHUNK)
    // Noise crosses zero twice per wave of the pitch it hovers about. That is all the wind needs to know.
    const tone = Math.max(300, (crossings * rate) / (2 * CHUNK))
    if (!this.knows(loud, chunk.length / rate) || loud < Math.max(HUSH, ABOVE * this.room)) {
      this.hz = 0
      return { hz: 0, tone, hisses: false, loud: 0 }
    }
    const { hz, sure } = this.ear.hear(past, 0, this.hz)
    this.hz = sure > (this.hz > 0 ? STAY : BEGIN) ? hz : 0
    // Only what has a pitch counts. A click beside the microphone would make the voice look small for a minute.
    this.top = Math.max(SPEAKING, this.hz > 0 ? loud : 0, this.top * 0.5 ** (chunk.length / rate / FORGET))
    return { hz: this.hz, tone, hisses: this.hz === 0 && tone > HISS.tone && sure < HISS.sure, loud: Math.min(1, loud / this.top) }
  }

  /** How loud the room is by itself. False as long as that is not known. */
  private knows(loud: number, seconds: number): boolean {
    if (this.room > 0) {
      this.room = clamp(loud, 0.2 * HUSH / ABOVE, this.room * 2 ** (seconds / SETTLE))
      return true
    }
    // A microphone that is just being opened hands over nothing at all for a while.
    if (loud > 1e-7) this.first.push(loud)
    // Somebody may be singing already. Then this is the best guess there is: no room hums louder.
    if (this.first.length >= HELLO) this.room = Math.min(0.01, this.first.toSorted((a, b) => a - b)[HELLO >> 2]!)
    return false
  }
}

/** What the moment in the middle was. */
function judge(moments: readonly Moment[]): Breath | null {
  const at = (d: number): Moment | undefined => moments[AROUND + d]
  const isSung = (d: number): boolean => {
    if (!at(d)?.hz) return false
    let [a, b] = [d, d]
    while (at(a - 1)?.hz) a--
    while (at(b + 1)?.hz) b++
    return b - a + 1 >= RUN
  }
  const isMurmur = (m: Moment | undefined): boolean => m !== undefined && m.loud > 0 && m.hz === 0 && !m.hisses
  const now = at(0)!
  if (isSung(0)) {
    // A moment is hardly longer than one wave of a deep voice, so its loudness flickers.
    const near = [at(-1)!, now, at(1)!].filter((m) => m.hz > 0)
    return { hz: middle(near.map((m) => m.hz)), voiced: true, loud: near.reduce((sum, m) => sum + m.loud, 0) / near.length }
  }

  // Too short to be heard as a pause: the ear lost the pitch for a moment, not the voice.
  const [a, b] = [isSung(-1) ? 1 : 2, isSung(1) ? 1 : 2]
  if (a + b <= RUN && isSung(-a) && isSung(b)) {
    const [last, next] = [at(-a)!, at(b)!]
    if (Math.abs(Math.log2(last.hz / next.hz)) < 1 / 4)
      return { hz: last.hz * (next.hz / last.hz) ** (a / (a + b)), voiced: true, loud: Math.max(now.loud, Math.min(last.loud, next.loud)) }
  }
  if (now.loud === 0 || (now.hisses && now.loud < FAINT)) return null
  // While a voice sets in, or dies away, there is not enough of it in the window to be sure.
  if (isMurmur(now))
    for (const way of [1, -1]) {
      let d = way
      while (Math.abs(d) < RUN && isMurmur(at(d))) d += way
      if (isSung(d)) return { hz: at(d)!.hz, voiced: true, loud: now.loud }
    }
  const around = moments.slice(AROUND - 2, AROUND + 3)
  const hissing = around.filter((m) => m.hisses)
  // Blowing is as low as the beginning of a voice, but it lasts.
  if (hissing.length === 0 && !moments.every(isMurmur)) return null
  const noise = hissing.length > 0 ? hissing : around
  return { hz: Math.min(6000, Math.exp(noise.reduce((sum, m) => sum + Math.log(m.tone), 0) / noise.length)), voiced: false, loud: now.loud }
}

const middle = (x: number[]): number => x.toSorted((a, b) => a - b)[x.length >> 1]!

const [GLASS, JADE, SMOKE] = [0, 1, 4] as const satisfies readonly ClayId[]
/** Seconds. The choir takes longer than this to come in; what is shorter is struck like a bell. */
const BRIEF = 0.3
/** Seconds of the splinter of glass where the voice sets in. */
const TIP = 0.06
/** Of the way from a tooth to the pitch, how much is drawn. All of it would trill between two teeth with every tremble. */
const PULL = 0.4
/** Octaves within one moment. More than this is a new note: a line between the two would brush every tooth on the way. */
const LEAP = 0.2
/** Turns within one moment. More than this and the wheel has been set to another place. */
const JUMP = 0.2

interface Place {
  u: number
  v: number
}
interface Line extends Place {
  clay: ClayId
  hz: number
  tooth: number
  /** Seconds since it began. */
  long: number
  /** Loudest it has been. */
  most: number
  /** The way it has taken, for as long as it could still turn out to be a bell. */
  way: { from: Place; to: Place }[]
}

/** Writes a voice on a wall that moves past. */
export class Stylus {
  /** Whether anything has been written at all. */
  wrote = false
  private readonly workshop: Workshop
  private readonly id: number
  private line: Line | null = null

  constructor(workshop: Workshop, id: number) {
    this.workshop = workshop
    this.id = id
  }

  /** `phase` is where the wheel stood when it was sung. Returns what is on the wall there now, or null when nothing was. */
  write(breath: Breath | null, phase: number, seconds: number): { v: number; high: number; clay: ClayId } | null {
    const pot = this.workshop.vessel(this.id)
    if (!pot || !breath) {
      this.lift()
      return null
    }
    const { voiced, loud, hz } = breath
    const clay = voiced ? JADE : SMOKE
    if (this.line && (this.line.clay !== clay || Math.abs(Math.log2(hz / this.line.hz)) > LEAP)) this.lift()
    const [v, tooth] = voiced ? this.sungAt(pot, hz) : [clamp(heightOf(pot, hz), 0.02, 0.97), -1]
    const at = { u: columnAt(COMB_ANGLE, v, pot.twist, phase), v }
    if (this.line && Math.abs(turnDelta(this.line.u, at.u)) > JUMP) this.lift()
    // The choir is thinner on high notes, and wind grows with more than the square of the mark.
    const high = voiced ? clamp(0.92 * (loud * Math.sqrt(Math.max(1, hz / 220))) ** 0.6, 0.18, 1) : clamp(0.95 * loud ** 0.48, 0.2, 0.9)
    const line = (this.line ??= { ...at, clay, hz, tooth, long: 0, most: 0, way: [] })
    const from = { u: line.u, v: line.v }
    this.lay(clay, from, at, high)
    if (voiced && line.long < TIP) this.lay(GLASS, from, at, 0.6 * high * (1 - line.long / TIP))
    if (voiced && line.long < BRIEF) line.way.push({ from, to: at })
    Object.assign(line, at, { hz, tooth, long: line.long + seconds, most: Math.max(line.most, high) })
    return { v, high, clay }
  }

  /** Ends the line. */
  lift(): void {
    const { line } = this
    this.line = null
    if (line?.clay === JADE && line.long <= BRIEF) for (const { from, to } of line.way) this.lay(GLASS, from, to, 0.9 * line.most)
  }

  private lay(clay: ClayId, from: Place, to: Place, high: number): void {
    if (high < 0.05) return
    this.wrote = true
    // It dies away within a few columns: anything longer would reach the comb before the wall has gone around.
    this.workshop.lay(this.id, clay, from, to, { amount: high, width: 4 / COLS, tail: 1, height: 3 / ROWS })
  }

  /** Height of the pitch and the tooth it belongs to. */
  private sungAt(pot: Vessel, hz: number): [v: number, tooth: number] {
    const v = withinReach(pot, heightOf(pot, hz))
    const teeth = teethOf(pot, this.workshop.world)
    if (teeth.n === 0) return [v, -1]
    const tooth = stayAt(teeth, this.line?.tooth ?? -1, v)
    const near = teeth.v[tooth]!
    return [near + PULL * clamp(v - near, -3 / ROWS, 3 / ROWS), tooth]
  }
}

export const heightOf = ({ height, shift }: Pick<Vessel, 'height' | 'shift'>, hz: number): number => (Math.log2(hz / FOOT_HZ) - shift / 12) / octaves(height)

/** What the wall does not reach is written an octave higher or lower. */
export function withinReach({ height }: Pick<Vessel, 'height'>, v: number): number {
  const octave = 1 / octaves(height)
  return v > 1 ? v - Math.ceil((v - 1) / octave) * octave : v < 0 ? v + Math.ceil(-v / octave) * octave : v
}

/** The nearest tooth, but the last one as long as the pitch has not clearly left it. */
function stayAt(teeth: Teeth, last: number, v: number): number {
  const near = nearestTooth(teeth, v)
  if (last < 0 || last >= teeth.n || Math.abs(near - last) !== 1) return near
  const [a, b] = [teeth.v[last]!, teeth.v[near]!]
  return Math.abs(v - a) < 0.62 * Math.abs(b - a) ? last : near
}
