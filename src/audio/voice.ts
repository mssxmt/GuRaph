/** Strikes that fall into one block, in order of time. */
export class Hits {
  n = 0
  /** Sample inside the block. */
  readonly at = new Int32Array(16)
  readonly force = new Float32Array(16)
  /** Seconds until the mark that begins here has died away. */
  readonly span = new Float32Array(16)
  /** The same mark always gives the same number, whatever turn it is. */
  readonly seed = new Int32Array(16)

  add(at: number, force: number, span: number, seed: number): void {
    if (this.n === 16 || !(force > 0)) return
    this.at[this.n] = at < 0 ? 0 : at | 0
    this.force[this.n] = Math.min(1.6, force)
    this.span[this.n] = span
    this.seed[this.n++] = seed | 0
  }
}

/** What the vessel does to every voice in it. */
export interface Mood {
  wet: number
  heat: number
  /** 0 while the wheel is heard as rhythm, 1 once it turns so fast that it is heard as pitch. */
  whir: number
}

/** One tooth of the comb touching one clay. */
export interface Voice {
  /** Nothing left to hear: rendering may be skipped until the next touch. */
  asleep: boolean
  /** Adds BLOCK samples. env is the relief under the tooth, top its maximum in this block. */
  render(env: Float32Array, top: number, hits: Hits, mood: Mood, left: Float32Array, right: Float32Array): void
}

/** A number in 0..1 that belongs to a seed, for choices that must repeat. */
export function chance(seed: number, salt = 0): number {
  let t = Math.imul((seed ^ Math.imul(salt + 1, 0x9e3779b1)) | 0, 0x85ebca6b)
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35)
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296
}
