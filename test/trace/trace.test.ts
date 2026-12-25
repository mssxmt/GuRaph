import { describe, expect, test } from 'vitest'
import type { Runtime, VesselRuntime } from '../../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { createWorkshop } from '../../src/core/workshop.ts'
import { Listener } from '../../src/trace/listener.ts'
import { lens } from '../../src/trace/project.ts'
import { noteName } from '../../src/trace/units.ts'
import { cameraRay } from '../../src/core/geometry.ts'

const at = (phase: number, burning = true): Runtime => ({
  time: 0, beat: 0, playing: true, embers: [], streams: new Map(), level: 0,
  vessels: new Map([[1, {
    phase, rate: 0.5, burning, glow: 1, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0,
    gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
  } satisfies VesselRuntime]]),
})

function bench(): { shop: ReturnType<typeof createWorkshop>; hz: Float32Array } {
  const world = { ...fixtureWorld(), links: [] }
  const v = bareVessel(1, '試', 0, 0, 0)
  const t = teethOf(v, world)
  dab(v.field, 0, 0.1, t.v[10]!, 0.9, 0.02)
  dab(v.field, 3, 0.5, t.v[20]!, 0.6, 0.02)
  dab(v.field, 0, 0.99, t.v[12]!, 0.9, 0.02)
  return { shop: createWorkshop({ ...world, vessels: [v] }), hz: t.hz }
}

describe('following the comb', () => {
  test('reports every mark exactly once per turn, however uneven the frames are', () => {
    const { shop, hz } = bench()
    const ear = new Listener(shop)
    const heard: number[] = []
    for (let p = 0; p < 3; p += 0.004 + 0.02 * ((p * 7.3) % 1)) heard.push(...ear.follow(at(p), shop).map((s) => s.hz))
    heard.push(...ear.follow(at(3), shop).map((s) => s.hz))
    expect(heard).toHaveLength(9)
    expect(heard.slice(0, 3)).toEqual([hz[10], hz[20], hz[12]])
  })

  test('hears nothing while the vessel is unlit, and new marks as soon as they are made', () => {
    const { shop, hz } = bench()
    const ear = new Listener(shop)
    ear.follow(at(0, false), shop)
    expect(ear.follow(at(0.3, false), shop)).toEqual([])
    shop.lay(1, 5, { u: 0.4, v: teethOf(shop.vessel(1)!, shop.world).v[15]! }, { u: 0.4, v: teethOf(shop.vessel(1)!, shop.world).v[15]! })
    expect(ear.follow(at(0.45), shop).map((s) => [s.clay, s.hz])).toEqual([[5, hz[15]]])
  })

  test('a scan counts what is written', () => {
    const { shop, hz } = bench()
    const reading = new Listener(shop).survey(1, 4)
    expect(reading).toMatchObject({ marks: 3, clays: 2, density: 0.75, lowest: hz[10], highest: hz[20] })
  })
})

test('note names carry their deviation only when it can be heard', () => {
  expect(noteName(440)).toBe('A4')
  expect(noteName(261.6256)).toBe('C4')
  expect(noteName(440 * 2 ** (31 / 1200))).toBe('A4+31')
})

test('a point projects to where the view would draw it', () => {
  const camera = { target: [0.3, 1, -0.2] as [number, number, number], yaw: 0.1, pitch: 0.05, distance: 6, fov: 0.1 }
  const { origin, dir } = cameraRay(camera, 1.6, 0.4, -0.3)
  const spot = lens(camera, 1600, 1000)([origin[0] + dir[0] * 7, origin[1] + dir[1] * 7, origin[2] + dir[2] * 7])
  expect(spot.x).toBeCloseTo(800 + 0.4 * 800, 3)
  expect(spot.y).toBeCloseTo(500 + 0.3 * 500, 3)
})
