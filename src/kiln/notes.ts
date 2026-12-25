import { BLOCK } from '../audio/air.ts'
import { Lane, WHOLE, feel, fitComb, girthOf } from '../audio/score.ts'
import { Stage, type Wheel } from '../audio/stage.ts'
import { CLAYS, COLS, type ClayId, type World } from '../core/contract.ts'
import { MAX_TEETH } from '../core/pitch.ts'
import { RATE } from './length.ts'

/** What can be said of a sound on paper. Times in beats. */
export interface Note {
  vessel: number
  clay: ClayId
  hz: number
  /** 0 … 1 and a little more. */
  force: number
  from: number
  to: number
}

/** Turns per second above which marks are no longer heard one by one. */
const WHIRRING = 16
/** Relief at which a swell without an edge begins to be a note, and at which it has ceased to be one. */
const [RISEN, SUNK] = [0.12, 0.06]

interface Track {
  clay: ClayId
  /** Of its tooth, from the middle of the wall. */
  height: number
  hz: number
  gain: number
  lane: Lane
  open: Note | null
  /** Beat at which a struck note has died away. */
  fades: number
  /** Nothing has been under the tooth since the last note. */
  clear: boolean
}

/**
 * Everything that sounds from the first beat to the last given one, in order. The wheels take the same steps as when the
 * piece is heard, so that chance falls the same way. Reading the relief as a list of marks instead would have missed who
 * burns when. What is poured or blown from one vessel into another has no pitch of its own and is left out.
 */
export function notesOf(world: World, beats: number): Note[] {
  const stage = new Stage()
  stage.bpm = world.bpm
  stage.seed = world.seed
  const walls = new Map<number, { twist: number; perColumn: number; tracks: Track[] }>()
  for (const v of world.vessels) {
    stage.set(v.id, v)
    const fitting = fitComb(v, world)
    const gains = girthOf(v, fitting.teeth)
    const patch = feel(v.field, fitting, WHOLE, () => true)
    const tracks: Track[] = []
    for (const [i, slot] of (patch?.lanes ?? []).entries()) {
      const clay = Math.floor(slot / MAX_TEETH)
      // The gold only crackles.
      if (clay >= CLAYS) continue
      const tooth = slot % MAX_TEETH
      const lane = new Lane()
      lane.write(patch!.col0, patch!.cols, patch!.data, i * patch!.cols)
      lane.settle()
      if (lane.peak > 0)
        tracks.push({
          clay: clay as ClayId, height: fitting.teeth.v[tooth]! - 0.5, hz: fitting.teeth.hz[tooth]!, gain: Math.min(2, gains[tooth]!) ** 0.75,
          lane, open: null, fades: 0, clear: true,
        })
    }
    walls.set(v.id, { twist: v.twist, perColumn: v.beats / Math.max(1e-6, v.speed) / COLS, tracks })
  }
  for (const l of world.links) stage.link({ ...l })
  stage.play()

  const notes: Note[] = []
  const dt = BLOCK / RATE
  const close = (track: Track, at: number): void => {
    if (track.open) track.open.to = Math.max(track.open.from, at)
    track.open = null
  }
  const begin = (track: Track, wheel: Wheel, at: number, force: number, fades: number): void => {
    close(track, at)
    track.open = { vessel: wheel.id, clay: track.clay, hz: track.hz, force: force * track.gain, from: at, to: at }
    track.fades = fades
    track.clear = false
    notes.push(track.open)
  }

  while (stage.beat < beats) {
    const before = stage.beat
    stage.advance(dt)
    const long = stage.beat - before
    for (const wheel of stage.wheels) {
      const wall = walls.get(wheel.id)!
      if (wheel.sungTo <= wheel.sungFrom) continue
      const whirs = Math.abs(wheel.to - wheel.from) / dt > WHIRRING
      const until = before + long * wheel.sungTo
      for (const track of wall.tracks) {
        const { lane } = track
        const a = (wheel.from - wall.twist * track.height) * COLS
        const b = (wheel.to - wall.twist * track.height) * COLS
        if (lane.struck && !whirs)
          for (let c = Math.ceil(a); c < b; c++) {
            const force = lane.fronts[c & (COLS - 1)]!
            const t = (c - a) / (b - a)
            if (force === 0 || t < wheel.sungFrom - 1e-6 || (wheel.sungTo < 1 && t >= wheel.sungTo - 1e-6)) continue
            const at = before + long * t
            begin(track, wheel, at, force, at + lane.tails[c & (COLS - 1)]! * wall.perColumn)
          }
        // Column by column: between two of them the steep side of the next mark would already count as a swell.
        const height = whirs ? lane.mean : lane.values[Math.floor(b) & (COLS - 1)]!
        if (!track.open && track.clear && height > (whirs ? 0 : RISEN)) begin(track, wheel, before + long * wheel.sungFrom, height, Infinity)
        else if (track.open && (stage.beat >= track.fades || (track.fades === Infinity && height < (whirs ? 0 : SUNK)))) close(track, Math.min(stage.beat, track.fades))
        if (height < SUNK) track.clear = true
        // Whoever takes fire again begins with whatever stands under the comb then.
        if (wheel.burning) continue
        close(track, Math.min(until, track.fades))
        track.clear = true
      }
    }
    if (!stage.playing) break
  }
  for (const { tracks } of walls.values()) for (const track of tracks) close(track, Math.min(stage.beat, track.fades))
  // The last step reaches into the turn that is no longer played.
  return notes.filter((n) => n.from < beats - 1e-6).sort((a, b) => a.from - b.from)
}
