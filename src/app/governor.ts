import { clamp } from '../core/math.ts'

export interface Governor {
  readonly quality: number
  /** Hand in the time since the previous frame, in seconds. */
  step(dt: number): number
  /** The window has another size, or lies on another screen: what has been learnt about the old one does not hold there. */
  moved(): void
}

const SLOW = 0.02
const LEAST = 0.5
/** Slow for this long before anything is given up. */
const ENOUGH = 0.7
/** Fine for this long before anything is taken back. */
const PATIENCE = 5
/** A step up that lasts this long has held. */
const HELD = 8
/** Sharp again for this long without taking longer: sharpness was not what took the time. */
const TRIAL = 1
/** Twice, and then no more: each time the picture is soft for a second. */
const DOUBTS = [20, 80, Infinity]
/** All well this long after a step down: it was a shader being compiled or another program, not the picture. */
const HICCUP = 1.5

/**
 * Trades sharpness for smoothness. The quality that turned out to be too much is remembered and tried again only
 * after an ever longer wait: a picture that keeps changing its sharpness is worse than a slightly soft one.
 */
export function createGovernor(): Governor {
  let quality = 1
  let average = 1 / 60
  let slow = 0
  let fine = 0
  let sinceRaise = Infinity
  let before = 1
  /** What there was before the last steps down, as long as nobody has tried to go back there. */
  let fallen = 0
  /** Time between two frames while it is being tried whether a sharp picture takes any longer: before that, and with it. */
  let trial: { coarse: number; sharp: number } | null = null
  /** Not on time for this long before that is tried. */
  let rest = ENOUGH
  let dull = 0
  /** What it is when it took no longer: how often this screen shows a picture, however quickly that is drawn. */
  let turn = 0
  /** That may have been something else that kept both waiting, so it is looked at again after so many seconds. */
  let [trusted, doubt] = [0, DOUBTS[0]!]
  let tooMuch = Infinity
  let respect = PATIENCE
  return {
    get quality() {
      return quality
    },
    step(dt) {
      // A hidden tab or a breakpoint says nothing about the drawing.
      if (dt <= 0 || dt > 0.25) return quality
      average += (dt - average) * (1 - Math.exp(-dt / 0.25))
      sinceRaise += dt
      if (average < turn * 0.8) turn = 0
      const late = Math.max(SLOW, turn * 1.25)
      slow = average > late ? slow + dt : 0
      fine = average > late ? 0 : fine + (average < late * 0.88 ? dt : 0)
      dull = average < late * 0.88 ? 0 : dull + dt
      trusted += dt
      if (trial) {
        const isSharp = trial.sharp === 0
        const [sharp, coarse] = isSharp ? [average, trial.coarse] : [trial.sharp, average]
        const isWorth = sharp > coarse * 1.15
        if (sinceRaise < TRIAL && !(isSharp && isWorth)) return quality
        if (isSharp && !isWorth) {
          // Once more coarse: whatever else took the time may have ended just now, and then the sharp one only looks as quick.
          trial.sharp = sharp
          sinceRaise = 0
          return (quality = before)
        }
        if (isWorth) {
          turn = 0
          rest = Math.min(120, Math.max(PATIENCE, rest) * 2)
        } else {
          if (turn === 0) doubt = DOUBTS[0]!
          else doubt = DOUBTS[DOUBTS.indexOf(doubt) + 1]!
          trusted = 0
          turn = average
          tooMuch = Infinity
          respect = PATIENCE
          rest = ENOUGH
        }
        average = coarse
        quality = isWorth ? before : fallen
        if (!isWorth) fallen = 0
        trial = null
        slow = dull = 0
        sinceRaise = Infinity
        return quality
      }
      if (quality >= tooMuch && sinceRaise > HELD) {
        tooMuch = Infinity
        respect = PATIENCE
      }
      if (slow > ENOUGH && quality > LEAST) {
        if (sinceRaise < HELD) {
          tooMuch = quality
          fallen = Math.max(fallen, quality)
          respect = Math.min(120, respect * 2)
          quality = before
        } else {
          fallen = Math.max(fallen, quality)
          quality = clamp(quality - (average > SLOW * 1.6 ? 0.2 : 0.1), LEAST, 1)
        }
        sinceRaise = Infinity
        slow = dull = 0
        // The frames that led here were drawn at the old quality and must not count against the new one.
        average = SLOW * 0.95
      } else if (turn > 0 && fallen === 0 && trusted > doubt) {
        trial = { coarse: average, sharp: average }
        fallen = quality
        quality = before = LEAST
        sinceRaise = 0
      } else if (fallen > 0 && dull > (quality > LEAST ? Math.max(PATIENCE, rest) : rest)) {
        // Browsers do not tell how often the screen shows a picture. Comparing with the time before the steps down was
        // rejected: that is when shaders are being compiled, and anything looks quick after it.
        trial = { coarse: average, sharp: 0 }
        before = quality
        quality = fallen
        sinceRaise = 0
      } else if (quality < 1) {
        const back = fallen < tooMuch ? fallen : 0
        const next = back || Math.min(1, Math.round(quality * 20 + 1) / 20)
        if (fine > (back ? HICCUP : next >= tooMuch ? respect : PATIENCE)) {
          before = quality
          quality = next
          fallen = 0
          fine = 0
          sinceRaise = 0
        }
      }
      return quality
    },
    moved() {
      turn = slow = fine = dull = 0
      tooMuch = Infinity
      respect = PATIENCE
      rest = ENOUGH
      if (trial) quality = before
      trial = null
    },
  }
}
