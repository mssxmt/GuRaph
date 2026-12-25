import { fft } from '../link/ear.ts'

export interface Sung {
  /** 0 when nothing in it repeats. */
  hz: number
  /** 0 noise … 1 every period like the one before. */
  sure: number
  /** Root mean square. */
  loud: number
}

const [LOWEST, HIGHEST] = [62, 1100]
/** The first repetition this close to the best one is the period; later ones are its multiples. */
const FIRST = 0.88
const LEAPT = 0.97

/**
 * Listens to one voice. It looks for the shift at which a sound resembles itself, normalised so that growing and
 * dying notes count as much as steady ones. The strongest peak of the spectrum was rejected for this: in a vowel
 * that is an overtone, and which one changes with every syllable.
 */
export class PitchEar {
  /** Samples it needs around the moment it is asked about. */
  readonly n: number
  private readonly rate: number
  private readonly size: number
  private readonly re: Float64Array
  private readonly im: Float64Array
  private readonly x: Float64Array
  private readonly like: Float64Array

  constructor(rate: number, n = 2048) {
    this.rate = rate
    this.n = n
    this.size = 2 * n
    this.re = new Float64Array(this.size)
    this.im = new Float64Array(this.size)
    this.x = new Float64Array(n)
    this.like = new Float64Array(n)
  }

  /** `before` is the pitch of a moment ago: it wins when it is about as likely. */
  hear(sound: ArrayLike<number>, from: number, before = 0): Sung {
    const { n, size, rate, re, im, x, like } = this
    let mean = 0
    for (let i = 0; i < n; i++) mean += x[i] = sound[from + i] ?? 0
    mean /= n
    let power = 0
    // Hiss above the voice only blurs the resemblance.
    const soft = 1 - Math.exp((-2 * Math.PI * 1800) / rate)
    let [a, b] = [0, 0]
    for (let i = 0; i < n; i++) {
      const v = x[i]! - mean
      power += v * v
      a += (v - a) * soft
      b += (a - b) * soft
      x[i] = b
    }
    const loud = Math.sqrt(power / n)
    if (loud < 1e-5) return { hz: 0, sure: 0, loud }

    re.fill(0)
    im.fill(0)
    re.set(x)
    fft(re, im)
    for (let i = 0; i < size; i++) {
      re[i] = re[i]! ** 2 + im[i]! ** 2
      im[i] = 0
    }
    fft(re, im)
    const longest = Math.min(n - 2, Math.ceil(rate / LOWEST))
    const shortest = Math.floor(rate / HIGHEST)
    let both = (2 * re[0]!) / size
    for (let lag = 0; lag <= longest + 1; lag++) {
      like[lag] = both > 1e-12 ? (2 * re[lag]!) / size / both : 0
      both -= x[lag]! ** 2 + x[n - 1 - lag]! ** 2
    }

    // Everything before the first crossing is only the sound resembling itself unshifted.
    let lag = 1
    while (lag < longest && like[lag]! > 0) lag++
    const tips: { lag: number; high: number }[] = []
    for (lag = Math.max(lag, shortest); lag < longest; lag++) {
      const [l, c, r] = [like[lag - 1]!, like[lag]!, like[lag + 1]!]
      if (c <= 0 || c < l || c <= r) continue
      const aside = (0.5 * (l - r)) / (l - 2 * c + r || -1)
      tips.push({ lag: lag + aside, high: c - 0.25 * (l - r) * aside })
    }
    const best = tips.reduce((m, t) => Math.max(m, t.high), 0)
    const same = before > 0 ? tips.find((t) => Math.abs(Math.log2(rate / t.lag / before)) < 1 / 8 && t.high > 0.8 * best) : undefined
    const first = tips.find((t) => t.high >= FIRST * best)
    // After a leap of an octave everything still repeats at the old pitch as well, only no better than at the new one.
    const found = same && first && first.lag < 0.75 * same.lag && first.high > LEAPT * best ? first : (same ?? first)
    return found ? { hz: rate / found.lag, sure: Math.min(1, found.high), loud } : { hz: 0, sure: 0, loud }
  }
}
