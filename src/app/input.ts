import type { Finger } from '../hands/grip.ts'
import type { Button, Hands } from '../hands/hands.ts'

const BUTTONS: Readonly<Record<number, Button>> = { 0: 'use', 1: 'pan', 2: 'look' }
const LINE_PX = 16

/** Everything the browser reports about fingers and keys, handed on in the words of the hands. */
export function listen(stage: HTMLElement, hands: Hands, otherKey: (code: string) => boolean): void {
  let active: number | null = null
  let latest: Finger | null = null

  const finger = (e: PointerEvent): Finger => (latest = {
    x: e.clientX, y: e.clientY, t: e.timeStamp / 1000, pressure: e.pressure || 0.5, shift: e.shiftKey, alt: e.altKey,
  })
  const lose = (): void => {
    active = null
    latest = null
    hands.lose()
  }

  stage.addEventListener('pointerdown', (e) => {
    if (active !== null) return
    active = e.pointerId
    stage.setPointerCapture(e.pointerId)
    hands.press(finger(e), e.button === 0 && e.ctrlKey ? 'look' : BUTTONS[e.button])
  })
  stage.addEventListener('pointermove', (e) => {
    if (active === null || active === e.pointerId) hands.point(finger(e))
  })
  stage.addEventListener('pointerup', (e) => {
    if (active !== e.pointerId) return
    active = null
    hands.lift(finger(e))
    // A finger that has left the glass points at nothing any more.
    if (e.pointerType === 'touch') lose()
  })
  stage.addEventListener('pointercancel', (e) => {
    if (active === e.pointerId) lose()
  })
  stage.addEventListener('pointerleave', () => {
    if (active === null) lose()
  })
  stage.addEventListener('contextmenu', (e) => e.preventDefault())
  // Middle click would start the browser's own scrolling.
  stage.addEventListener('mousedown', (e) => {
    if (e.button === 1) e.preventDefault()
  })

  addEventListener('wheel', (e) => {
    e.preventDefault()
    const k = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : 1
    // A pinch on the trackpad arrives as a wheel with the control key held down.
    if (e.ctrlKey || e.metaKey) hands.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY * k)) * 0.009), e.clientX, e.clientY)
    else hands.scroll(e.deltaX * k, e.deltaY * k)
  }, { passive: false })

  const key = (e: KeyboardEvent, down: boolean): void => {
    if (latest && (e.key === 'Shift' || e.key === 'Alt')) hands.point((latest = { ...latest, shift: e.shiftKey, alt: e.altKey }))
    const target = e.target instanceof HTMLElement ? e.target.closest('button, input') : null
    if (target && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Tab')) return
    const stroke = { code: e.code, down, repeat: e.repeat, shift: e.shiftKey, command: e.metaKey || e.ctrlKey }
    if (hands.key(stroke) || (down && !e.repeat && !stroke.command && otherKey(e.code))) e.preventDefault()
  }
  addEventListener('keydown', (e) => key(e, true))
  addEventListener('keyup', (e) => key(e, false))
  addEventListener('blur', lose)
}
