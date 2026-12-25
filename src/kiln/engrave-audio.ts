import { COLS, type ClayId, PROFILE_N, ROWS, type ScaleId } from '../core/contract.ts'
import { clamp, lerp, smoothstep } from '../core/math.ts'
import { FOOT_HZ, type Teeth, girthGainAt, nearestTooth, octaves, scaleSpec, teethOf } from '../core/pitch.ts'
import { LIMITS } from '../core/workshop.ts'
import {
  HOP, LASTS, type Looks, type Onset, STRIKES, VOWELS, type Voice, look, onsetsOf, separate, speechOf, voicesOf,
} from './listen.ts'
import type { Relief, Tuning, Wall } from './engrave.ts'

export interface Sound {
  left: Float32Array
  right: Float32Array | null
  rate: number
}

/** A vessel without marks also gets a belly where the sound is strong, and a room without any the scale of its notes. */
export interface Engraving extends Relief {
  beats: number
  /** Where in the sound the wall begins, and how many of its seconds go once around. */
  from: number
  seconds: number
  /** The sound was longer than the longest loop. */
  cut: boolean
}

const [GLASS, JADE, OBSIDIAN, SMOKE] = [0, 1, 3, 4] as const satisfies readonly ClayId[]

/** How far the sound may be stretched so that it closes into a loop. */
const GIVE = 0.125

/**
 * Writes a sound on a wall so that the wall, played by the comb, makes the same gestures. A picture of the spectrum
 * pressed into the clay was tried first: with every cell filled there is only a cloud. So what is written are notes,
 * strokes and gusts, few of them, each in the clay that can say it.
 */
export function engraveSound(sound: Sound, wall: Wall, note: (share: number) => void = () => {}): Engraving | null {
  const { rate } = sound
  const mono = sound.right ? sound.left.map((l, i) => (l + sound.right![i]!) / 2) : sound.left
  const part = trim(mono, rate)
  if (!part) return null
  const tempo = wall.open ? tempoOf(onsetsOf(mono.slice(0, Math.round(LISTENING * rate)), rate), part.from, mono.length / rate) : null
  const { beats, turn, cut } = fit(part, mono.length / rate, { ...wall, ...tempo })
  const x = mono.slice(Math.round(part.from * rate), Math.round(Math.min(part.to, part.from + turn) * rate))
  const { notes, strokes, gusts, spoken } = gesturesOf(x, rate, note)
  if (notes.length + strokes.length + gusts.length === 0) return null

  // Whoever speaks keeps no time, however well the syllables may seem to fall.
  if (tempo && spoken) return engraveSound(sound, { ...wall, open: false }, note)
  // Speech passes through every pitch there is. A room with all twelve would be faithful to it and of no use to anything else.
  const tuning = (wall.open && !spoken && tuningOf(notes)) || undefined
  const profile = wall.vessel && !wall.vessel.bare ? undefined : silhouette(x, rate, wall)
  const board = new Board({ ...wall, ...tuning }, turn, HOP / rate, Float32Array.from(profile ?? wall.vessel!.profile))
  board.write(notes, strokes, gusts)
  note(1)
  return { beats, from: part.from, seconds: turn, planes: board.planes(), profile, body: board.most(), cut, tuning, tempo: tempo?.bpm }
}

export interface Gestures {
  notes: Note[]
  strokes: Stroke[]
  gusts: Gust[]
  /** Somebody is speaking, and nothing else. */
  spoken: boolean
}

/** What happens in a sound, told in the three ways a wall can tell it. */
export function gesturesOf(x: Float32Array, rate: number, note: (share: number) => void = () => {}): Gestures {
  const onsets = onsetsOf(x, rate)
  note(0.15)
  const short = look(x, 2048, HOP, Math.floor((16000 * 2048) / rate))
  const kinds = separate(short)
  note(0.4)
  const speech = speechOf(x, rate, short)
  const tones = speech ?? voicesOf(x, rate).filter((v) => isTone(v, short, kinds, rate))
  note(0.85)
  for (const v of tones) gather(v, short, kinds, rate, speech === null)
  const sung = tones.map((v) => notesOf(v, onsets, x, rate))
  const notes = withoutEchoes(sung.flatMap((s) => s.notes))
  // A mouth has no drum in it. Its consonants are breath, however short.
  if (speech) return { notes, strokes: [], gusts: gustsOf(rate, short, kinds, onsets, CONSONANT), spoken: true }
  const strokes = strokesOf(x, rate, short, kinds, onsets, notes, sung.flatMap((s) => s.strokes))
  return { notes, strokes, gusts: gustsOf(rate, short, kinds, onsets, GUST), spoken: false }
}

// ---------------------------------------------------------------------------------------------------------------------
// How much of it, and how long
// ---------------------------------------------------------------------------------------------------------------------

