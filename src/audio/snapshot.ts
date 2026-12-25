import type { Runtime, VesselRuntime } from '../core/contract.ts'
import { lerp } from '../core/math.ts'

const HEAD = 7
const PER_POT = 15
const PAIR = 2

export interface PotShot extends VesselRuntime {
  id: number
}

/** The state of a performance at one moment, flat so that it crosses threads as a single small copy. */
export function packShot(
  time: number, beat: number, playing: boolean, level: number, pots: readonly PotShot[],
  embers: readonly { link: number; t: number }[], streams: readonly { link: number; level: number }[],
): Float64Array {
  const out = new Float64Array(HEAD + pots.length * PER_POT + (embers.length + streams.length) * PAIR)
  out.set([time, beat, playing ? 1 : 0, level, pots.length, embers.length, streams.length])
  let o = HEAD
  for (const p of pots) {
    const { gust } = p
    out.set([
      p.id, p.phase, p.rate, p.burning ? 1 : 0, p.glow, p.turnsLeft, p.cooling, p.level, p.low, p.mid, p.high,
      gust.heat, gust.twist, gust.girth, gust.speed,
    ], o)
    o += PER_POT
  }
  for (const e of embers) {
    out[o++] = e.link
    out[o++] = e.t
  }
  for (const s of streams) {
    out[o++] = s.link
    out[o++] = s.level
  }
  return out
}

/** The moment between two shots. t = 0 is a, 1 is b; a little beyond is allowed when the next shot is late. */
export function blendShots(a: Float64Array, b: Float64Array, t: number, into: Runtime): Runtime {
  into.time = lerp(a[0]!, b[0]!, t)
  into.beat = lerp(a[1]!, b[1]!, t)
  into.playing = b[2] === 1
  into.level = lerp(a[3]!, b[3]!, Math.min(1, t))
  const n = b[4]!
  const seen = into.vessels
  for (const id of [...seen.keys()]) if (!has(b, id)) seen.delete(id)
  for (let i = 0; i < n; i++) {
    const o = HEAD + i * PER_POT
    const id = b[o]!
    const from = has(a, id)
    const mix = (k: number, reach = Math.min(1, t)): number => (from ? lerp(a[from + k]!, b[o + k]!, reach) : b[o + k]!)
    const v = seen.get(id) ?? { ...REST, gust: { ...REST.gust } }
    v.phase = mix(1, t)
    v.rate = b[o + 2]!
    v.burning = b[o + 3] === 1
    v.glow = mix(4)
    v.turnsLeft = b[o + 5]!
    v.cooling = mix(6)
    v.level = mix(7)
    v.low = mix(8)
    v.mid = mix(9)
    v.high = mix(10)
    v.gust.heat = mix(11)
    v.gust.twist = mix(12)
    v.gust.girth = mix(13)
    v.gust.speed = mix(14)
    seen.set(id, v)
  }
  let o = HEAD + n * PER_POT
  into.embers.length = 0
  for (let i = 0; i < b[5]!; i++, o += PAIR) into.embers.push({ link: b[o]!, t: b[o + 1]! })
  into.streams.clear()
  for (let i = 0; i < b[6]!; i++, o += PAIR) into.streams.set(b[o]!, b[o + 1]!)
  return into
}

const REST: VesselRuntime = {
  phase: 0, rate: 0, burning: false, glow: 0, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0,
  gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
}

export const stillRuntime = (): Runtime => ({
  time: 0, beat: 0, playing: false, vessels: new Map(), embers: [], streams: new Map(), level: 0,
})

/** Offset of a vessel inside a shot, or 0 when it is not there. */
function has(shot: Float64Array, id: number): number {
  for (let i = 0; i < shot[4]!; i++) if (shot[HEAD + i * PER_POT] === id) return HEAD + i * PER_POT
  return 0
}
