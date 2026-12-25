import { COLS, type Dirty, GOLD, LAYERS, ROWS, type Vessel, type World } from '../core/contract.ts'
import { clamp } from '../core/math.ts'
import { MAX_TEETH, type Teeth, girthGainAt, nearestTooth, teethOf } from '../core/pitch.ts'

/** Which tooth listens to which row, and how loud the silhouette lets it be. */
export interface Fitting {
  teeth: Teeth
  rowTooth: Uint8Array
  /** Changes whenever the comb has to be fitted anew. */
  key: string
}

export const fittingKey = (vessel: Vessel, world: World): string =>
  `${vessel.height}/${vessel.shift}/${world.scale}/${world.root}`

export function fitComb(vessel: Vessel, world: World): Fitting {
  const teeth = teethOf(vessel, world)
  const rowTooth = new Uint8Array(ROWS)
  for (let r = 0; r < ROWS; r++) rowTooth[r] = teeth.n ? nearestTooth(teeth, (r + 0.5) / ROWS) : 255
  return { teeth, rowTooth, key: fittingKey(vessel, world) }
}

export function girthOf(vessel: Vessel, teeth: Teeth): Float32Array {
  const gain = new Float32Array(teeth.n)
  for (let k = 0; k < teeth.n; k++) gain[k] = girthGainAt(vessel.profile, teeth.v[k]!)
  return gain
}

export interface LanePatch {
  /** layer · MAX_TEETH + tooth, one per lane. */
  lanes: Uint16Array
  col0: number
  cols: number
  /** cols values per lane. */
  data: Float32Array
}

/**
 * What the comb's teeth feel in one rectangle of relief. A tooth takes the highest point of its rows, but only
 * where the ridge really culminates: without that, the flank of one fat line would also sound its neighbours,
 * and every melody would smear into clusters.
 */
export function feel(field: Float32Array, fitting: Fitting, dirty: Dirty, silent: (lane: number) => boolean): LanePatch | null {
  const { teeth, rowTooth } = fitting
  if (teeth.n === 0) return null
  const row1 = Math.min(ROWS, dirty.row0 + dirty.rows)
  const touched0 = rowTooth[clamp(dirty.row0, 0, ROWS - 1)]!
  const touched1 = rowTooth[clamp(row1 - 1, 0, ROWS - 1)]!
  // A change also shifts the balance with the teeth next to it, and theirs with the ones after.
  const out0 = Math.max(0, touched0 - 1)
  const out1 = Math.min(teeth.n - 1, touched1 + 1)
  const in0 = Math.max(0, out0 - 1)
  const in1 = Math.min(teeth.n - 1, out1 + 1)
  const cols = Math.min(COLS, dirty.cols)
  const pool = new Float32Array((in1 - in0 + 1) * cols)
  const lanes: number[] = []
  const parts: Float32Array[] = []
  for (let l = 0; l <= GOLD; l++) {
    if (!(dirty.layers & (1 << l))) continue
    pool.fill(0)
    for (let r = 0; r < ROWS; r++) {
      const k = rowTooth[r]!
      if (k < in0 || k > in1) continue
      const at = (k - in0) * cols
      const row = (l * ROWS + r) * COLS
      for (let i = 0; i < cols; i++) {
        const x = field[row + ((dirty.col0 + i) & (COLS - 1))]!
        if (x > pool[at + i]!) pool[at + i] = x
      }
    }
    for (let k = out0; k <= out1; k++) {
      const at = (k - in0) * cols
      const below = k > in0 ? at - cols : -1
      const above = k < in1 ? at + cols : -1
      const lane = new Float32Array(cols)
      let any = false
      for (let i = 0; i < cols; i++) {
        const x = pool[at + i]!
        if (x < 0.004) continue
        const m = Math.max(below >= 0 ? pool[below + i]! : 0, above >= 0 ? pool[above + i]! : 0)
        const w = m > x ? 1 - (m - x) / (0.3 * m) : 1
        if (w > 0) {
          lane[i] = x * w
          any = true
        }
      }
      const id = l * MAX_TEETH + k
      if (!any && silent(id)) continue
      lanes.push(id)
      parts.push(lane)
    }
  }
  if (lanes.length === 0) return null
  const data = new Float32Array(lanes.length * cols)
  parts.forEach((p, i) => data.set(p, i * cols))
  return { lanes: Uint16Array.from(lanes), col0: dirty.col0 & (COLS - 1), cols, data }
}

export const WHOLE: Dirty = { layers: (1 << LAYERS) - 1, col0: 0, cols: COLS, row0: 0, rows: ROWS }

