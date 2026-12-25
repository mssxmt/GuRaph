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
  /** Time between two frames when the steps down began. */
  let began = 0
  /** And when they had changed nothing: that is how often this screen shows a picture, however quickly it is drawn. */
  let turn = 0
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
      if (quality >= tooMuch && sinceRaise > HELD) {
        tooMuch = Infinity
        respect = PATIENCE
      }
      if (slow > ENOUGH && quality > LEAST) {
        if (sinceRaise < HELD) {
          tooMuch = quality
          respect = Math.min(120, respect * 2)
          quality = before
        } else {
          if (fallen === 0) began = average
          fallen = Math.max(fallen, quality)
          quality = clamp(quality - (average > SLOW * 1.6 ? 0.2 : 0.1), LEAST, 1)
        }
        sinceRaise = Infinity
        slow = 0
        // The frames that led here were drawn at the old quality and must not count against the new one.
        average = SLOW * 0.95
      } else if (slow > ENOUGH && fallen > 0 && average > began * 0.9) {
        // Asking the screen how often it shows a picture was not possible: browsers do not tell. A first step down that
        // changes nothing proves little either, as a picture that is late waits for the next turn of the screen.
        turn = average
        quality = fallen
        fallen = 0
        slow = 0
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
      turn = slow = fine = 0
      tooMuch = Infinity
      respect = PATIENCE
    },
  }
}
