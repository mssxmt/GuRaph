import { describe, expect, test } from 'vitest'
import { COLS, COMB_ANGLE, PROFILE_N } from '../../src/core/contract.ts'
import { bareVessel, dab } from '../../src/core/fixture.ts'
import { columnAt } from '../../src/core/geometry.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { Needles } from '../../src/view/needles.ts'

const tuning = { scale: 'ritsu', root: 0 } as const

function setup(u: number, tooth: number) {
  const vessel = bareVessel(1, 'x', 0, 0, 0)
  const teeth = teethOf(vessel, tuning)
  dab(vessel.field, 0, u, teeth.v[tooth]!, 1, 0.02)
  return { vessel, needles: new Needles(teeth), profile: vessel.profile }
}

describe('Needles', () => {
  test('only the needle whose tooth meets the mark lights up, at the moment the mark reaches the comb', () => {
    const { vessel, needles } = setup(0.25, 12)
    needles.step(vessel, 0, 0.2, 1 / 60)
    expect(needles.energy[12]!).toBeLessThan(0.05)
    needles.step(vessel, 0, 0.255, 1 / 60)
    expect(needles.energy[12]!).toBeGreaterThan(0.5)
    expect(needles.energy[11]!).toBeLessThan(0.15)
    expect(needles.energy[13]!).toBeLessThan(0.15)
  })

  test('fades after the mark has gone', () => {
    const { vessel, needles } = setup(0.25, 12)
    needles.step(vessel, 0, 0.255, 1 / 60)
    const lit = needles.energy[12]!
    for (let i = 0; i < 90; i++) needles.step(vessel, 0, 0.6, 1 / 60)
    expect(needles.energy[12]!).toBeLessThan(lit * 0.1)
  })

  test('catches a nick that passed between two frames', () => {
    const vessel = bareVessel(1, 'x', 0, 0, 0)
    const teeth = teethOf(vessel, tuning)
    dab(vessel.field, 3, 0.5, teeth.v[20]!, 1, 0.003)
    const needles = new Needles(teeth)
    needles.step(vessel, 0, 0.45, 1 / 60)
    needles.step(vessel, 0, 0.56, 1 / 60)
    expect(needles.energy[20]!).toBeGreaterThan(0.5)
  })

  test('takes the colour of the clay it touches', () => {
    const vessel = bareVessel(1, 'x', 0, 0, 0)
    const teeth = teethOf(vessel, tuning)
    dab(vessel.field, 5, 0.5, teeth.v[20]!, 1, 0.02)
    const needles = new Needles(teeth)
    needles.step(vessel, 0, 0.505, 1 / 60)
    const [r, , b] = [needles.color[60]!, needles.color[61]!, needles.color[62]!]
    expect(b).toBeGreaterThan(r * 3)
  })

  test('reads the column the geometry says is under the comb, twist included', () => {
    const vessel = bareVessel(1, 'x', 0, 0, 0)
    const teeth = teethOf(vessel, tuning)
    const v = teeth.v[30]!
    const twist = 0.3
    dab(vessel.field, 0, columnAt(COMB_ANGLE, v, twist, 0.4), v, 1, 0.02)
    const needles = new Needles(teeth)
    needles.step(vessel, twist, 0.4 + 2 / COLS, 1 / 60)
    expect(needles.energy[30]!).toBeGreaterThan(0.5)
  })
})

test('the profile the fixture uses has the contract length', () => {
  expect(bareVessel(1, 'x', 0, 0, 0).profile.length).toBe(PROFILE_N)
})
