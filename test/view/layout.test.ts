import { describe, expect, test } from 'vitest'
import { PROFILE_N } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { axisOf, radiusOf, stanceOf, wallOf } from '../../src/hands/stance.ts'
import { UNFOLDING, coreOf, insideOf, outlineOf, peepsOver, spireAt, unfolded, wallAtComb } from '../../src/view/layout.ts'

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

describe('an eye that goes into a vessel', () => {
  const at = (v: number, share: number): [number, number, number] => {
    const [x, y, z] = wallOf(pressed, 0.4, v)
    const [cx, cz] = axisOf(pressed, v)
    return [cx + (x - cx) * share, y, cz + (z - cz) * share]
  }

  test('is in it anywhere between the foot and the lip, also when the vessel sways', () => {
    for (const v of [0.05, 0.5, 0.95]) {
      expect(insideOf(pressed, at(v, 0))).toBe(1)
      expect(insideOf(pressed, at(v, 0.8))).toBe(1)
    }
  })

  test('is not in it beside, above or below', () => {
    expect(insideOf(pressed, at(0.5, 1.01))).toBe(0)
    expect(insideOf(pressed, at(0.5, 4))).toBe(0)
    expect(insideOf(pressed, at(1.1, 0))).toBe(0)
    expect(insideOf(pressed, at(-0.05, 0))).toBe(0)
  })

  test('sees a neighbour over the lip only if that one is tall or close enough', () => {
    const standing = (x: number, height: number) => stanceOf(Object.assign(bareVessel(1, '器', x, 0, 0), { height }), undefined)
    const at = standing(0, 1.5)
    const inside = { at, eye: [0, at.y + 0.75, 0] as [number, number, number] }
    expect(peepsOver(standing(3, 1.5), inside)).toBe(false)
    expect(peepsOver(standing(3, 6), inside)).toBe(true)
    expect(peepsOver(standing(1.4, 2.4), inside)).toBe(true)
  })

  test('comes in by degrees while it passes the wall or the lip', () => {
    for (const eye of [at(0.5, 0.97), at(1.01, 0)]) {
      expect(insideOf(pressed, eye)).toBeGreaterThan(0)
      expect(insideOf(pressed, eye)).toBeLessThan(1)
    }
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
