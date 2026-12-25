import { SCAN_SPEED, type Scan } from '../core/contract.ts'
import { clamp } from '../core/math.ts'

/** Radius of the room; a wave that has crossed it is spent. */
const ROOM = 18
const AT_ONCE = 4
/** Seconds of pressing for the faintest and for the strongest wave. */
export const CHARGE = { least: 0.3, most: 1.6 } as const

export interface Scans {
  /** Waves on their way, and the one that is being wound up, still at radius 0. */
  readonly waves: Scan[]
  /** Something is being pressed at this spot, for this many seconds so far. */
  charge(x: number, z: number, seconds: number): void
  /** Lets the wave go if it was pressed for long enough. */
  send(): boolean
  /** For hands that need no winding up, such as the AI's. A mute wave is seen but answered by nobody. */
  emit(x: number, z: number, strength: number, mute?: boolean): void
  drop(): void
  step(dt: number, things: readonly { id: number; x: number; z: number }[], reached: (id: number, strength: number) => void): void
}

export const chargeOf = (seconds: number): number =>
  seconds < CHARGE.least ? 0 : 0.25 + 0.75 * clamp((seconds - CHARGE.least) / (CHARGE.most - CHARGE.least), 0, 1)

export function createScans(): Scans {
  const waves: Scan[] = []
  const sent = new Map<Scan, number>()
  const mutes = new WeakSet<Scan>()
  let wound: Scan | null = null
  const remove = (wave: Scan): void => {
    waves.splice(waves.indexOf(wave), 1)
    sent.delete(wave)
  }
  const launch = (wave: Scan): void => {
    // The oldest one gives way; five rings at once are only noise.
    while (sent.size >= AT_ONCE) remove(sent.keys().next().value!)
    sent.set(wave, wave.strength)
  }
  return {
    waves,
    charge(x, z, seconds) {
      const strength = chargeOf(seconds)
      if (strength === 0) return
      if (!wound) waves.push((wound = { x, z, radius: 0, strength }))
      Object.assign(wound, { x, z, strength })
    },
    send() {
      if (!wound) return false
      launch(wound)
      wound = null
      return true
    },
    emit(x, z, strength, mute = false) {
      const wave = { x, z, radius: 0, strength: clamp(strength, 0, 1) }
      if (mute) mutes.add(wave)
      waves.push(wave)
      launch(wave)
    },
    drop() {
      if (wound) remove(wound)
      wound = null
    },
    step(dt, things, reached) {
      for (const [wave, initial] of [...sent]) {
        const before = wave.radius
        wave.radius += SCAN_SPEED * dt
        wave.strength = initial * clamp(1 - wave.radius / ROOM, 0, 1) ** 0.6
        for (const t of mutes.has(wave) ? [] : things) {
          const d = Math.hypot(t.x - wave.x, t.z - wave.z)
          if (d >= before && d < wave.radius) reached(t.id, wave.strength)
        }
        if (wave.radius >= ROOM) remove(wave)
      }
    },
  }
}
