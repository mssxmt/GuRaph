import type { App } from '../app/app.ts'
import type { Contact } from '../core/contract.ts'
import type { Ghost } from './ghost.ts'

/** Shows the finger of somebody who is not there, and makes it step back whenever the player reaches in. */
export function lendFinger(app: Pick<App, 'contacts' | 'onFrame'>, ghost: Ghost, by: string): void {
  let finger: Contact | null = null
  app.onFrame((dt, frame) => {
    ghost.step(dt)
    const next = ghost.contact(frame.runtime)
    if (finger && !next) app.contacts.splice(app.contacts.indexOf(finger), 1)
    else if (next && !finger) app.contacts.push(next)
    else if (next && finger) app.contacts[app.contacts.indexOf(finger)] = next
    finger = next
    if (next) next.by = by
  })

  // In the capture phase, so that the machine has let go before the player's own hand takes hold.
  const held = new Set<number>()
  addEventListener('pointerdown', (e) => {
    held.add(e.pointerId)
    ghost.yield()
  }, true)
  const release = (e: PointerEvent): void => {
    held.delete(e.pointerId)
    if (held.size === 0) ghost.resume()
  }
  addEventListener('pointerup', release, true)
  addEventListener('pointercancel', release, true)
  addEventListener('keydown', () => {
    ghost.yield()
    if (held.size === 0) ghost.resume()
  }, true)
}
