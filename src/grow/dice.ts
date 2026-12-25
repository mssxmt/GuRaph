import { createRng } from '../core/rng.ts'

/** Chance with a memory of where it started: the same seed always throws the same game. */
export class Dice {
  private readonly rng: () => number
  constructor(seed: number) {
    this.rng = createRng(seed)
  }

  between(lo: number, hi: number): number {
    return lo + (hi - lo) * this.rng()
  }
  whole(lo: number, hi: number): number {
    return Math.floor(this.between(lo, hi + 1))
  }
  chance(p: number): boolean {
    return this.rng() < p
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rng() * items.length)]!
  }
  /** Draws one by weight and leaves the rest. */
  take<T>(items: T[], weight: (item: T) => number): T {
    let left = this.rng() * items.reduce((sum, item) => sum + weight(item), 0)
    const i = items.findIndex((item) => (left -= weight(item)) <= 0)
    return items.splice(i < 0 ? items.length - 1 : i, 1)[0]!
  }
  weighed<T>(items: readonly (readonly [T, number])[]): T {
    return this.take([...items], ([, w]) => w)[0]
  }
}
