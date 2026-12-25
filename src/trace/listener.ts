import { CLAYS, COLS, type Runtime, type Workshop } from '../core/contract.ts'
import { frac } from '../core/math.ts'
import { MAX_TEETH } from '../core/pitch.ts'
import { type EngineMessage, Scribe } from '../audio/messages.ts'
import { Lane, type LanePatch } from '../audio/score.ts'

export interface Strike {
  vessel: number
  clay: number
  hz: number
  v: number
  /** Position in the loop, 0..1. */
  u: number
  force: number
}

export interface Sounding {
  clay: number
  hz: number
  v: number
  height: number
}

export interface Reading {
  marks: number
  clays: number
  /** Marks per beat. */
  density: number
  lowest: number
  highest: number
  /** Loudest relief per tooth, foot to rim. */
  teeth: { hz: number; v: number; peak: number; clay: number; marks: number }[]
}

/** One mark on a wall that has been rolled out flat, in the order it is heard. */
export interface Strip {
  clay: number
  v: number
  /** Turns into the loop. Never runs across the downbeat. */
  from: number
  to: number
  /** Thickness of the clay at evenly spaced points from beginning to end. */
  levels: number[]
}

/** Points around the wall at which it is read for a drawing; the shortest dab still covers two of them. */
const GRAIN = 512
const BARE = 0.04

interface Track {
  hz: Float32Array
  v: Float32Array
  lanes: Map<number, Lane>
  /** Phase and twist up to which it has been read. */
  phase: number
  twist: number
}

/**
 * Follows the comb the way the audio thread does, from the same tracks, but on the page and at the moment that is
 * being heard. Having the audio thread report every note instead would make the picture depend on message timing.
 */
export class Listener {
  private readonly tracks = new Map<number, Track>()
  private readonly scribe: Scribe

  constructor(workshop: Workshop) {
    this.scribe = new Scribe((m) => this.take(m))
    this.scribe.begin(workshop.world)
    workshop.subscribe((change) => this.scribe.note(change, workshop))
  }

  /** Marks that have passed the comb since the last call. */
  follow(runtime: Runtime, workshop: Workshop): Strike[] {
    this.scribe.flush()
    const strikes: Strike[] = []
    for (const [id, track] of this.tracks) {
      const now = runtime.vessels.get(id)
      const vessel = workshop.vessel(id)
      if (!now || !vessel) continue
      const twist = vessel.twist + now.gust.twist
      const { phase: last, twist: lastTwist } = track
      track.phase = now.phase
      track.twist = twist
      const step = now.phase - last
      // The first look, a jump, or a wheel so fast that single marks mean nothing.
      if (!Number.isFinite(last) || !now.burning || step <= 0 || step > 0.6) continue
      for (const [slot, lane] of track.lanes) {
        if (!lane.struck) continue
        const k = slot % MAX_TEETH
        const h = track.v[k]! - 0.5
        const from = Math.ceil((last - lastTwist * h) * COLS)
        const to = (now.phase - twist * h) * COLS
        for (let c = from; c < to; c++) {
          const j = ((c % COLS) + COLS) % COLS
          const force = lane.fronts[j]!
          if (force > 0)
            strikes.push({ vessel: id, clay: (slot / MAX_TEETH) | 0, hz: track.hz[k]!, v: track.v[k]!, u: j / COLS, force })
        }
      }
    }
    return strikes
  }

  /** What lies under the comb right now, strongest first. */
  sounding(id: number): Sounding[] {
    const track = this.tracks.get(id)
    if (!track || !Number.isFinite(track.phase)) return []
    const out: Sounding[] = []
    for (const [slot, lane] of track.lanes) {
      const clay = (slot / MAX_TEETH) | 0
      if (lane.peak === 0 || clay >= CLAYS) continue
      const k = slot % MAX_TEETH
      const height = lane.at(frac(track.phase - track.twist * (track.v[k]! - 0.5)) * COLS)
      if (height > 0.05) out.push({ clay, hz: track.hz[k]!, v: track.v[k]!, height })
    }
    return out.sort((a, b) => b.height - a.height)
  }

  /** The pitch a point on the wall belongs to. */
  tooth(id: number, v: number): { hz: number; v: number } | null {
    const track = this.tracks.get(id)
    if (!track || track.v.length === 0) return null
    let best = 0
    for (let k = 1; k < track.v.length; k++) if (Math.abs(track.v[k]! - v) < Math.abs(track.v[best]! - v)) best = k
    return { hz: track.hz[best]!, v: track.v[best]! }
  }

  /** Everything written on a wall, summed up: what a scan brings back. */
  survey(id: number, beats: number): Reading {
    const track = this.tracks.get(id)
    const teeth: Reading['teeth'] = []
    const clays = new Set<number>()
    let marks = 0
    if (track)
      for (let k = 0; k < track.hz.length; k++) {
        let peak = 0
        let clay = 0
        let count = 0
        for (let c = 0; c < CLAYS; c++) {
          const lane = track.lanes.get(c * MAX_TEETH + k)
          if (!lane || lane.peak === 0) continue
          clays.add(c)
          if (lane.peak > peak) {
            peak = lane.peak
            clay = c
          }
          for (let j = 0; j < COLS; j++) if (lane.fronts[j]! > 0) count++
        }
        if (peak > 0.02) teeth.push({ hz: track.hz[k]!, v: track.v[k]!, peak, clay, marks: count })
        marks += count
      }
    return {
      marks, clays: clays.size, density: marks / beats, teeth, lowest: teeth[0]?.hz ?? 0, highest: teeth[teeth.length - 1]?.hz ?? 0,
    }
  }

  /** The whole wall at once, the far side included: every mark at the pitch and the moment at which it is heard. */
  unroll(id: number, twist: number): Strip[] {
    const track = this.tracks.get(id)
    const strips: Strip[] = []
    if (!track) return strips
    for (const [slot, lane] of track.lanes) {
      const clay = (slot / MAX_TEETH) | 0
      if (lane.peak < BARE || clay >= CLAYS) continue
      const v = track.v[slot % MAX_TEETH]!
      const ahead = twist * (v - 0.5)
      let open: Strip | null = null
      for (let i = 0; i < GRAIN; i++) {
        const level = lane.at(frac(i / GRAIN - ahead) * COLS)
        if (level < BARE) {
          open = null
          continue
        }
        if (!open) strips.push((open = { clay, v, from: i / GRAIN, to: 0, levels: [] }))
        open.levels.push(level)
        open.to = (i + 1) / GRAIN
      }
    }
    return strips
  }

  private take(m: EngineMessage): void {
    switch (m.kind) {
      case 'reset':
        this.tracks.clear()
        return
      case 'comb': {
        const old = this.tracks.get(m.id)
        const track: Track = { hz: m.hz, v: m.v, lanes: new Map(), phase: old?.phase ?? NaN, twist: old?.twist ?? 0 }
        this.tracks.set(m.id, track)
        if (m.whole) write(track, m.whole)
        return
      }
      case 'lanes': {
        const track = this.tracks.get(m.id)
        if (track) write(track, m.patch)
        return
      }
      case 'sunk':
        this.tracks.delete(m.id)
    }
  }
}

function write(track: Track, patch: LanePatch): void {
  patch.lanes.forEach((slot, i) => {
    let lane = track.lanes.get(slot)
    if (!lane) track.lanes.set(slot, (lane = new Lane()))
    lane.write(patch.col0, patch.cols, patch.data, i * patch.cols)
    lane.settle()
  })
}
