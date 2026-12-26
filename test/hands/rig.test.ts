import { describe, expect, test } from 'vitest'
import type { Camera } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { HOVER, eyeOf, radiusAt } from '../../src/core/geometry.ts'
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
    const lip = HOVER + jar.height
    const scene = { stances: [stanceOf(jar)], links: [] }
    for (let i = 0; i < 60; i++) {
      const lens = lensOf(rig)
      const mouth = lens.spot([0, lip, 0])
      const hit = pick(lens, scene, mouth.x, mouth.y)
      rig.zoom(0.85, hit.kind === 'vessel' ? hit.point : [0, lip, 0])
      settle(rig, 0.2)
      if (eyeOf(rig.camera)[1] < lip - 0.1) break
    }
    const [x, y, z] = eyeOf(rig.camera)
    expect(y).toBeLessThan(lip)
    expect(Math.hypot(x, z)).toBeLessThan(radiusAt(jar.profile, (y - HOVER) / jar.height))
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

  describe('器の中', () => {
    const jar = { x: 1.5, z: -1, foot: 0.08, lip: 2.08, radiusAt: (y: number) => 0.7 - 0.2 * Math.abs(y - 1.1) }
    const isInside = (rig: Rig): boolean => {
      const [x, y, z] = eyeOf(rig.camera)
      return y > jar.foot && y < jar.lip && Math.hypot(x - jar.x, z - jar.z) < jar.radiusAt(y) - 0.05
    }

    test('入ると、手前の壁のすぐ内側から、星の向こうの壁を広く見る', () => {
      const rig = createRig(H)
      rig.enter(() => jar)
      settle(rig, 3)
      expect(isInside(rig)).toBe(true)
      expect(rig.camera.fov).toBeGreaterThan(2 * HOME.fov)
      expect(lensOf(rig).spot([jar.x, 1.1, jar.z]).x).toBeCloseTo(W / 2, 0)
    })

    test('胴が風で狭まる器では、底から喉を見上げる', () => {
      const throat = { ...jar, radiusAt: (y: number) => 0.3 + 0.4 * Math.abs(y - 1.1) }
      const rig = createRig(H)
      rig.enter(() => throat)
      settle(rig, 3)
      const [x, y, z] = eyeOf(rig.camera)
      expect(y).toBeLessThan(0.6)
      expect(rig.camera.pitch).toBeLessThan(-0.1)
      expect(Math.hypot(x - jar.x, z - jar.z)).toBeLessThan(throat.radiusAt(y) - 0.05)
    })

    test('遠くからは、ほかの器の頭上を越えて口から降りる。壁は抜けない', () => {
      for (const [yaw, distance] of [[0, 7.4], [0.4, 12], [0.8, 4]] as const) {
        const rig = createRig(H)
        rig.glide({ yaw, distance }, 0.1)
        settle(rig, 0.5)
        const isBehindWall = (): boolean => {
          const [x, y, z] = eyeOf(rig.camera)
          return y > jar.foot && y < jar.lip && Math.hypot(x - jar.x, z - jar.z) < jar.radiusAt(y)
        }
        /** Seconds spent low between the start and the mouth, where others would stand in the way. */
        let low = 0
        const pass = (): void => {
          let was = isBehindWall()
          let height = eyeOf(rig.camera)[1]
          for (let i = 0; i < 180; i++) {
            rig.step(1 / 60)
            const [x, y, z] = eyeOf(rig.camera)
            const is = isBehindWall()
            if (is !== was) expect(Math.max(y, height)).toBeGreaterThan(jar.lip - 0.12)
            const away = Math.hypot(x - jar.x, z - jar.z)
            if (away > 1 && away < 0.7 * distance && y < 2) low += 1 / 60
            was = is
            height = y
          }
        }
        rig.enter(() => jar)
        pass()
        expect(isInside(rig)).toBe(true)
        rig.enter(null)
        pass()
        expect(low).toBeLessThan(0.05)
        expect(rig.camera.distance).toBeCloseTo(distance, 2)
      }
    })

    test('どう動かしても、壁の外へも底の下へも出ない', () => {
      const rig = createRig(H)
      rig.enter(() => jar)
      settle(rig, 3)
      let seed = 5
      const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
      for (let i = 0; i < 3000; i++) {
        const r = random()
        if (r < 0.4) rig.orbit((random() - 0.5) * 500, (random() - 0.5) * 500)
        else if (r < 0.7) rig.pan((random() - 0.5) * 900, (random() - 0.5) * 900)
        else if (r < 0.9) rig.zoom(Math.exp(random() - 0.5), [2, 1, 0])
        else rig.release()
        rig.step(1 / 60)
        expect(isInside(rig)).toBe(true)
      }
    })

    test('壁が指についてくる向きに回る', () => {
      const rig = createRig(H)
      rig.enter(() => jar)
      settle(rig, 3)
      // On the far wall, right in the middle of the picture.
      const away = rig.camera.yaw + 0.5
      const p: Vec3 = [jar.x + Math.sin(away * 2 * Math.PI) * 0.7, 1.1, jar.z + Math.cos(away * 2 * Math.PI) * 0.7]
      const before = lensOf(rig).spot(p)
      rig.orbit(120, 60)
      settle(rig, 0.5)
      const now = lensOf(rig).spot(p)
      expect(now.x - before.x).toBeGreaterThan(60)
      expect(now.x - before.x).toBeLessThan(240)
      expect(now.y - before.y).toBeGreaterThan(20)
    })

    test('器が動けば一緒に動き、こねて細くなれば壁の内側に留まる', () => {
      const rig = createRig(H)
      let room = jar
      rig.enter(() => room)
      settle(rig, 3)
      room = { ...jar, x: -2, radiusAt: () => 0.3 }
      settle(rig, 1)
      const [x, , z] = eyeOf(rig.camera)
      expect(Math.hypot(x + 2, z - jar.z)).toBeLessThan(0.28)
    })

    test('出ると、入る前の景色へ戻る', () => {
      const rig = createRig(H)
      rig.orbit(200, 30)
      rig.release()
      settle(rig)
      const before = structuredClone(rig.camera)
      rig.enter(() => jar)
      settle(rig, 3)
      rig.orbit(300, 0)
      settle(rig, 1)
      rig.enter(null)
      settle(rig, 3)
      expect(rig.camera.distance).toBeCloseTo(before.distance, 3)
      rig.camera.target.forEach((x, i) => expect(x).toBeCloseTo(before.target[i]!, 3))
      expect(rig.camera.fov).toBeCloseTo(HOME.fov, 4)
    })

    test('寄り切ったあとも寄ろうとした分は、叶わなかった分として返る', () => {
      const rig = createRig(H)
      expect(rig.zoom(0.9, [0, 1, 0])).toBeCloseTo(1, 6)
      for (let i = 0; i < 80; i++) rig.zoom(0.9, [0, 1, 0])
      expect(rig.zoom(0.9, [0, 1, 0])).toBeCloseTo(0.9, 6)
      rig.enter(() => jar)
      settle(rig, 3)
      for (let i = 0; i < 20; i++) rig.zoom(1.1, null)
      expect(rig.zoom(1.1, null)).toBeCloseTo(1.1, 6)
    })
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