/** Without the silence before and after. Null when there is nothing else. */
function trim(x: Float32Array, rate: number): { from: number; to: number } | null {
  const block = Math.round(rate * 0.004)
  const levels = Array.from({ length: Math.ceil(x.length / block) }, (_, b) => {
    let sum = 0
    for (const v of x.subarray(b * block, (b + 1) * block)) sum += v * v
    return Math.sqrt(sum / block)
  })
  const loudest = levels.reduce((a, b) => Math.max(a, b), 0)
  if (loudest < 1e-3) return null
  const least = Math.max(3e-4, loudest * 0.006)
  const first = levels.findIndex((l) => l > least)
  const last = levels.findLastIndex((l) => l > least)
  return { from: (first * block) / rate, to: Math.min(x.length, (last + 1) * block) / rate }
}

/** Eights and fours go with everything else in the room; five or seven only if it really is five or seven. */
const oddness = (beats: number): number => (beats % 8 === 0 ? 0 : beats % 4 === 0 ? 0.15 : beats % 2 === 0 || beats % 3 === 0 ? 0.5 : 0.8)

/** The number of beats, and the seconds of the sound that go once around. */
function fit(part: { from: number; to: number }, whole: number, wall: Wall): { beats: number; turn: number; cut: boolean } {
  const beat = 60 / wall.bpm
  const long = part.to - part.from
  if (wall.vessel && !wall.vessel.bare) {
    const { beats } = wall.vessel
    return { beats, turn: beats * beat, cut: long > 1.02 * beats * beat }
  }
  const most = LIMITS.beats[1]
  // The rest at the end of a loop belongs to its rhythm.
  const isLoop = part.from < 0.05 && whole > 0.95 * beat && Math.abs(whole / beat - Math.round(whole / beat)) < 0.02
  const wanted = (isLoop ? whole : long) / beat
  if (wanted > most * (1 + GIVE)) return { beats: most, turn: most * beat, cut: true }
  const cost = (beats: number): number => Math.abs(Math.log(beats / wanted)) / GIVE + oddness(beats)
  const near = Array.from({ length: most }, (_, i) => i + 1).filter((b) => Math.abs(b / wanted - 1) <= GIVE)
  if (near.length > 0) return { beats: near.reduce((a, b) => (cost(b) < cost(a) ? b : a)), turn: wanted * beat, cut: false }
  const beats = clamp(Math.ceil(wanted), 1, most)
  return { beats, turn: beats * beat, cut: false }
}

/** Seconds of a sound in which its tempo is looked for. */
const LISTENING = 40
/** Beats a minute that are counted as beats; the pulse people agree on lies in the middle. */
const [SLOWEST, FASTEST, COMMON] = [62, 185, 110] as const
/** How far from the grid its strokes may lie on average, in sixteenths. Strokes at random lie a quarter away. */
const LOOSE = 0.1

/**
 * The tempo of a sound that keeps one. A loop is taken at its word: its length is whole beats, and only how many has to
 * be found. The usual way, a peak in the autocorrelation, is a percent or two off, which after four bars is a sixteenth.
 */
export function tempoOf(onsets: readonly Onset[], from: number, whole: number): { bpm: number } | null {
  if (onsets.length < 4) return null
  const most = LIMITS.beats[1]
  const force = onsets.reduce((sum, o) => sum + o.force, 0)
  const judge = (bpm: number, start: number): number => {
    const beat = 60 / bpm
    let [off, on] = [0, 0]
    for (const { at, force } of onsets) {
      const place = (at - start) / beat
      off += force * Math.abs(4 * place - Math.round(4 * place))
      if (Math.abs(place - Math.round(place)) < 0.1) on += force
    }
    if (off / force > LOOSE) return 0
    return (1 - (5 * off) / force) * (0.5 + on / force) * Math.exp(-(Math.log2(bpm / COMMON) ** 2) / 0.6)
  }
  let best: { bpm: number } | null = null
  let least = 0
  const consider = (bpm: number, start: number, weight: number): void => {
    if (bpm < SLOWEST || bpm > FASTEST) return
    const score = weight * judge(bpm, start)
    if (score > least) [least, best] = [score, { bpm }]
  }
  if (from < 0.05) for (let beats = 1; beats <= most; beats++) consider((60 * beats) / whole, 0, 1 - 0.5 * oddness(beats))
  if (best || onsets.length < 12) return best
  // Finer than what would carry the last stroke a quarter of a sixteenth away.
  const fine = 1 + 1 / (16 * (FASTEST / 60) * (onsets.at(-1)!.at - onsets[0]!.at))
  for (let bpm: number = SLOWEST; bpm <= FASTEST; bpm *= fine) consider(bpm, onsets[0]!.at, 1)
  return best
}

