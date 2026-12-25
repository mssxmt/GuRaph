import { clamp } from '../core/math.ts'
import { fft } from '../link/ear.ts'
import { PitchEar } from './pitch.ts'

/** Samples between two looks at a sound. */
export const HOP = 512

/** A sound seen through a window that moves along it. */
export interface Looks {
  n: number
  hop: number
  frames: number
  bins: number
  /** Frame after frame. A sine of amplitude 1 reads as 1 at its bin. */
  data: Float32Array
}

export function look(x: Float32Array, n: number, hop: number, bins: number): Looks {
  const frames = Math.floor(x.length / hop) + 1
  const data = new Float32Array(frames * bins)
  const padded = new Float32Array(x.length + 2 * n + hop)
  padded.set(x, n / 2)
  const hann = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  // The sound is real, so two looks fit into one transform.
  for (let f = 0; f < frames; f += 2) {
    const at = f * hop
    for (let i = 0; i < n; i++) {
      re[i] = padded[at + i]! * hann[i]!
      im[i] = padded[at + hop + i]! * hann[i]!
    }
    fft(re, im)
    for (let k = 0; k < bins; k++) {
      const m = (n - k) & (n - 1)
      const a = re[k]! + re[m]!
      const b = im[k]! - im[m]!
      const c = im[k]! + im[m]!
      const d = re[m]! - re[k]!
      data[f * bins + k] = (Math.sqrt(a * a + b * b) * 2) / n
      if (f + 1 < frames) data[(f + 1) * bins + k] = (Math.sqrt(c * c + d * d) * 2) / n
    }
  }
  return { n, hop, frames, bins, data }
}

// ---------------------------------------------------------------------------------------------------------------------
// What lasts, what strikes, what is left
// ---------------------------------------------------------------------------------------------------------------------

export const LASTS = 0
export const STRIKES = 1
export const REST = 2
/** Neighbours in the median, on both sides together with the one in the middle. */
const SPAN = 17
/** How much one median has to exceed the other. Whatever neither of them wins is noise. */
const CLEARLY = 1.6

/** A tone is a line along time, a stroke is a line along pitch: whichever median survives tells which one it is. */
export function separate({ frames, bins, data }: Looks): Uint8Array {
  const along = new Float32Array(data.length)
  const across = new Float32Array(data.length)
  const line = new Float32Array(Math.max(frames, bins))
  const out = new Float32Array(line.length)
  for (let k = 0; k < bins; k++) {
    for (let f = 0; f < frames; f++) line[f] = data[f * bins + k]!
    medians(line, frames, out)
    for (let f = 0; f < frames; f++) along[f * bins + k] = out[f]!
  }
  for (let f = 0; f < frames; f++) {
    line.set(data.subarray(f * bins, (f + 1) * bins))
    medians(line, bins, out)
    across.set(out.subarray(0, bins), f * bins)
  }
  return Uint8Array.from(data, (_, i) => (along[i]! > CLEARLY * across[i]! ? LASTS : across[i]! > CLEARLY * along[i]! ? STRIKES : REST))
}

