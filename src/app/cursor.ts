import { CLAY_SPECS } from '../core/contract.ts'
import type { Held } from '../hands/tray.ts'

/** Drawn by the system, not by us: a cursor painted on the canvas lags a frame behind the hand and feels like mud. */
export function cursorFor(held: Held, pressed: boolean): string {
  const r = pressed ? 6 : 8.5
  const [red, green, blue] = CLAY_SPECS[held.clay]!.light.map((c) => Math.round(255 * Math.min(1, c) ** (1 / 2.2)))
  const inside = {
    hand: '<circle cx="16" cy="16" r="1.4" fill="#fff" stroke="none"/>',
    earth: `<circle cx="16" cy="16" r="${pressed ? 3.4 : 2.8}" fill="rgb(${red},${green},${blue})" stroke="none"/>`,
    water: '<path d="M12.6 16.4q1.7-1.9 3.4 0t3.4 0"/>',
    fire: '<path d="M16 19.4v-6.6M14.2 14.6l1.8-1.9 1.8 1.9"/>',
    wind: '<path d="M11.8 16h8.4M18 13.9l2.2 2.1-2.2 2.1"/>',
    void: '',
  }[held.element]
  const ring = `<circle cx="16" cy="16" r="${r}"${held.element === 'void' ? ' stroke-dasharray="3.2 2.2"' : ''}/>`
  const shape = `${ring}${inside}`
  // A dark halo under a light line reads on the white room and in the furnace alike.
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" fill="none">` +
    `<g stroke="#0b0f14" stroke-opacity=".42" stroke-width="2.6">${shape}</g><g stroke="#fff" stroke-width="1.1">${shape}</g></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, crosshair`
}