/** Those that agree with instruments. */
const SCALES_AT_HAND = ['ritsu', 'hirajoshi', 'miyako', 'ryukyu', 'dorian', 'whole', 'chromatic'] as const satisfies readonly ScaleId[]
/** With twelve degrees nothing is ever wrong. A scale that does with fewer says more, so each of them costs this many semitones. */
const DEGREE = 0.012

/** The scale from which the notes are least far away. Null when there are none. */
export function tuningOf(notes: readonly Note[]): Tuning | null {
  /** How long and how loud every pitch class is heard, in steps of ten cents. */
  const heard = new Float64Array(120)
  for (const n of notes) n.hz.forEach((hz, i) => (heard[(Math.round(120 * Math.log2(hz / FOOT_HZ)) + 1200) % 120]! += n.loud[i]!))
  const all = heard.reduce((a, b) => a + b, 0)
  if (all === 0) return null
  let best: Tuning | null = null
  let least = Infinity
  for (const scale of SCALES_AT_HAND) {
    const { cents } = scaleSpec(scale)
    for (let root = 0; root < 12; root++) {
      let cost = DEGREE * cents.length
      for (let i = 0; i < 120; i++) {
        if (heard[i] === 0) continue
        const away = cents.reduce((m, c) => {
          const d = Math.abs(i / 10 - c / 100 - root) % 12
          return Math.min(m, d, 12 - d)
        }, Infinity)
        cost += (Math.min(1, away) * heard[i]!) / all
      }
      if (cost < least - 1e-9) {
        least = cost
        best = { scale, root }
      }
    }
  }
  return best
}

// ---------------------------------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------------------------------

export interface Note {
  /** Seconds. */
  from: number
  to: number
  /** Seconds of the first value below; they are HOP apart. */
  begins: number
  hz: number[]
  loud: number[]
  /** It is there at once instead of growing. */
  struck: boolean
  clay: ClayId
}

/** Beginnings further than this from an edge have nothing to do with it. */
const NEAR = 0.065
/** A mark shorter than this cannot make a singer sing. */
const BRIEF = 0.3
/** Glass rings on for a second or two. Whatever has lost half of itself this many seconds later is wood or skin. */
const DRY = 0.08

/** In a hiss, too, some peak always leads on to the next one. Only a tone is a line there. */
function isTone(voice: Voice, looks: Looks, kinds: Uint8Array, rate: number): boolean {
  let lasting = 0
  voice.hz.forEach((hz, i) => {
    const k = Math.round((hz * looks.n) / rate)
    const at = Math.min(looks.frames - 1, voice.from + i) * looks.bins + k
    if (kinds[at] === LASTS || kinds[at - 1] === LASTS || kinds[at + 1] === LASTS) lasting++
  })
  return lasting > 0.55 * voice.hz.length
}

/** What a throat can sing. */
const THROAT = [70, 600] as const

/**
 * The overtones of somebody who speaks move too fast to be lines. They look like noise, but noise that keeps to the
 * multiples of one pitch: it is given back to the voice it comes from, and counted if it has not been.
 */
function gather(voice: Voice, { frames, bins, data, n }: Looks, kinds: Uint8Array, rate: number, counted: boolean): void {
  voice.hz.forEach((hz, i) => {
    const f = voice.from + i
    if (hz < THROAT[0] || hz > THROAT[1] || f >= frames) return
    const step = (hz * n) / rate
    const last = Math.min(bins, (VOWELS * n) / rate)
    let [near, all, loose] = [0, 0, 0]
    const isNear = (k: number): boolean => Math.abs(k / step - Math.round(k / step)) < 0.22
    for (let k = Math.ceil(1.5 * step); k < last; k++) {
      const p = data[f * bins + k]! ** 2
      all += p
      if (isNear(k)) near += p
      if (kinds[f * bins + k] !== LASTS) loose += p
    }
    // Nothing but chance would put 44 % there.
    if (near < 0.6 * all) return
    if (counted) voice.loud[i] = Math.sqrt(voice.loud[i]! ** 2 + (2 * loose) / 3)
    for (let k = Math.ceil(0.5 * step); k < last; k++) kinds[f * bins + k] = LASTS
  })
}

/** A bell goes on ringing by itself. The rests of its sound that turn up later are not new notes. */
const withoutEchoes = (notes: readonly Note[]): Note[] => notes.filter((n) => n.struck || !notes.some((bell) =>
  bell !== n && bell.clay === GLASS && bell.from < n.from && n.from - bell.to < 1 && Math.abs(Math.log2(bell.hz.at(-1)! / n.hz[0]!)) < 1 / 24
  && n.loud[0]! < bell.loud[0]!))

/**
 * One pitch may be struck again and again: every stroke is a note. The window blurs their edges, the onsets know better.
 */
