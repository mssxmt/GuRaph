import { describe, expect, test } from 'vitest'
import { bareVessel } from '../../src/core/fixture.ts'
import { HOVER, defaultProfile, radiusAt, wallPoint } from '../../src/core/geometry.ts'
import { CORE_V, LUT_N, elevationTable, sampleElevation } from '../../src/view/rays.ts'

const vessel = bareVessel(1, 'x', 0, 0, 0)

describe('elevationTable', () => {
  test('a ray from the core through a point of the wall reports that height', () => {
    const table = elevationTable(vessel.profile, vessel.height)
    for (const v of [0.05, 0.2, 0.4, 0.55, 0.7, 0.85, 0.97]) {
      const p = wallPoint(vessel, 0.3, v, 0)
      const dy = p[1] - (HOVER + CORE_V * vessel.height)
      const rho = Math.hypot(p[0], p[2])
      expect(sampleElevation(table, dy / Math.hypot(dy, rho)).v).toBeCloseTo(v, 2)
    }
  })

  test('rays above the lip leave through the mouth, rays under the foot are stopped by the base', () => {
    // Low and wide, so that there is a base to hit: most bodies end below in little more than a point.
    const table = elevationTable(vessel.profile.map((r) => 2 * r), vessel.height / 3)
    expect(sampleElevation(table, 0.99).v).toBeGreaterThan(1)
    expect(sampleElevation(table, -0.999).v).toBeLessThan(0)
  })

  test('grows without gaps from the foot to the mouth', () => {
    const table = elevationTable(vessel.profile, vessel.height)
    for (let i = 1; i < LUT_N; i++) expect(table[i * 4]!).toBeGreaterThanOrEqual(table[(i - 1) * 4]! - 1e-6)
  })

  test('a narrow neck hides the flared lip behind it', () => {
    const p = defaultProfile()
    for (let i = 0; i < p.length; i++) {
      const v = i / (p.length - 1)
      p[i] = v < 0.7 ? 0.7 : v < 0.8 ? 0.2 : 0.2 + (v - 0.8) * 6
    }
    const table = elevationTable(p, 2)
    const lip = { dy: (0.95 - CORE_V) * 2, r: radiusAt(p, 0.95) }
    const seen = sampleElevation(table, lip.dy / Math.hypot(lip.dy, lip.r)).v
    expect(seen).toBeLessThan(0.81)
  })

  test('gives the distance from the core to the wall', () => {
    const table = elevationTable(vessel.profile, vessel.height)
    expect(sampleElevation(table, 0).distance).toBeCloseTo(radiusAt(vessel.profile, CORE_V), 2)
  })
})
