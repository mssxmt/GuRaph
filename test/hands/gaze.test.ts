import { describe, expect, test } from 'vitest'
import type { Camera, Vessel, World } from '../../src/core/contract.ts'
import { bareVessel, fixtureWorld } from '../../src/core/fixture.ts'
import { eyeOf, wheelRadius } from '../../src/core/geometry.ts'
import { type Vec3, TAU, cross, dot, normalize, sub } from '../../src/core/math.ts'
import { HOME } from '../../src/hands/rig.ts'
import { createGaze } from '../../src/hands/gaze.ts'

/** Where a point lands in the picture, -1 … 1 from edge to edge. Null behind the camera. */
function lands(c: Camera, aspect: number, p: Vec3): [number, number] | null {
  const eye = eyeOf(c)
  const forward = normalize(sub(c.target, eye))
  const right = normalize(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)
  const d = sub(p, eye)
  const depth = dot(d, forward)
  if (depth <= 0.02) return null
  const h = Math.tan((c.fov * TAU) / 2)
  return [dot(d, right) / (depth * h * aspect), dot(d, up) / (depth * h)]
}
const isInside = (c: Camera, aspect: number, v: Vessel): boolean => {
  const r = Math.max(...v.profile)
  for (const y of [0.05, v.height * 0.5, v.height])
    for (let k = 0; k < 8; k++) {
      const at = lands(c, aspect, [v.x + Math.sin((k / 8) * TAU) * r, y, v.z + Math.cos((k / 8) * TAU) * r])
      if (!at || Math.abs(at[0]) > 1 || Math.abs(at[1]) > 1) return false
    }
  return true
}
const crowd = (): World => ({
  ...fixtureWorld(),
  vessels: Array.from({ length: 8 }, (_, i) => ({ ...bareVessel(i + 1, `${i}`, (i % 4) * 2.6 - 3.9, -Math.floor(i / 4) * 3, 1), height: 1 + (i % 3) * 0.6 })),
})
const one = (): World => ({ ...fixtureWorld(), vessels: [bareVessel(1, '壺', 0, 0, 1)] })
const CLOSE: Camera = { target: [-2.9, 0.7, -1.2], yaw: 0.05, pitch: 0.03, distance: 1.4, fov: 0.095 }

const frames = function* (world: World, start: Camera, screen: number, film: number, seconds: number): Generator<{ t: number; camera: Camera }> {
  const gaze = createGaze({ start, world, screen, film, seconds })
  for (let k = 0; k < seconds * 60; k++) yield { t: k / 60, camera: gaze(k / 60) }
}

describe('the camera of a film', () => {
  test('begins with exactly what is on the screen', () => {
    for (const start of [HOME, CLOSE]) {
      const first = createGaze({ start, world: fixtureWorld(), screen: 1.6, film: 16 / 9, seconds: 30 })(0)
      const was = eyeOf(start)
      eyeOf(first).forEach((x, i) => expect(x).toBeCloseTo(was[i]!, 6))
      expect(first.yaw).toBeCloseTo(start.yaw, 6)
      expect(first.pitch).toBeCloseTo(start.pitch, 6)
    }
  })

  test('in an upright film, whoever was on the screen is still in the first picture', () => {
    const world = fixtureWorld()
    const wide: Camera = { ...HOME, distance: 13, target: [0, 0.9, 0] }
    const seen = world.vessels.filter((v) => isInside(wide, 1.6, v))
    expect(seen).toHaveLength(3)
    const first = createGaze({ start: wide, world, screen: 1.6, film: 9 / 16, seconds: 30 })(0)
    for (const v of seen) expect(isInside(first, 9 / 16, v), v.name).toBe(true)
  })

  test('a single vessel stays about as large as it was', () => {
    const last = createGaze({ start: HOME, world: one(), screen: 1.6, film: 16 / 9, seconds: 30 })(29)
    expect(last.distance).toBeGreaterThan(HOME.distance * 0.8)
    expect(last.distance).toBeLessThan(HOME.distance * 1.2)
  })

  test('soon shows the whole room and keeps it in the picture, whatever the format', () => {
    for (const world of [one(), fixtureWorld(), crowd()])
      for (const film of [16 / 9, 9 / 16])
        for (const start of [HOME, CLOSE])
          for (const { t, camera } of frames(world, start, 1.6, film, 60)) {
            if (t < 16) continue
            for (const v of world.vessels) if (!isInside(camera, film, v)) throw new Error(`${v.name} is outside at ${t.toFixed(1)} s, format ${film.toFixed(2)}`)
          }
  })

  test('goes neither through a vessel nor under the floor', () => {
    const between: Camera = { target: [1.3, 0.8, -3], yaw: 0, pitch: 0.02, distance: 1.2, fov: 0.095 }
    const world = crowd()
    for (const start of [CLOSE, between])
      for (const { t, camera } of frames(world, start, 1.6, 16 / 9, 40)) {
        const [x, y, z] = eyeOf(camera)
        if (y < 0.02) throw new Error(`under the floor at ${t} s`)
        for (const v of world.vessels) {
          const away = Math.hypot(x - v.x, z - v.z) - Math.max(...v.profile)
          if (away < 0.05 && y < v.height + 0.1) throw new Error(`inside ${v.name} at ${t} s`)
        }
      }
  })

  test('travels slowly and without a jerk', () => {
    const path = [...frames(fixtureWorld(), HOME, 1.6, 16 / 9, 60)].map(({ camera }) => eyeOf(camera))
    let fastest = 0
    let hardest = 0
    for (let i = 2; i < path.length; i++) {
      const v1 = sub(path[i]!, path[i - 1]!)
      const v0 = sub(path[i - 1]!, path[i - 2]!)
      fastest = Math.max(fastest, Math.hypot(...v1) * 60)
      hardest = Math.max(hardest, Math.hypot(...sub(v1, v0)) * 3600)
    }
    expect(fastest).toBeLessThan(1.6)
    expect(hardest).toBeLessThan(0.6)
    // But it does travel.
    expect(Math.hypot(...sub(path.at(-1)!, path[0]!))).toBeGreaterThan(2)
  })

  test('has something to look at in an empty room', () => {
    const c = createGaze({ start: HOME, world: { ...fixtureWorld(), vessels: [] }, screen: 1.6, film: 16 / 9, seconds: 10 })(5)
    expect([c.distance, c.yaw, c.pitch, ...c.target].every(Number.isFinite)).toBe(true)
  })

  test('the wheels are wholly in the picture too', () => {
    const world = one()
    world.vessels[0]!.beats = 32
    const c = createGaze({ start: CLOSE, world, screen: 1.6, film: 9 / 16, seconds: 40 })(30)
    const r = wheelRadius(32)
    for (let k = 0; k < 12; k++) {
      const at = lands(c, 9 / 16, [Math.sin((k / 12) * TAU) * r, 0, Math.cos((k / 12) * TAU) * r])!
      expect(Math.abs(at[0])).toBeLessThan(1)
    }
  })
})