function notesOf(voice: Voice, onsets: readonly Onset[], x: Float32Array, rate: number): { notes: Note[]; strokes: Stroke[] } {
  const hop = HOP / rate
  const middle = voice.hz.toSorted((a, b) => a - b)[voice.hz.length >> 1]!
  const { blur } = voice
  // At the true edge of a note half of it is still inside the window.
  const clear = voice.loud.map((l, i) => l >= 0.5 * Math.max(...voice.loud.slice(Math.max(0, i - blur), i + blur + 1)))
  const notes: Note[] = []
  const strokes: Stroke[] = []
  for (let i = 0; i < clear.length; i++) {
    if (!clear[i]) continue
    let end = i
    while (end + 1 < clear.length && (clear[end + 1] || clear[end + 2])) end++
    const cuts = [(voice.from + i) * hop]
    const last = (voice.from + end) * hop
    const pitchAt = (t: number): number => voice.hz[clamp(Math.round(t / hop) - voice.from, i, end)]!
    const rises = (at: number): number => {
      const hz = pitchAt(at + 0.02)
      return toneAt(x, rate, hz, at + 0.024) / (toneAt(x, rate, hz, at - 0.024) + 1e-6)
    }
    const near = onsets.filter((o) => Math.abs(o.at - cuts[0]!) < NEAR).toSorted((a, b) => Math.abs(a.at - cuts[0]!) - Math.abs(b.at - cuts[0]!))[0]
    let struck = false
    if (near && rises(near.at) > 1.8) {
      cuts[0] = near.at
      struck = true
    }
    for (const o of onsets) if (o.at > cuts[0]! + NEAR && o.at < last - 0.03 && rises(o.at) > 1.35) cuts.push(o.at)
    cuts.push(last + hop / 2)
    for (let c = 0; c + 1 < cuts.length; c++) {
      const [from, to] = [cuts[c]!, cuts[c + 1]!]
      if (struck || c > 0) {
        const hz = pitchAt(from + 0.05)
        const n = hz < 100 ? 4096 : 2048
        const [now, later] = [0, DRY].map((t) => toneAt(x, rate, hz, from + 0.6 * (n / rate) + t, n)) as [number, number]
        if (later < 0.45 * now) {
          strokes.push({ at: from, hz, loud: now / Math.SQRT2, dies: DRY / Math.log(now / (later + 1e-9)) })
          continue
        }
      }
      if (to - from < (middle < 150 ? 0.16 : 0.045)) continue
      const a = clamp(Math.floor(from / hop) - voice.from, 0, voice.hz.length - 1)
      const b = clamp(Math.ceil(to / hop) - voice.from, a, voice.hz.length - 1)
      const hz = voice.hz.slice(a, b + 1)
      const loud = voice.loud.slice(a, b + 1)
      const isStruck = struck || c > 0
      const top = Math.max(...loud.slice(0, 2 * blur + 3))
      if (isStruck) {
        const steady = Math.min(hz.length - 1, blur + 1)
        for (let k = 0; k <= Math.min(loud.length - 1, blur + 1); k++) loud[k] = top
        for (let k = 0; k < steady; k++) hz[k] = hz[steady]!
      }
      const dies = loud[Math.floor(0.6 * (loud.length - 1))]! < 0.6 * top
      notes.push({ from, to, begins: (voice.from + a) * hop, hz, loud, struck: isStruck, clay: isStruck && (dies || to - from < BRIEF) ? GLASS : JADE })
    }
    i = end
  }
  return { notes, strokes }
}

/** Amplitude of one pitch at one moment. */
function toneAt(x: Float32Array, rate: number, hz: number, at: number, n = 2048): number {
  const from = Math.round(at * rate) - n / 2
  const w = (2 * Math.PI * hz) / rate
  let [re, im] = [0, 0]
  for (let i = Math.max(0, -from); i < n && from + i < x.length; i++) {
    const v = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
    re += v * Math.cos(w * i)
    im += v * Math.sin(w * i)
  }
  return (4 * Math.hypot(re, im)) / n
}

// ---------------------------------------------------------------------------------------------------------------------
// Strokes
// ---------------------------------------------------------------------------------------------------------------------

export interface Stroke {
  at: number
  hz: number
  /** Root mean square of its first moments. */
  loud: number
  /** Seconds until a third of it is left. */
  dies: number
}

/** Skins, wood, metal. */
const DRUMS = [{ from: 30, to: 150 }, { from: 150, to: 2200 }, { from: 2200, to: 16000 }] as const
const STRUCK = 0.055

/** Longer than this and it is not a stroke but the beginning of something. */
const LONGEST = 0.17

