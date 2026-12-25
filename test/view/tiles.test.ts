import { describe, expect, test } from 'vitest'
import { CLAY_SPECS } from '../../src/core/contract.ts'
import { ELEMENTS, MARKS, createTray } from '../../src/hands/tray.ts'
import { SPECIMEN } from '../../src/view/shaders/tiles.ts'
import { heldClay, keyOf, specimenOf } from '../../src/view/tiles.ts'

function trayWith(element: (typeof ELEMENTS)[number], clay: 0 | 1 | 2 | 3 | 4 | 5, mark: (typeof MARKS)[number]) {
  const tray = createTray()
  for (let i = 0; i < 90; i++)
    tray.step(1 / 30, { width: 1600, height: 1000, held: { element, clay, mark }, pointer: { x: 800, y: 990 }, busy: false, hidden: false })
  return tray.tiles
}

describe('the samples in the tray', () => {
  test('show the keys that take them in hand, in the order of the tray', () => {
    const keys = trayWith('earth', 0, 'line').map((t) => keyOf(t.face)).join('')
    expect(keys).toBe('123456' + 'QWERTY' + 'ASDF')
  })

  test('the lump of earth is made of the clay that is held', () => {
    for (const { id } of CLAY_SPECS) {
      const tiles = trayWith('earth', id, 'rope')
      const held = heldClay(tiles)
      expect(held).toBe(id)
      expect(specimenOf({ kind: 'element', element: 'earth' }, held)).toEqual([SPECIMEN.earth, id])
    }
  })

  test('every tile has a specimen of its own', () => {
    const tiles = trayWith('earth', 3, 'comb')
    const seen = new Set(tiles.map((t) => specimenOf(t.face, 3).join(':')))
    // The lump of earth and the marks share the clay, never the form.
    expect(seen.size).toBe(tiles.length)
  })
})
