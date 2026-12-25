import { describe, expect, test, vi } from 'vitest'
import { eyeOf } from '../../src/core/geometry.ts'
import { TAU } from '../../src/core/math.ts'
import { clearanceOf } from '../../src/hands/stance.ts'
import { H, W, type Stage, clayOn, createStage, jar, world } from './stage.ts'

const isIn = (stage: Stage, id: number): boolean => clearanceOf(stage.stance(id), eyeOf(stage.hands.rig.camera)) < 0
const middle = { x: W / 2, y: H / 2 }
const tapKey = (stage: Stage, code: string): void => {
  const stroke = { code, repeat: false, shift: false, command: false }
  stage.hands.key({ ...stroke, down: true })
  stage.hands.key({ ...stroke, down: false })
}
/** The pointer rests there, so that the hands know what is under it. */
const pointAt = (stage: Stage, p: { x: number; y: number }): void => {
  stage.hands.point({ ...p, t: 0, pressure: 0, shift: false, alt: false })
  stage.wait(0.1)
}

describe('器の中に入る', () => {
  test('指している器に鍵一つで入り、もう一度で元の景色に戻る', () => {
    const stage = createStage(world(jar(1, -2), jar(2, 2)))
    const before = structuredClone(stage.hands.rig.camera)
    pointAt(stage, stage.wall(2, 0, 0.5))
    tapKey(stage, 'KeyN')
    stage.wait(3)
    expect(stage.hands.within).toBe(2)
    expect(isIn(stage, 2)).toBe(true)
    tapKey(stage, 'KeyN')
    stage.wait(3)
    expect(stage.hands.within).toBeNull()
    expect(isIn(stage, 2)).toBe(false)
    expect(stage.hands.rig.camera.distance).toBeCloseTo(before.distance, 2)
  })

  test('何も指していなければ、画面の真ん中に近い器に入る', () => {
    const stage = createStage(world(jar(1, -3), jar(2, 0.4)))
    pointAt(stage, { x: W / 2, y: 40 })
    tapKey(stage, 'KeyN')
    stage.wait(3)
    expect(stage.hands.within).toBe(2)
  })

  test('器が一つも無ければ、何も起きない', () => {
    const stage = createStage(world())
    tapKey(stage, 'KeyN')
    stage.wait(1)
    expect(stage.hands.within).toBeNull()
  })

  test('壁に寄り切ってもなお寄り続けると、壁を抜けて中に入る。寄り切っただけでは入らない', () => {
    const stage = createStage()
    const p = stage.wall(1, 0, 0.5)
    let rounds = 0
    while (stage.hands.rig.camera.distance > 0.9 && rounds++ < 200) {
      stage.hands.zoom(0.93, p.x, p.y)
      stage.wait(1 / 60)
    }
    stage.wait(1)
    for (let i = 0; i < 60; i++) {
      stage.hands.zoom(0.99, p.x, p.y)
      stage.wait(1)
    }
    expect(stage.hands.within).toBeNull()
    for (let i = 0; i < 90 && stage.hands.within === null; i++) {
      stage.hands.zoom(0.95, p.x, p.y)
      stage.wait(1 / 60)
    }
    expect(stage.hands.within).toBe(1)
    stage.wait(3)
    expect(isIn(stage, 1)).toBe(true)
  })

  test('中で引き続けると、外へ出る', () => {
    const stage = createStage()
    stage.hands.enter(1)
    stage.wait(3)
    for (let i = 0; i < 90 && stage.hands.within !== null; i++) {
      stage.hands.zoom(1.05, middle.x, middle.y)
      stage.wait(1 / 60)
    }
    expect(stage.hands.within).toBeNull()
    stage.wait(3)
    expect(isIn(stage, 1)).toBe(false)
  })

  test('壁を抜けて入ったあと引いて出ると、壁から離れた所に立ち、また吸い込まれない', () => {
    // It sits off its axis, so that the wall comes and goes.
    const stage = createStage(world({ ...jar(1), lean: 1, kindled: true }))
    const p = stage.wall(1, 0, 0.5)
    stage.sound.play()
    for (let i = 0; i < 600 && stage.hands.within === null; i++) {
      stage.hands.zoom(0.95, p.x, p.y)
      stage.wait(1 / 60)
    }
    expect(stage.hands.within).toBe(1)
    stage.wait(3)
    for (let i = 0; i < 90 && stage.hands.within !== null; i++) {
      stage.hands.zoom(1.05, middle.x, middle.y)
      stage.wait(1 / 60)
    }
    for (let i = 0; i < 300; i++) {
      stage.wait(1 / 60)
      expect(stage.hands.within).toBeNull()
    }
    expect(clearanceOf(stage.stance(1), eyeOf(stage.hands.rig.camera))).toBeGreaterThan(0.6)
  })

  test('入るときも出るときも、指が動き続けていても途中で止まらない', () => {
    const stage = createStage()
    const p = stage.wall(1, 0, 0.5)
    const pinch = (factor: number, seconds: number): void => {
      for (let i = 0; i < seconds * 60; i++) {
        stage.hands.zoom(factor, p.x, p.y)
        stage.hands.scroll(2, 1)
        stage.wait(1 / 60)
      }
    }
    pinch(0.95, 4)
    expect(stage.hands.within).toBe(1)
    stage.wait(3)
    const byPinch = structuredClone(stage.hands.rig.camera)
    const other = createStage()
    other.hands.enter(1)
    other.wait(4)
    // The same seat as with the key: level with the star, not looking down from where the finger happened to be.
    expect(byPinch.pitch).toBeCloseTo(other.hands.rig.camera.pitch, 3)
    for (let i = 0; i < 90 && stage.hands.within !== null; i++) pinch(1.05, 1 / 60)
    pinch(1.05, 1)
    stage.wait(4)
    expect(stage.hands.within).toBeNull()
  })

  test('口から覗き込んで降りていっても、中に入ったことになる', () => {
    const stage = createStage()
    stage.hands.rig.glide({ target: [0, 2.3, 0], pitch: 0.24, distance: 1.2 }, 0.1)
    stage.wait(0.5)
    expect(stage.hands.within).toBeNull()
    for (let i = 0; i < 80 && stage.hands.within === null; i++) {
      stage.hands.zoom(0.94, middle.x, middle.y)
      stage.wait(0.05)
    }
    expect(stage.hands.within).toBe(1)
  })

  test('中からも壁に触れて、目の前の列に音を盛れる', () => {
    const stage = createStage()
    stage.hands.enter(1)
    stage.wait(3)
    stage.hold('earth')
    const bare = clayOn(stage.workshop.vessel(1)!, 0)
    const p = { x: W * 0.5, y: H * 0.62 }
    const hit = stage.hands.at(p.x, p.y)
    expect(hit).toMatchObject({ kind: 'vessel', id: 1, zone: 'body' })
    // It is the wall across from the eye.
    const eye = eyeOf(stage.hands.rig.camera)
    if (hit.kind !== 'vessel') throw new Error('nothing there')
    const across = Math.atan2(-eye[0], -eye[2]) / TAU
    expect(Math.abs(((hit.angle - across + 1.5) % 1) - 0.5)).toBeLessThan(0.02)
    stage.press(p)
    stage.slide({ x: p.x + 120, y: p.y }, 0.5)
    stage.lift()
    expect(clayOn(stage.workshop.vessel(1)!, 0)).toBeGreaterThan(bare + 5)
    expect(stage.open()).toBe(0)
  })

  test('打つたびに風で胴が狭まっても、壁の外に取り残されず、景色も揺さぶられない', () => {
    const stage = createStage()
    const still = stage.sound.runtime.bind(stage.sound)
    let frames = 0
    vi.spyOn(stage.sound, 'runtime').mockImplementation(() => {
      const live = still()
      const gust = live.vessels.get(1)?.gust
      if (gust) gust.girth = -0.7 * Math.exp(-6 * ((frames++ / 60) % 0.5))
      return live
    })
    stage.wait(1)
    stage.hands.enter(1)
    stage.wait(3)
    let [least, most] = [Infinity, 0]
    for (let i = 0; i < 120; i++) {
      stage.wait(1 / 60)
      expect(isIn(stage, 1)).toBe(true)
      least = Math.min(least, stage.hands.rig.camera.distance)
      most = Math.max(most, stage.hands.rig.camera.distance)
    }
    expect(most / least).toBeLessThan(1.05)
  })

  test('中にいる器が無くなれば外に出る。全体を見渡しても、観ても外に出る', () => {
    const leaves: ((stage: Stage) => void)[] = [
      (s) => s.workshop.sink(1), (s) => tapKey(s, 'Digit0'), (s) => tapKey(s, 'KeyV'), (s) => tapKey(s, 'Escape'), (s) => s.workshop.load(world(jar(5))),
    ]
    for (const leave of leaves) {
      const stage = createStage(world(jar(1), jar(2, 3)))
      stage.hands.enter(1)
      stage.wait(3)
      expect(stage.hands.within).toBe(1)
      leave(stage)
      stage.wait(3)
      expect(stage.hands.within).toBeNull()
      expect(stage.sound.calls.filter((c) => c.name === 'attend').at(-1)!.args).toEqual([null])
    }
  })

  test('音の側にも、どの器の中で聴いているかを伝える', () => {
    const stage = createStage()
    stage.hands.enter(1)
    stage.wait(1)
    stage.hands.enter(null)
    expect(stage.sound.calls.filter((c) => c.name === 'attend').map((c) => c.args[0])).toEqual([1, null])
  })
})