/** How much the relief has to rise before it counts as a new mark. */
const FRONT = 0.035

/** One tooth's track: the relief that passes under it in one turn, with its attacks found in advance. */
export class Lane {
  /** The relief as it was written. */
  private readonly raw = new Float32Array(COLS)
  /** What the tooth feels at each column, the first one repeated at the end. */
  readonly values = new Float32Array(COLS + 1)
  /** Force of the strike at a column; 0 where nothing begins. */
  readonly fronts = new Float32Array(COLS)
  /** Columns until the mark that begins here has died away. */
  readonly tails = new Float32Array(COLS)
  private readonly sums = new Float64Array(COLS + 1)
  peak = 0
  struck = false

  write(col0: number, cols: number, data: Float32Array, from: number): void {
    for (let i = 0; i < cols; i++) this.raw[(col0 + i) & (COLS - 1)] = data[from + i]!
  }

  silence(): void {
    this.raw.fill(0)
    this.values.fill(0)
    this.peak = 0
    this.struck = false
  }

  /** Call once after writing. */
  settle(): void {
    const { values, fronts } = this
    values.set(this.raw)
    let peak = 0
    let lowest = 0
    for (let c = 0; c < COLS; c++) {
      if (values[c]! > peak) peak = values[c]!
      if (values[c]! < values[lowest]!) lowest = c
    }
    this.peak = peak < 0.004 ? 0 : peak
    fronts.fill(0)
    this.struck = false
    if (this.peak > 0) this.findFronts(lowest)
    values[COLS] = values[0]!
    for (let c = 0; c < COLS; c++) this.sums[c + 1] = this.sums[c]! + (values[c]! + values[c + 1]!) / 2
  }

  private findFronts(lowest: number): void {
    const { values, fronts, tails } = this

    // Walk once around from the lowest point, so that no front is cut in two by the seam.
    let low = values[lowest]!
    let lowAt = 0
    let high = low
    let highAt = 0
    let rising = false
    for (let i = 1; i <= COLS; i++) {
      const x = values[(lowest + i) & (COLS - 1)]!
      if (!rising) {
        if (x <= low || i === COLS) {
          low = x
          lowAt = i
        } else if (x > low + FRONT + 0.1 * low) {
          rising = true
          high = x
          highAt = i
        }
      }
      if (rising) {
        if (x > high) {
          high = x
          highAt = i
        } else if (x < high - FRONT - 0.1 * high || i === COLS) {
          this.mark(lowest, low, lowAt, high, highAt)
          rising = false
          low = x
          lowAt = i
        }
      }
    }
    for (let c = 0; c < COLS; c++) {
      if (fronts[c] === 0) continue
      this.struck = true
      const until = values[c]! * 0.33
      let n = 1
      while (n < COLS && values[(c + n) & (COLS - 1)]! > until && fronts[(c + n) & (COLS - 1)] === 0) n++
      tails[c] = n
    }
  }

  /** Relief at a position in columns, any number of turns along. */
  at(x: number): number {
    const c = Math.floor(x)
    const j = c & (COLS - 1)
    const a = this.values[j]!
    return a + (this.values[j + 1]! - a) * (x - c)
  }

  /** Area under the track from column 0 to x. Differences of it stay free of aliasing at any speed. */
  area(x: number): number {
    const c = Math.floor(x)
    const turn = Math.floor(c / COLS)
    const j = c - turn * COLS
    const f = x - c
    const a = this.values[j]!
    return turn * this.sums[COLS]! + this.sums[j]! + f * (a + 0.5 * f * (this.values[j + 1]! - a))
  }

  get mean(): number {
    return this.sums[COLS]! / COLS
  }

  private mark(origin: number, low: number, lowAt: number, high: number, highAt: number): void {
    // The strike falls where the ridge is reached, not where it starts to rise. Slow swells are not strikes.
    let at = highAt
    while (at > lowAt + 1 && this.values[(origin + at - 1) & (COLS - 1)]! >= low + 0.92 * (high - low)) at--
    const run = at - lowAt
    const force = (high - low) * clamp(10 / Math.max(1, run), 0, 1)
    if (force <= 0.02) return
    const c = (origin + at) & (COLS - 1)
    this.fronts[c] = Math.max(this.fronts[c]!, force)
    // A steep flank is part of the shape one sees, not of the attack one hears: without this, voices that
    // follow the relief would start a few columns before those that are struck.
    if (run <= 10) for (let i = lowAt + 1; i < at; i++) this.values[(origin + i) & (COLS - 1)] = low
  }
}
