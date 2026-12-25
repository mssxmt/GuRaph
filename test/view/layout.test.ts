import { describe, expect, test } from 'vitest'
import { PROFILE_N } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { radiusOf, stanceOf, wallOf } from '../../src/hands/stance.ts'
import { UNFOLDING, coreOf, outlineOf, spireAt, unfolded, wallAtComb } from '../../src/view/layout.ts'

const pressed = stanceOf(bareVessel(1, '器', 1, 2, 0), undefined, { lift: 0.3, bendX: 0.2, bendZ: -0.1, squash: 0.25 })

describe('what the eye sees and what a finger hits', () => {
  test('a needle rests on the very wall that a finger would touch, however the vessel is bent', () => {
    for (const v of [0, 0.4, 1]) {
      const [x, y, z] = wallAtComb(pressed, v, 0)
      const wall = wallOf(pressed, 0.75, v)
      expect([x, y, z]).toEqual(wall)
    }
  })

  test('the star stays on the axis of a swaying vessel', () => {
    const [x, , z] = coreOf(pressed)
    const wall = [wallOf(pressed, 0.25, 0.55), wallOf(pressed, 0.75, 0.55)]
    expect(x).toBeCloseTo((wall[0]![0] + wall[1]![0]) / 2)
    expect(z).toBeCloseTo((wall[0]![2] + wall[1]![2]) / 2)
  })
})

describe('a vessel that is being born', () => {
  test('starts as the spire it was pulled up as and ends as itself', () => {
    const last = PROFILE_N - 1
    const spire = outlineOf(pressed, unfolded(0))
    expect(spire[last]).toBeCloseTo(spireAt(1))
    const vessel = outlineOf(pressed, unfolded(UNFOLDING))
    expect(vessel[last]).toBeCloseTo(radiusOf(pressed, 1))
    expect(vessel[20]).toBeCloseTo(radiusOf(pressed, 20 / last))
  })

  test('opens a little too far before it comes to rest', () => {
    const ages = Array.from({ length: 60 }, (_, i) => unfolded((i / 60) * UNFOLDING))
    expect(Math.max(...ages)).toBeGreaterThan(1.02)
    expect(Math.abs(unfolded(UNFOLDING - 1e-6) - 1)).toBeLessThan(0.01)
  })

  test('never closes up entirely', () => {
    for (let age = 0; age < UNFOLDING; age += 0.05) expect(Math.min(...outlineOf(pressed, unfolded(age)))).toBeGreaterThan(0.01)
  })
})