/** `toned` are the strokes with a pitch that were found among the voices: shells of drums, wood, kicks. */
function strokesOf(
  x: Float32Array, rate: number, looks: Looks, kinds: Uint8Array, onsets: readonly Onset[], notes: readonly Note[], toned: readonly Stroke[],
): Stroke[] {
  const hop = HOP / rate
  const { bins, data, n } = looks
  const edges = DRUMS.map(({ from, to }) => [Math.max(1, Math.round((from * n) / rate)), Math.min(bins, Math.round((to * n) / rate))] as const)
  const powerIn = (f: number, band: number, counts: (kind: number) => boolean): number => {
    if (f < 0 || f >= looks.frames) return 0
    let sum = 0
    for (let k = edges[band]![0]; k < edges[band]![1]; k++) {
      const i = f * bins + k
      if (counts(kinds[i]!)) sum += data[i]! ** 2
    }
    return sum / 3
  }
  const any = (): boolean => true
  const strikes = (kind: number): boolean => kind === STRIKES
  const passes = (kind: number): boolean => kind !== LASTS
  const found = onsets.flatMap((o, i) => {
    const next = onsets[i + 1]?.at ?? Infinity
    const f0 = Math.round(o.at / hop)
    const f1 = Math.max(f0 + 1, Math.round(Math.min(o.at + STRUCK, next) / hop))
    const begun = notes.filter((m) => Math.abs(m.from - o.at) < 0.02 && m.struck)
    const pitched = toned.filter((s) => Math.abs(s.at - o.at) < 0.02)
    return DRUMS.map(({ from, to }, band) => {
      const shell = pitched.filter((s) => s.hz >= from && s.hz < to).toSorted((a, b) => b.loud - a.loud)[0]
      let best = f0
      let power = 0
      for (let f = f0; f <= f1; f++) {
        // Down there one window holds a wave or two and cannot tell a stroke from a tone: what is new is what counts.
        const p = band === 0 ? powerIn(f, 0, any) - powerIn(f0 - 3, 0, any) : powerIn(f, band, strikes)
        if (p > power) {
          power = p
          best = f
        }
      }
      if (band === 0) for (const m of begun) if (m.hz[0]! >= from && m.hz[0]! < to) power -= (m.loud[0]! ** 2) / 2
      const known = begun.reduce((sum, m) => sum + (m.loud[0]! ** 2) / 2, 0)
      const loud = Math.sqrt(Math.max(0, power))
      // Where most of it lasts, a voice has begun and nothing was struck.
      if (!shell && band > 0 && power < 0.4 * powerIn(best, band, any)) return { at: o.at, band, loud: 0, hz: 0, dies: 0 }
      let dies = 0.008
      const top = powerIn(best, band, passes)
      for (let f = best; f < Math.min(looks.frames, next / hop, best + 40) && powerIn(f, band, passes) > 0.14 * top; f++) dies = (f - best + 0.5) * hop
      const stroke = { at: o.at, band, loud, hz: band === 0 ? deepest(x, rate, o.at) : centre(looks, kinds, best, edges[band]!, rate), dies }
      // A drum is its shell and its skin; the shell knows the pitch.
      if (shell && shell.loud > 0.25 * loud) return { ...stroke, hz: shell.hz, loud: Math.max(loud, shell.loud), dies: Math.min(shell.dies, Math.max(dies, 0.6 * shell.dies)) }
      // The knock at the beginning of a note belongs to the note.
      if (loud < 0.6 * Math.sqrt(known) || dies > LONGEST) return { ...stroke, loud: 0 }
      return stroke
    })
  })
  // Low shells rattle by themselves: what they bring along need not be written a second time as metal.
  for (const s of found) {
    const shell = s.band === 2 && found.find((o) => o.at === s.at && o.band === 1)
    if (shell && shell.hz < 420) s.loud = Math.sqrt(Math.max(0, s.loud ** 2 - (0.9 * shell.loud) ** 2))
  }
  // Weighed by what it takes to play it: a cymbal is heard through a drum that has twenty times its power.
  const weight = (s: Stroke): number => s.loud / VOICES.obsidian(s.hz)
  const heaviest = Math.max(...found.map(weight), 1e-9)
  return found.filter((s) => {
    const same = found.filter((o) => o.at === s.at)
    // On its way down the skin of a kick passes through everything above it.
    if (s.band === 1 && s.hz < 350 && same[0]!.loud > 0.7 * s.loud) return false
    // Every drum clicks a little and hums a little; only what makes it that drum is written.
    return weight(s) > 0.06 * heaviest && s.loud > [0.5, 0.3, 0.22][s.band]! * Math.max(...same.map((o) => o.loud))
  })
}

function deepest(x: Float32Array, rate: number, at: number): number {
  let best = 50
  let most = 0
  for (let hz = 36; hz < 150; hz *= 2 ** (1 / 8)) {
    const a = toneAt(x, rate, hz, at + 0.05, 4096)
    if (a > most) {
      most = a
      best = hz
    }
  }
  return best
}

