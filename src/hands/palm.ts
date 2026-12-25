import { type Fitting, feel, fitComb, fittingKey } from '../audio/score.ts'
import { type At, CLAYS, COLS, type ClayId, ROWS, type SoundHost, type Workshop } from '../core/contract.ts'
import { colsPerRow } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'
import { MAX_TEETH } from '../core/pitch.ts'

const FINGERS = 5
/** What stands out less than this is a scratch, not a mark. */
const FAINT = 0.08

/** Where a hand can be heard. */
export type Voice = Pick<SoundHost, 'touch' | 'release'>

export interface Palm {
  /** Lies on the wall here and feels this far, as a share of the wall's height; less towards the edge. */
  rest(at: At, radius: number, force: number): void
  lift(): void
}

/**
 * A hand hears what it holds. Everything under it sounds at the height it has been brought to, read off the wall the
 * way the comb reads it, so that what is heard while kneading is what will be heard when the comb comes round.
 */
export function createPalm({ workshop, sound }: { workshop: Workshop; sound: Voice }, id: number): Palm {
  let fitting: Fitting | null = null
  /** The mark under each finger, as layer · MAX_TEETH + tooth. */
  const held = new Array<number>(FINGERS).fill(-1)
  return {
    rest(at, radius, force) {
      const vessel = workshop.vessel(id)
      if (!vessel) return
      if (fitting?.key !== fittingKey(vessel, workshop.world)) fitting = fitComb(vessel, workshop.world)
      const { teeth } = fitting
      const [col, row] = [at.u * COLS, at.v * ROWS - 0.5]
      const rows = Math.max(2, radius * ROWS)
      const cols = clamp(rows * colsPerRow(vessel, at.v), 4, COLS / 8)
      const row0 = clamp(Math.ceil(row - rows), 0, ROWS - 1)
      const area = {
        layers: (1 << CLAYS) - 1,
        col0: Math.ceil(col - cols), cols: Math.floor(cols * 2),
        row0, rows: clamp(Math.floor(row + rows), row0, ROWS - 1) - row0 + 1,
      }
      const patch = feel(vessel.field, fitting, area, () => true)
      const under: { lane: number; level: number }[] = []
      for (const [i, lane] of (patch?.lanes ?? []).entries()) {
        const dv = (teeth.v[lane % MAX_TEETH]! * ROWS - 0.5 - row) / rows
        let level = 0
        for (let c = 0; c < area.cols; c++) {
          const du = (area.col0 + c - col) / cols
          level = Math.max(level, patch!.data[i * area.cols + c]! * (1 - du * du - dv * dv))
        }
        if (level > FAINT) under.push({ lane, level })
      }
      under.sort((a, b) => b.level - a.level).splice(FINGERS)
      for (const [finger, lane] of held.entries()) {
        if (lane < 0 || under.some((m) => m.lane === lane)) continue
        held[finger] = -1
        sound.release(id, finger)
      }
      for (const { lane, level } of under) {
        // A finger that stays on its mark must not be taken for one that has just come: that would strike it again.
        const finger = held.includes(lane) ? held.indexOf(lane) : held.indexOf(-1)
        held[finger] = lane
        sound.touch(id, Math.floor(lane / MAX_TEETH) as ClayId, teeth.v[lane % MAX_TEETH]!, level * force, finger)
      }
    },
    lift() {
      if (held.some((lane) => lane >= 0)) sound.release(id)
      held.fill(-1)
    },
  }
}
