import { describe, expect, test } from 'vitest'
import type { Camera } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { eyeOf, radiusAt } from '../../src/core/geometry.ts'
import type { Vec3 } from '../../src/core/math.ts'
import { createLens } from '../../src/hands/lens.ts'
import { pick } from '../../src/hands/pick.ts'
import { HOME, type Rig, createRig } from '../../src/hands/rig.ts'
import { stanceOf } from '../../src/hands/stance.ts'

const W = 1600
const H = 1000
const settle = (rig: Rig, seconds = 2): void => {
  for (let i = 0; i < seconds * 60; i++) rig.step(1 / 60)
}
const lensOf = (rig: Rig) => createLens(rig.camera, W, H)

describe('視点', () => {
  test('寄っても、指している点は画面の同じ場所に留まる', () => {
    const rig = createRig(H)
    const p: Vec3 = [0.7, 1.3, 0.4]
    const before = lensOf(rig).spot(p)
    rig.zoom(0.4, p)
    for (let i = 0; i < 30; i++) {
      rig.step(1 / 60)
      const now = lensOf(rig).spot(p)
      expect(Math.hypot(now.x - before.x, now.y - before.y)).toBeLessThan(0.5)
    }
    expect(lensOf(rig).spot(p).depth).toBeLessThan(before.depth * 0.5)
  })

  test('床を送ると、床が指についてくる', () => {
    const rig = createRig(H)
    settle(rig, 0.1)
    const from = lensOf(rig).floor(800, 700)!
    rig.pan(120, 0)
    settle(rig)
    const now = lensOf(rig).spot([from[0], 0, from[1]])
    expect(now.x - 800).toBeGreaterThan(90)
    expect(now.x - 800).toBeLessThan(170)
  })

  test('どう動かしても、目は床の下に潜らず、数値も壊れない', () => {
    const rig = createRig(H)
    let seed = 1
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
    let lowest = Infinity
    for (let i = 0; i < 4000; i++) {
      const r = random()
      if (r < 0.3) rig.orbit((random() - 0.5) * 400, (random() - 0.5) * 400)
      else if (r < 0.5) rig.pan((random() - 0.5) * 900, (random() - 0.5) * 900)
      else if (r < 0.8) rig.zoom(Math.exp((random() - 0.5) * 1.5), [random() * 6 - 3, random() * 2, random() * 6 - 3])
      else if (r < 0.82) rig.release()
      rig.step(1 / 60)
      const eye = eyeOf(rig.camera)
      expect(eye.every(Number.isFinite)).toBe(true)
      lowest = Math.min(lowest, eye[1])
    }
    expect(lowest).toBeGreaterThan(0.05)
  })

  test('口を指して寄り続けると、器の中に入れる', () => {
    const rig = createRig(H)
    rig.orbit(0, 160)
    rig.release()
    settle(rig)
    const jar = bareVessel(1, '薄氷', 0, 0, 0)
    const scene = { stances: [stanceOf(jar)], links: [] }
    for (let i = 0; i < 60; i++) {
      const lens = lensOf(rig)
      const mouth = lens.spot([0, 2.08, 0])
      const hit = pick(lens, scene, mouth.x, mouth.y)
      rig.zoom(0.85, hit.kind === 'vessel' ? hit.point : [0, 2, 0])
      settle(rig, 0.2)
      if (eyeOf(rig.camera)[1] < 2) break
    }
    const [x, y, z] = eyeOf(rig.camera)
    expect(y).toBeLessThan(2.08)
    expect(Math.hypot(x, z)).toBeLessThan(radiusAt(jar.profile, (y - 0.08) / 2))
  })

  test('回して放すと惰性で回り続け、やがて静かに止まる', () => {
    const rig = createRig(H)
    for (let i = 0; i < 6; i++) {
      rig.orbit(24, 0)
      rig.step(1 / 60)
    }
    rig.release()
    const thrown = rig.camera.yaw
    settle(rig, 0.4)
    const later = rig.camera.yaw
    expect(Math.abs(later - thrown)).toBeGreaterThan(0.01)
    settle(rig, 4)
    const rest = rig.camera.yaw
    settle(rig, 0.5)
    expect(Math.abs(rig.camera.yaw - rest)).toBeLessThan(1e-4)
  })

  test('止めてから放すと、惰性は残らない', () => {
    const rig = createRig(H)
    for (let i = 0; i < 6; i++) {
      rig.orbit(24, 0)
      rig.step(1 / 60)
    }
    settle(rig, 0.4)
    rig.release()
    const held = rig.camera.yaw
    settle(rig, 1)
    expect(Math.abs(rig.camera.yaw - held)).toBeLessThan(0.002)
  })

  test('高く上がったものを追って目が上がり、手で動かしている間も、離れるときも、画面は飛ばない', () => {
    const rig = createRig(H)
    settle(rig, 0.2)
    const rest = structuredClone(rig.camera)
    const p: Vec3 = [0.3, 4.4, 0]
    expect(lensOf(rig).spot(p).y).toBeLessThan(0)
    let last = rig.camera.target[1]
    let leap = 0
    const pass = (seconds: number, each: (i: number) => void = () => {}): void => {
      for (let i = 0; i < seconds * 60; i++) {
        each(i)
        rig.step(1 / 60)
        leap = Math.max(leap, Math.abs(rig.camera.target[1] - last))
        last = rig.camera.target[1]
      }
    }
    rig.heed(p)
    pass(1.5)
    expect(lensOf(rig).spot(p).y).toBeGreaterThan(0.05 * H)
    pass(0.3, () => rig.orbit(8, 0))
    rig.release()
    rig.glide({ distance: 7 })
    pass(1.5)
    rig.heed(null)
    pass(2)
    expect(leap).toBeLessThan(0.2)
    expect(rig.camera.target[1]).toBeCloseTo(rest.target[1], 2)
  })

  test('全体を見渡すと、すべての器が画面いっぱいに、試料の列にかからず収まる', () => {
    const crowd = [
      { x: -5, z: -3, radius: 1.2, girth: 0.8, height: 2 },
      { x: 4, z: 2, radius: 1, girth: 0.9, height: 3 },
      { x: 0, z: 0, radius: 1, girth: 0.5, height: 1 },
    ]
    const row = [-6, -2, 2, 6].map((x) => ({ x, z: 0, radius: 1.4, girth: 0.7, height: 1.6 }))
    const column = [-6, -2, 2, 6].map((z) => ({ x: 0, z, radius: 1.4, girth: 0.7, height: 1.6 }))
    for (const things of [crowd, row, column])
      for (const width of [W, H * 0.8, H * 2.4])
        for (const yaw of [0, 0.3]) {
          const rig = createRig(H)
          rig.glide({ yaw }, 0.1)
          settle(rig, 0.5)
          rig.behold(things, width / H)
          settle(rig, 3)
          const lens = createLens(rig.camera, width, H)
          const at = things.flatMap((t) =>
            [[t.radius, 0], [t.girth, t.height]].flatMap(([r, y]) =>
              [[r!, 0], [-r!, 0], [0, r!], [0, -r!]].map(([dx, dz]) => lens.spot([t.x + dx!, y!, t.z + dz!])),
            ),
          )
          const [xs, ys] = [at.map((s) => s.x / width), at.map((s) => s.y / H)]
          expect(Math.min(...xs)).toBeGreaterThan(0.08)
          expect(Math.max(...xs)).toBeLessThan(0.88)
          expect(Math.min(...ys)).toBeGreaterThan(0.2)
          expect(Math.max(...ys)).toBeLessThan(0.85)
          expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeGreaterThan(0.5)
        }
  })

  test('滑っていく視点は静かに動き出し、行き先でぴたりと止まる', () => {
    const rig = createRig(H)
    rig.glide({ target: [2, 1, 0], distance: 5 })
    rig.step(1 / 60)
    const first = rig.camera.target[0]
    for (let i = 0; i < 30; i++) rig.step(1 / 60)
    const middle = rig.camera.target[0]
    rig.step(1 / 60)
    expect(first).toBeLessThan((rig.camera.target[0] - middle) / 4)
    settle(rig, 2)
    expect(rig.camera.target).toEqual([2, 1, 0])
    expect(rig.camera.distance).toBeCloseTo(5, 6)
  })

  describe('人に預ける', () => {
    // Below the floor's edge of what a hand may reach, and through a long lens.
    const theirs = (): Camera => ({ target: [1, 1.4, -2], yaw: 0.31, pitch: -0.03, distance: 9, fov: 0.03 })

    test('預けた相手の言うとおりに映し、手の届かない低さや望遠でも曲げない', () => {
      const rig = createRig(H)
      rig.lead(theirs)
      rig.step(1 / 60)
      expect(rig.isLed).toBe(true)
      expect(rig.camera).toEqual(theirs())
    })

    test('触るとその場から手に戻り、絵は跳ばない', () => {
      const rig = createRig(H)
      rig.lead(theirs)
      settle(rig, 0.5)
      rig.pan(0, 0)
      expect(rig.isLed).toBe(false)
      let before = eyeOf(rig.camera)
      let fov = rig.camera.fov
      for (let i = 0; i < 180; i++) {
        rig.step(1 / 60)
        const eye = eyeOf(rig.camera)
        expect(Math.hypot(eye[0] - before[0], eye[1] - before[1], eye[2] - before[2])).toBeLessThan(0.16)
        expect(Math.abs(rig.camera.fov - fov)).toBeLessThan(0.006)
        before = eye
        fov = rig.camera.fov
      }
      expect(rig.camera.fov).toBeCloseTo(HOME.fov, 4)
      expect(eyeOf(rig.camera)[1]).toBeGreaterThan(0)
    })

    test('どこかへ送ると、預けた相手はそこで降りる', () => {
      const rig = createRig(H)
      let asked = 0
      rig.lead(() => (asked++, theirs()))
      settle(rig, 0.2)
      rig.glide({ target: [2, 1, 0], distance: 5 })
      const until = asked
      settle(rig, 2)
      expect(asked).toBe(until)
      expect(rig.camera.target).toEqual([2, 1, 0])
    })
  })
})