function centre({ bins, data, n }: Looks, kinds: Uint8Array, f: number, [k0, k1]: readonly [number, number], rate: number): number {
  let [sum, weight] = [0, 0]
  for (let k = k0; k < k1; k++) {
    if (kinds[f * bins + k] !== STRIKES) continue
    // By amplitude and per octave, as the ear weighs it.
    const a = data[f * bins + k]! / k
    sum += a * Math.log2((k * rate) / n)
    weight += a
  }
  return 2 ** (weight > 0 ? sum / weight : 10)
}

// ---------------------------------------------------------------------------------------------------------------------
// Gusts
// ---------------------------------------------------------------------------------------------------------------------

export interface Gust {
  from: number
  begins: number
  hz: number[]
  loud: number[]
  struck: boolean
}

const [WINDS, LOWEST_WIND] = [18, 220]
/** More lines than this at once close up into a wall of noise. */
const LINES = 3
/** Seconds. What is over sooner than this was a stroke. */
const GUST = 0.09
const CONSONANT = 0.03

/** Hiss, breath, surf: where nothing lasts and nothing strikes. Written as a few lines along the ridges of the noise. */
function gustsOf(rate: number, looks: Looks, kinds: Uint8Array, onsets: readonly Onset[], least: number): Gust[] {
  const { frames, bins, data, n } = looks
  const hop = HOP / rate
  const bandOf = Int8Array.from({ length: bins }, (_, k) => Math.floor(3 * Math.log2(Math.max(1e-3, (k * rate) / n / LOWEST_WIND))))
  const rest = new Float32Array(frames * WINDS)
  const all = new Float32Array(frames)
  for (let f = 0; f < frames; f++)
    for (let k = 1; k < bins; k++) {
      const p = (data[f * bins + k]! ** 2) / 3
      all[f]! += p
      const b = bandOf[k]!
      if (kinds[f * bins + k] !== LASTS && b >= 0 && b < WINDS) rest[f * WINDS + b]! += p
    }
  const total = (f: number): number => rest.subarray(f * WINDS, (f + 1) * WINDS).reduce((a, b) => a + b, 0)
  const loudest = all.reduce((a, b) => Math.max(a, b), 1e-12)
  const blows = Array.from({ length: frames }, (_, f) => total(f) > 0.4 * all[f]! && total(f) > 0.0012 * loudest)
  const found: Gust[] = []
  for (let f = 0; f < frames; f++) {
    if (!blows[f]) continue
    let end = f
    while (end + 1 < frames && (blows[end + 1] || blows[end + 2] || blows[end + 3])) end++
    if ((end - f) * hop >= least) {
      const mean = Array.from({ length: WINDS }, (_, b) => {
        let sum = 0
        for (let i = f; i <= end; i++) sum += rest[i * WINDS + b]!
        return sum / (end - f + 1)
      })
      const open = mean.map((p, b) => ({ p, b })).toSorted((a, b) => b.p - a.p)
      const ridges: number[] = []
      for (const { p, b } of open) {
        if (ridges.length === LINES || p < 0.12 * open[0]!.p) break
        if (ridges.every((r) => Math.abs(r - b) >= 4)) ridges.push(b)
      }
      const start = onsets.find((o) => Math.abs(o.at - f * hop) < 0.05)
      for (const b of ridges) {
        const hz: number[] = []
        const loud: number[] = []
        for (let i = f; i <= end; i++) {
          let [sum, power] = [0, 0]
          let weight = 0
          for (let j = Math.max(f, i - 7); j <= Math.min(end, i + 7); j++)
            for (let c = Math.max(0, b - 2); c <= Math.min(WINDS - 1, b + 2); c++) {
              const p = rest[j * WINDS + c]!
              // Its height drifts slowly, or the line would jump about with every grain. Its strength is taken as it comes.
              sum += Math.sqrt(p) * (c + 0.5)
              weight += Math.sqrt(p)
              if (Math.abs(j - i) <= 2) power += p
            }
          hz.push(LOWEST_WIND * 2 ** ((weight > 0 ? sum / weight : b + 0.5) / 3))
          loud.push(Math.sqrt(power / 5))
        }
        found.push({ from: start?.at ?? f * hop, begins: f * hop, hz, loud, struck: start !== undefined })
      }
    }
    f = end
  }
  return found
}

// ---------------------------------------------------------------------------------------------------------------------
// The wall
// ---------------------------------------------------------------------------------------------------------------------

/** How loud the voices are where a mark stands at its full height: root mean square, measured on the engine. */
const VOICES = {
  glass: (hz: number): number => Math.min(0.225, 0.165 * (262 / hz) ** 0.36),
  jade: (hz: number): number => 0.15 * Math.min(1.15, Math.sqrt(200 / hz)),
  obsidian: (hz: number): number => 0.48 - 0.29 * smoothstep(75, 135, hz) - 0.11 * smoothstep(300, 1100, hz),
  smoke: 0.11,
}
/** Below 1 the quiet marks are lifted a little: a wall shows less than an ear hears. */
const SOFT = 0.85
/** Seconds. */
const TIP = 0.07
/** Marks lower than this neither show nor sound. */
const FAINT = 0.05
/** Half the breadth of a line and of a stroke, in rows. Any broader, and in the closest scale the teeth beside them would sound too. */
const [FINGER, FIST] = [2.7, 3.2]