/** Running median. The window is kept in order, so that every step only moves one value in and one out. */
function medians(x: Float32Array, length: number, out: Float32Array): void {
  const half = SPAN >> 1
  const sorted = new Float32Array(SPAN)
  const value = (i: number): number => (i < 0 || i >= length ? 0 : x[i]!)
  for (let i = -half; i <= half; i++) sorted[i + half] = value(i)
  sorted.sort()
  for (let i = 0; i < length; i++) {
    out[i] = sorted[half]!
    const old = value(i - half)
    const next = value(i + half + 1)
    let j = 0
    while (sorted[j]! < old) j++
    while (j < SPAN - 1 && sorted[j + 1]! < next) {
      sorted[j] = sorted[j + 1]!
      j++
    }
    while (j > 0 && sorted[j - 1]! > next) {
      sorted[j] = sorted[j - 1]!
      j--
    }
    sorted[j] = next
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Beginnings
// ---------------------------------------------------------------------------------------------------------------------

export interface Onset {
  /** Seconds. */
  at: number
  /** 0 … 1, compared to the strongest one. */
  force: number
}

const [ONSET_N, ONSET_HOP] = [1024, 256]

/** Moments at which something begins, exact to a few milliseconds. */
export function onsetsOf(x: Float32Array, rate: number): Onset[] {
  const { frames, bins, data } = look(x, ONSET_N, ONSET_HOP, Math.floor((16000 * ONSET_N) / rate))
  // By bands of a third of an octave: a new note must not drown in the hundred empty bins above it.
  const band = Uint8Array.from({ length: bins }, (_, k) => Math.round(3 * Math.log2(Math.max(1, k))))
  const many = band[bins - 1]! + 1
  const loudest = data.reduce((a, b) => Math.max(a, b), 1e-9)
  const seen = new Float32Array(frames * many)
  for (let f = 0; f < frames; f++)
    for (let k = 1; k < bins; k++) {
      const v = Math.log1p((300 * data[f * bins + k]!) / loudest)
      const at = f * many + band[k]!
      if (v > seen[at]!) seen[at] = v
    }
  const flux = new Float32Array(frames)
  for (let f = 0; f < frames; f++)
    for (let b = 0; b < many; b++) {
      // Compared with the neighbours as well, or every vibrato would begin anew with each swing.
      const was = (o: number): number => (f < 2 || b + o < 0 || b + o >= many ? 0 : seen[(f - 2) * many + b + o]!)
      flux[f]! += Math.max(0, seen[f * many + b]! - Math.max(was(-1), was(0), was(1)))
    }
  const most = flux.reduce((a, b) => Math.max(a, b), 1e-9)
  const found: Onset[] = []
  for (let f = 0; f < frames; f++) {
    let [sum, count, top] = [0, 0, 0]
    for (let j = Math.max(0, f - 14); j <= Math.min(frames - 1, f + 14); j++) {
      sum += flux[j]!
      count++
      if (Math.abs(j - f) <= 5) top = Math.max(top, flux[j]!)
    }
    if (flux[f]! < top || flux[f]! < sum / count + 0.06 * most) continue
    const at = beginning(x, rate, (f * ONSET_HOP) / rate)
    if (found.length > 0 && at - found.at(-1)!.at < 0.03) continue
    found.push({ at, force: flux[f]! / most })
  }
  return found
}

/** The millisecond near a moment before which there was least, compared to what comes after. */
function beginning(x: Float32Array, rate: number, near: number): number {
  const step = Math.round(rate / 1000)
  const energy = (from: number, blocks: number): number => {
    let sum = 0
    for (let i = Math.max(1, from); i < Math.min(x.length, from + blocks * step); i++) {
      // Without lifting the treble, every wave of a bass that rings on looks like more of a beginning than a cymbal does.
      const v = x[i]! + 8 * (x[i]! - x[i - 1]!)
      sum += v * v
    }
    return sum / (blocks * step)
  }
  let best = near
  let most = 0
  for (let ms = -28; ms <= 24; ms++) {
    const at = Math.round(near * rate) + ms * step
    if (at < -step) continue
    const after = energy(at, 6)
    const rise = (after / (energy(at - 6 * step, 6) + 1e-9)) * Math.sqrt(after)
    if (rise > most) {
      most = rise
      best = Math.max(0, at / rate)
    }
  }
  return best
}

// ---------------------------------------------------------------------------------------------------------------------
// Voices
// ---------------------------------------------------------------------------------------------------------------------

/** One pitch followed through time. */
export interface Voice {
  /** First frame. */
  from: number
  hz: number[]
  /** Loudness together with its overtones, as the amplitude of one sine. */
  loud: number[]
  /** Frames within which the window has washed out its edges. */
  blur: number
}

interface Partial_ {
  hz: number
  size: number
}

/** Long windows where notes lie close together, short ones where they move fast. */
const ZONES = [
  { n: 8192, from: 30, to: 260 },
  { n: 4096, from: 260, to: 1500 },
  { n: 2048, from: 1500, to: 5000 },
] as const
const blurOf = (hz: number): number => Math.round((ZONES.find((z) => hz < z.to) ?? ZONES[2]).n / 4 / HOP)

const AT_ONCE = 5
/** Frames a voice may be lost before it counts as ended. */
const LOST = 4
/** A quarter tone and a bit: what a singer moves in one hop. */
const STEP = 2 ** (0.75 / 12)

export function voicesOf(x: Float32Array, rate: number): Voice[] {
  const views = ZONES.map((z) => ({ ...z, looks: look(x, z.n, HOP, Math.min(z.n / 2, Math.ceil((z.to * z.n) / rate) + 8)) }))
  const { frames } = views[0]!.looks
  const all = Array.from({ length: frames }, (_, f) => views.flatMap(({ looks, from, to }) => peaksIn(looks, f, rate, from, to)))
  const tops = all.map((peaks) => peaks.reduce((m, p) => Math.max(m, p.size), 0)).toSorted((a, b) => a - b)
  const loudest = tops[Math.floor(0.97 * (tops.length - 1))] ?? 0
  if (loudest < 1e-4) return []

  const done: Voice[] = []
  let live: { voice: Voice; lost: number }[] = []
  for (let f = 0; f < frames; f++) {
    const peaks = all[f]!.toSorted((a, b) => b.size - a.size).slice(0, 28)
    const heard = notesIn(peaks, live.map((l) => l.voice.hz.at(-1)!), 0.012 * loudest)
    const free = new Set(live)
    for (const note of heard) {
      let next: (typeof live)[number] | null = null
      let nearest = STEP
      for (const l of free) {
        const was = l.voice.hz.at(-1)!
        const apart = Math.max(was, note.hz) / Math.min(was, note.hz)
        if (apart < nearest) {
          nearest = apart
          next = l
        }
      }
      if (next) {
        free.delete(next)
        const { hz, loud } = next.voice
        const [hz0, loud0] = [hz.at(-1)!, loud.at(-1)!]
        for (let i = 1; i <= next.lost; i++) {
          const t = i / (next.lost + 1)
          hz.push(hz0 + (note.hz - hz0) * t)
          loud.push(loud0 + (note.size - loud0) * t)
        }
        next.lost = 0
        hz.push(note.hz)
        loud.push(note.size)
      } else live.push({ voice: { from: f, hz: [note.hz], loud: [note.size], blur: blurOf(note.hz) }, lost: 0 })
    }
    live = live.filter((l) => {
      if (free.has(l)) l.lost++
      if (l.lost <= LOST) return true
      done.push(l.voice)
      return false
    })
  }
  done.push(...live.map((l) => l.voice))
  return done.filter(({ hz, loud }) => hz.length >= (hz[0]! < 160 ? 14 : 6) && Math.max(...loud) > 0.05 * loudest)
}

/** Share of a sound that has to be one clear pitch before it counts as somebody speaking alone. */
const ALONE = 0.5
const SURE = 0.65
/** Semitones per second. Speakers never dwell on a pitch: measured, their median is 10 to 24, that of any music 0 to 4. */
const RESTLESS = 8
/** Frames between which that is measured. From one to the next, the rattle of a snare is as restless as any mouth. */
const GLIDE = 4
/** Overtones above this are no vowels any more. */
export const VOWELS = 3600

/**
 * Somebody speaking: the pitch, and the overtone the mouth brings out most. Null for everything else. The peaks of the
 * spectrum lose a speaking voice, it never holds still for the length of the window they need; for music they are the
 * better way, they hear more than one note at a time.
 */
export function speechOf(x: Float32Array, rate: number, { n, bins, data }: Looks): Voice[] | null {
  const ear = new PitchEar(rate)
  const frames = Math.floor(x.length / HOP) + 1
  const heard: { hz: number; loud: number }[] = []
  const slopes: number[] = []
  let [clear, all, before, steady] = [0, 0, 0, 0]
  for (let f = 0; f < frames; f++) {
    const { hz, sure, loud } = ear.hear(x, f * HOP - ear.n / 2, before)
    const root = hz > 0 ? loudestNear(data, f * bins, (hz * n) / rate, bins) : 0
    // A chord repeats as well, but at a pitch nobody plays.
    const sings = sure > SURE && root > 0.08 * loud
    all += loud * loud
    if (sings) clear += loud * loud
    before = sings ? hz : 0
    heard.push({ hz: before, loud })
    steady = sings ? steady + 1 : 0
    if (steady > GLIDE) slopes.push((Math.abs(12 * Math.log2(hz / heard[f - GLIDE]!.hz)) * rate) / (GLIDE * HOP))
  }
  if (clear < ALONE * all || (slopes.toSorted((a, b) => a - b)[slopes.length >> 1] ?? 0) < RESTLESS) return null
  const loudest = heard.reduce((m, h) => Math.max(m, h.loud), 0)

  const found: Voice[] = []
  let song: Voice | null = null
  let vowel: Voice | null = null
  let formed = 0
  heard.forEach(({ hz, loud }, f) => {
    if (hz === 0 || loud < 0.02 * loudest) {
      song = vowel = null
      return
    }
    const was = song?.hz.at(-1) ?? hz
    if (!song || Math.max(was, hz) / Math.min(was, hz) > 2 ** (1.3 / 12)) {
      found.push((song = { from: f, hz: [], loud: [], blur: 1 }))
      vowel = null
    }
    song.hz.push(hz)
    song.loud.push(loud * Math.SQRT2)

    const step = (hz * n) / rate
    const tones = Array.from({ length: Math.floor(VOWELS / hz) }, (_, h) => loudestNear(data, f * bins, (h + 1) * step, bins))
    let best = 1
    for (let h = 2; h < tones.length; h++) if (tones[h]! > tones[best]!) best = h
    // A mouth glides; its strongest overtone hops. It may only hop when the next one has clearly taken over.
    if (vowel && formed < tones.length && tones[best]! < 1.35 * tones[formed]!) best = formed
    if ((tones[best] ?? 0) < 0.5 * tones[0]!) {
      vowel = null
      return
    }
    if (!vowel || best !== formed) found.push((vowel = { from: f, hz: [], loud: [], blur: 1 }))
    formed = best
    vowel.hz.push((best + 1) * hz)
    vowel.loud.push(Math.hypot(tones[best]!, 0.7 * (tones[best - 1] ?? 0), 0.7 * (tones[best + 1] ?? 0)))
  })
  return found.filter((v) => v.hz.length >= 5)
}

function loudestNear(data: Float32Array, row: number, k: number, bins: number): number {
  let most = 0
  for (let j = Math.max(1, Math.round(k) - 1); j <= Math.min(bins - 1, Math.round(k) + 1); j++) most = Math.max(most, data[row + j]!)
  return most
}

/** Tips of the spectrum that stand clear of what lies around them. */
function peaksIn({ n, bins, data }: Looks, f: number, rate: number, from: number, to: number): Partial_[] {
  const row = data.subarray(f * bins, (f + 1) * bins)
  const found: Partial_[] = []
  for (let k = Math.max(2, Math.floor((from * n) / rate)); k < Math.min(bins - 7, (to * n) / rate + 1); k++) {
    const size = row[k]!
    if (size < 1e-5 || size < row[k - 1]! || size <= row[k + 1]!) continue
    let around = 0
    for (let j = 3; j <= 6; j++) around += row[Math.max(0, k - j)]! + row[k + j]!
    if (size < (2.6 * around) / 8) continue
    const [a, b, c] = [Math.log(row[k - 1]! + 1e-12), Math.log(size), Math.log(row[k + 1]! + 1e-12)]
    const aside = clamp((0.5 * (a - c)) / (a - 2 * b + c || -1), -0.5, 0.5)
    const hz = ((k + aside) * rate) / n
    if (hz >= from && hz < to) found.push({ hz, size: size * Math.exp(-0.25 * (a - c) * aside) })
  }
  return found
}

/**
 * The notes behind a set of partials, loudest first. Overtones go with the note they belong to; one that sticks out
 * from its row, as in a vowel, stays and is heard as a note of its own.
 */
function notesIn(peaks: Partial_[], before: readonly number[], least: number): Partial_[] {
  const left = peaks.map((p) => ({ ...p }))
  const nearest = (hz: number): Partial_ | null => {
    let best: Partial_ | null = null
    let apart = 0.03
    for (const p of left) {
      const d = Math.abs(p.hz / hz - 1)
      if (p.size > 0 && d < apart) {
        apart = d
        best = p
      }
    }
    return best
  }
  const notes: Partial_[] = []
  while (notes.length < AT_ONCE) {
    let root: Partial_ | null = null
    let most = 0
    for (const p of left) {
      if (p.size < 0.25 * least) continue
      let sum = p.size
      for (let h = 2, weight = 0.8; h <= 8; h++, weight *= 0.8) sum += weight * (nearest(h * p.hz)?.size ?? 0)
      if (before.some((hz) => Math.abs(p.hz / hz - 1) < STEP - 1)) sum *= 1.4
      if (sum > most) {
        most = sum
        root = p
      }
    }
    if (!root) break
    let power = root.size ** 2
    let row = root.size
    const { hz } = root
    root.size = 0
    for (let h = 2; h <= 24; h++) {
      const p = nearest(h * hz)
      if (!p) continue
      if (p.size > 1.4 * row) continue
      power += p.size ** 2
      row = Math.max(p.size, 0.8 * row)
      p.size = 0
    }
    const size = Math.sqrt(power)
    if (size > least) notes.push({ hz, size })
  }
  return notes.toSorted((a, b) => b.size - a.size)
}
