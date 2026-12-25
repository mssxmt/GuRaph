import { BLOCK } from '../audio/air.ts'
import { COOLING, Stage, type Wheel } from '../audio/stage.ts'
import type { World } from '../core/contract.ts'
import { clamp, frac } from '../core/math.ts'

export const RATE = 48000
export const FPS = 60
export const MAX_SECONDS = 600
/** 64 bars of four. */
export const MAX_BEATS = 256

/** Turns per second above which a wheel is heard as a tone. Waiting for its phase would mean waiting for ever. */
const WHIRRING = 8
/** One column of the wall. */
const SAME = 1 / 1024
/** A room in which nothing turns has no round. Four bars. */
const STANDSTILL = 16

export interface Length {
  /** out: the fire goes out by itself · round: every loop is back at its beginning · cut: neither happens in time · dark: nothing burns. */
  ending: 'out' | 'round' | 'cut' | 'dark'
  /** Beat at which the music is over. */
  beats: number
  /** Seconds until then. */
  music: number
  /** Seconds with what rings on afterwards: a whole number of film frames. */
  seconds: number
}

/** Minutes and seconds, the way people write them. */
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The piece as the space bar starts it: when nothing is kindled, whatever no other fire leads to is lit. */
export function asPlayed(world: World): World {
  if (world.vessels.length === 0 || world.vessels.some((v) => v.kindled)) return world
  const led = new Set(world.links.filter((l) => l.kind === 'fire' && l.from !== l.to).map((l) => l.to))
  const roots = world.vessels.filter((v) => !led.has(v.id))
  const lit = new Set((roots.length > 0 ? roots : world.vessels.slice(0, 1)).map((v) => v.id))
  return { ...world, vessels: world.vessels.map((v) => ({ ...v, kindled: lit.has(v.id) })) }
}

/** How long glaze and room need to fall silent. */
export function tailOf(world: Pick<World, 'space'>): number {
  // The reverb's own formula for the time in which it falls by 60 dB.
  const room = 0.3 * 50 ** clamp(world.space, 0, 1)
  return Math.max(COOLING + 2, room + 1)
}

/**
 * How long a recording of this piece has to be. The fire is played through without any sound, in the same steps as the
 * engine takes: only then do the dice fall the same way. A least length in seconds is reached by further whole rounds.
 */
export function lengthOf(world: World, least = 0): Length {
  const tail = tailOf(world)
  const perSecond = world.bpm / 60
  const most = (MAX_SECONDS - tail) * perSecond
  const found = burnThrough(world, most, least * perSecond)
  if (!found) return { ending: 'dark', beats: 0, music: 0, seconds: 0 }
  const music = found.beats / perSecond
  return { ...found, music, seconds: Math.min(MAX_SECONDS, Math.ceil((music + tail) * FPS - 1e-6) / FPS) }
}

function burnThrough(world: World, most: number, least: number): Pick<Length, 'ending' | 'beats'> | null {
  const stage = new Stage()
  stage.bpm = world.bpm
  stage.seed = world.seed
  for (const v of world.vessels) stage.set(v.id, v)
  for (const l of world.links) stage.link({ ...l })
  stage.play()
  if (!stage.playing) return null

  const dt = BLOCK / RATE
  const step = (stage.bpm / 60) * dt
  const seen = new Map<string, number>([[stateOf(stage, 0), 0]])
  let round: [from: number, to: number] | null = null
  let last = 0
  stage.events.length = 0
  for (;;) {
    const next = nextTurn(stage)
    if (next === Infinity) round ??= [last, last + periodOf(stage)]
    if (next > most) break
    stage.advance(dt * Math.max(1, Math.floor((next - stage.beat) / step) - 1))
    for (const e of stage.events.splice(0)) {
      if (e.kind === 'end') return { ending: 'out', beats: e.beat }
      last = e.beat
    }
    if (round) continue
    // Compared at the moment of the event and not at the end of the block it fell into: blocks do not keep to the beat.
    const state = stateOf(stage, last)
    const before = seen.get(state)
    if (before === undefined) seen.set(state, last)
    else if (last > before) round = [before, last]
  }
  const forEver = round !== null || stage.wheels.some((w) => w.burning && w.ends === Infinity)
  const limit = forEver ? Math.min(MAX_BEATS, most) : most
  if (!round || round[1] > limit + 1e-6) return { ending: 'cut', beats: limit }
  const [from, to] = round
  const rounds = clamp(Math.ceil((least - from) / (to - from) - 1e-9), 1, Math.floor((limit - from) / (to - from) + 1e-9))
  return { ending: 'round', beats: from + rounds * (to - from) }
}

/** The beat at which a fire leaves or arrives next. */
function nextTurn(stage: Stage): number {
  let next = Infinity
  for (const w of stage.wheels) if (w.burning) next = Math.min(next, w.ends)
  for (const s of stage.sparks) next = Math.min(next, s.left + (stage.links.find((l) => l.id === s.link)?.beats ?? 0))
  return next
}

/** Wheels whose position is heard: those that burn, and those that something is poured through. */
const heard = (stage: Stage): Wheel[] =>
  stage.wheels.filter((w) => ((stage.bpm / 60) * w.speed) / w.beats < WHIRRING
    && (w.burning || stage.links.some((l) => l.kind === 'water' && l.to === w.id)))

/** Two equal states are followed by the same music, chance aside. */
function stateOf(stage: Stage, beat: number): string {
  const cells = (x: number): number => Math.round(x / SAME)
  return [
    ...heard(stage).map((w) => {
      const left = w.burning && w.ends < Infinity ? cells((w.ends - beat) / w.beats) : '-'
      return `${w.id}:${cells(frac(((beat - w.anchor) * w.speed) / w.beats)) % cells(1)}:${w.burning ? left : 'x'}`
    }),
    ...stage.sparks.map((s) => `${s.link}>${cells(beat - s.left)}`).sort(),
  ].join(' ')
}

/** Beats after which every wheel that is heard stands where it stands now. */
function periodOf(stage: Stage): number {
  const loops = heard(stage).filter((w) => w.speed > 0).map((w) => w.beats / w.speed)
  if (loops.length === 0) return STANDSTILL
  const longest = Math.max(...loops)
  for (let k = 1; k * longest <= MAX_BEATS + 1e-6; k++) {
    const beats = k * longest
    if (loops.every((l) => Math.abs(beats / l - Math.round(beats / l)) < SAME)) return beats
  }
  return Infinity
}