class Board {
  private readonly wall: Wall
  private readonly turn: number
  private readonly hop: number
  private readonly profile: Float32Array
  private readonly teeth: Teeth
  private readonly layers = new Map<ClayId, Float32Array<ArrayBuffer>>()

  /** `turn` and `hop` are the seconds of the sound that go once around, and those between two values of a note. */
  constructor(wall: Wall, turn: number, hop: number, profile: Float32Array) {
    this.wall = wall
    this.turn = turn
    this.hop = hop
    this.profile = profile
    this.teeth = teethOf(wall, wall)
  }

  write(notes: readonly Note[], strokes: readonly Stroke[], gusts: readonly Gust[]): void {
    const need = {
      note: (n: Note): number => n.loud.reduce((most, l, i) => Math.max(most, l / Math.SQRT2 / this.gain(n.clay, n.hz[i]!)), 0),
      stroke: (s: Stroke): number => s.loud / this.gain(OBSIDIAN, s.hz),
      gust: (g: Gust): number => g.loud.reduce((most, l, i) => Math.max(most, l / this.gain(SMOKE, g.hz[i]!)), 0),
    }
    const most = Math.max(...notes.map(need.note), ...strokes.map(need.stroke), ...gusts.map(need.gust), 1e-9)
    for (const n of notes) this.note(n, most)
    for (const n of notes) if (n.struck && n.clay === JADE) this.tip(n, most)
    for (const s of strokes) this.stroke(s, most)
    for (const g of gusts) this.gust(g, most)
  }

  planes(): Engraving['planes'] {
    return [...this.layers].filter(([, data]) => data.some((x) => x > FAINT)).map(([clay, data]) => ({ clay, data })).toSorted((a, b) => a.clay - b.clay)
  }

  most(): ClayId {
    const weights = [...this.layers].map(([clay, data]) => [clay, data.reduce((a, b) => a + b, 0)] as const)
    return weights.toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? GLASS
  }

  private heightAt(hz: number): number {
    return Math.log2(hz / FOOT_HZ / 2 ** (this.wall.shift / 12)) / octaves(this.wall.height)
  }

  /** What a mark of height 1 gives at this pitch, silhouette included. */
  private gain(clay: ClayId, hz: number): number {
    const v = clamp(this.heightAt(hz), 0, 1)
    const voice = clay === GLASS ? VOICES.glass(hz) : clay === JADE ? VOICES.jade(hz) : clay === OBSIDIAN ? VOICES.obsidian(hz) : VOICES.smoke
    return voice * Math.min(2, girthGainAt(this.profile, v)) ** 0.75
  }

  private note(n: Note, most: number): void {
    this.line(n.clay, n.from, n.to, this.pathOf(n, most), FINGER)
  }

  /** Singers never start at once. Where the sound did, a splinter of glass says so. */
  private tip(n: Note, most: number): void {
    const at = this.pathOf(n, most)
    const [v, high] = at(n.from + TIP)
    // A ring that closes has no beginning.
    const before = (Math.round((n.from / this.turn) * COLS) + COLS - 2) % COLS
    if (this.layers.get(JADE)![Math.round(clamp(v * ROWS - 0.5, 0, ROWS - 1)) * COLS + before]! > 0.5 * high) return
    this.line(GLASS, n.from, n.from + TIP, (t) => [at(t)[0], 0.6 * at(t)[1] * (1 - (t - n.from) / TIP)], FINGER)
  }

  /** Height on the wall and height of the relief, moment by moment. */
  private pathOf(n: Note, most: number): (t: number) => readonly [v: number, high: number] {
    const middle = n.hz.toSorted((a, b) => a - b)[n.hz.length >> 1]!
    // A steady note leans towards the tooth that will sound it, or it might touch two; a gliding one goes its way.
    const v = this.heightAt(middle)
    const tooth = this.teeth.v[nearestTooth(this.teeth, v)] ?? v
    const glides = Math.max(...n.hz) / Math.min(...n.hz) > 2 ** (1.2 / 12)
    const lean = glides ? 0 : clamp(tooth - v, -1.6 / ROWS, 1.6 / ROWS)
    return (t) => {
      const i = clamp((t - n.begins) / this.hop, 0, n.hz.length - 1)
      const [a, k] = [Math.floor(i), i - Math.floor(i)]
      const hz = lerp(n.hz[a]!, n.hz[Math.min(a + 1, n.hz.length - 1)]!, k)
      const loud = lerp(n.loud[a]!, n.loud[Math.min(a + 1, n.loud.length - 1)]!, k)
      return [this.heightAt(hz) + lean, (loud / Math.SQRT2 / this.gain(n.clay, hz) / most) ** SOFT]
    }
  }

  private stroke(s: Stroke, most: number): void {
    const hz = s.hz > 2200 ? 2000 * (s.hz / 2200) ** 0.4 : s.hz
    const high = (s.loud / this.gain(OBSIDIAN, s.hz) / most) ** SOFT
    // The inverse of what the voices make of the length of a mark.
    const long = s.hz < 110 ? (Math.max(0, s.dies - 0.07) / 0.42) ** 1.43 : s.hz < 2200 ? (s.dies - 0.018) / 0.42 : (s.dies - 0.007) / 0.33
    const column = this.turn / COLS
    const span = clamp(long, 2 * column, 0.4)
    // What is lower than a third of its front is not heard any more, but it lets the stroke run out for the eye.
    const out = Math.max(1.6 * span, 9 * column)
    this.line(OBSIDIAN, s.at, s.at + out, (t) => {
      const into = t - s.at
      return [this.heightAt(hz), high * (into < span ? Math.exp((-1.15 * into) / span) : 0.31 * (1 - (into - span) / (out - span)))]
    }, FIST)
  }

  private gust(g: Gust, most: number): void {
    this.line(SMOKE, g.from, g.begins + g.loud.length * this.hop, (t) => {
      const i = clamp((t - g.begins) / this.hop, 0, g.hz.length - 1)
      const [a, k] = [Math.floor(i), i - Math.floor(i)]
      const hz = lerp(g.hz[a]!, g.hz[Math.min(a + 1, g.hz.length - 1)]!, k)
      const loud = lerp(g.loud[a]!, g.loud[Math.min(a + 1, g.loud.length - 1)]!, k)
      // Wind grows with the square of the mark and more.
      return [Math.min(0.97, this.heightAt(hz)), (loud / this.gain(SMOKE, hz) / most) ** 0.48]
    }, FINGER)
  }

  /** A ridge along the turn, as thick as a finger is, and exactly as high on its crest as it was asked to be. */
  private line(clay: ClayId, from: number, to: number, at: (t: number) => readonly [v: number, high: number], radius: number): void {
    let layer = this.layers.get(clay)
    if (!layer) this.layers.set(clay, (layer = new Float32Array(ROWS * COLS)))
    const column = this.turn / COLS
    const last = Math.min(COLS - 1, Math.ceil(to / column) - 1)
    for (let c = Math.max(0, Math.round(from / column)); c <= last; c++) {
      const [v, asked] = at((c + 0.5) * column)
      const high = clamp(asked, 0, 1)
      if (high < FAINT || v < 0 || v > 1) continue
      const row = clamp(v * ROWS - 0.5, 0, ROWS - 1)
      const crest = shape(Math.abs(row - Math.round(row)), radius)
      for (let r = Math.max(0, Math.ceil(row - radius)); r <= Math.min(ROWS - 1, row + radius); r++) {
        const i = r * COLS + c
        layer[i] = Math.max(layer[i]!, (high * shape(Math.abs(r - row), radius)) / crest)
      }
    }
  }
}

const shape = (away: number, radius: number): number => Math.cos((Math.PI / 2) * Math.min(1, away / radius)) ** 1.5

/** The silhouette is the curve that lifts and holds back, so a sound shapes its vessel by where it is strong. */
function silhouette(x: Float32Array, rate: number, wall: Wall): number[] {
  const looks = look(x, 4096, 2048, 1024)
  const power = new Float64Array(looks.bins)
  for (let i = 0; i < looks.data.length; i++) power[i % looks.bins]! += looks.data[i]! ** 2
  const level = Array.from({ length: PROFILE_N }, (_, i) => {
    const hz = FOOT_HZ * 2 ** (wall.shift / 12 + (octaves(wall.height) * i) / (PROFILE_N - 1))
    const [a, b] = [(hz * 0.8 * looks.n) / rate, (hz * 1.25 * looks.n) / rate]
    let sum = 1e-12
    for (let k = Math.max(1, Math.floor(a)); k <= Math.min(looks.bins - 1, Math.ceil(b)); k++) sum += power[k]!
    return 10 * Math.log10(sum)
  })
  const top = Math.max(...level)
  const held = level.map((l) => Math.max(l, top - 36))
  const smooth = held.map((_, i) => {
    let [sum, weight] = [0, 0]
    for (let j = 0; j < PROFILE_N; j++) {
      const w = Math.exp(-0.5 * ((i - j) / 5) ** 2)
      sum += w * held[j]!
      weight += w
    }
    return sum / weight
  })
  const [low, high] = [Math.min(...smooth), Math.max(...smooth)]
  return smooth.map((l) => 0.46 + 0.4 * ((l - low) / Math.max(6, high - low)))
}

