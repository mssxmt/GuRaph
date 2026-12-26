import { describe, expect, test } from 'vitest'
import type { Runtime, VesselRuntime } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { wheelRadius } from '../../src/core/geometry.ts'
import { emptyWorld } from '../../src/core/workshop.ts'
import { AT_REST, createDusk, duskWanted } from '../../src/app/dusk.ts'
import { createGovernor } from '../../src/app/governor.ts'
import { LESSONS, type Progress, createGuide, lessonFor } from '../../src/app/guide.ts'

const FRAME = 1 / 60
const fires = (...glows: number[]): Pick<Runtime, 'vessels'> => ({
  vessels: new Map(glows.map((glow, i) => [i, { glow } as VesselRuntime])),
})

describe('部屋の暗さ', () => {
  test('火がなければ軌道の縁に浮かび、燃える器が増えるほど宇宙へ出ていく', () => {
    const world = { dusk: null }
    expect(duskWanted(world, fires())).toBe(AT_REST)
    expect(duskWanted(world, fires(1))).toBeGreaterThan(0.9)
    expect(duskWanted(world, fires(1, 1, 1))).toBeGreaterThan(duskWanted(world, fires(1)))
    expect(duskWanted(world, fires(0.2))).toBeLessThan(duskWanted(world, fires(0.8)))
  })

  test('観ているあいだは、大気が残らないところまで行く', () => {
    expect(duskWanted({ dusk: null }, fires(1), true)).toBeGreaterThan(0.98)
    expect(duskWanted({ dusk: null }, fires(), true)).toBe(AT_REST)
  })

  test('自分で決めた明るさは、火より優先される', () => {
    expect(duskWanted({ dusk: 0.3 }, fires(1, 1))).toBe(0.3)
    expect(duskWanted({ dusk: 0.3 }, fires(1, 1), true)).toBe(0.3)
  })

  test('二、三秒かけて、静かに始まり、行き過ぎずに止まる', () => {
    const d = createDusk(0)
    d.step(FRAME, 1, false)
    expect(d.value).toBeLessThan(0.002)
    let t = FRAME
    let most = 0
    let reached = 0
    for (; t < 6; t += FRAME) {
      most = Math.max(most, d.step(FRAME, 1, false))
      if (!reached && d.value > 0.98) reached = t
    }
    expect(reached).toBeGreaterThan(1.6)
    expect(reached).toBeLessThan(3)
    expect(most).toBeLessThanOrEqual(1)
    expect(d.value).toBe(1)
  })

  test('手で動かしているときは、すぐについてくる', () => {
    const d = createDusk(0)
    for (let t = 0; t < 0.4; t += FRAME) d.step(FRAME, 0.6, true)
    expect(d.value).toBeGreaterThan(0.55)
  })

  test('一コマが長くかかっても行き過ぎない', () => {
    const d = createDusk(0)
    for (let i = 0; i < 20; i++) expect(d.step(0.5, 1, false)).toBeLessThanOrEqual(1.0001)
  })
})

describe('描画の質', () => {
  const run = (g: ReturnType<typeof createGovernor>, fps: number, seconds: number): number => {
    for (let i = 0; i < fps * seconds; i++) g.step(1 / fps)
    return g.quality
  }

  test('粗くするほど速くなる重い絵では下がり、それでも足りなければ下限で止まる', () => {
    const g = createGovernor()
    expect(run(g, 60, 5)).toBe(1)
    expect(run(g, 40, 2)).toBeLessThan(1)
    for (let t = 0; t < 20; t += g.quality / 22) g.step(g.quality / 22)
    expect(g.quality).toBe(0.5)
  })

  test('一瞬のつかえや、隠れていた時間では下がらない', () => {
    const g = createGovernor()
    run(g, 60, 1)
    g.step(0.08)
    run(g, 60, 1)
    g.step(30)
    expect(run(g, 60, 1)).toBe(1)
  })

  test('余裕が続けば少しずつ戻り、戻して重くなるようなら、次はもっと待つ', () => {
    const g = createGovernor()
    // A machine that only just manages the picture at 0.8.
    let changes = 0
    let last = 1
    for (let t = 0; t < 180; ) {
      const dt = g.quality > 0.8 + 1e-9 ? 1 / 45 : 1 / 60
      g.step(dt)
      t += dt
      if (g.quality !== last) changes++
      last = g.quality
    }
    expect(changes).toBeLessThan(16)
    expect(run(g, 60, 300)).toBe(1)
  })
})

describe('初めての人への手引き', () => {
  const progress = (over: Partial<Progress> = {}): Progress => ({ lit: false, laid: false, vessels: 1, tied: false, ...over })
  const world = { ...emptyWorld(1), vessels: [bareVessel(1, '薄氷', 0, 0, 0)] }
  const run = (g: ReturnType<typeof createGuide>, p: Progress, seconds: number): string[] => {
    for (let i = 0; i < seconds * 60; i++) g.step(FRAME, world, p, 'earth')
    return g.engravings.filter((e) => e.alpha > 0.5).map((e) => e.text)
  }

  test('できたことの次だけを教える', () => {
    expect(LESSONS[lessonFor(progress())]).toBe('口に触れる')
    expect(LESSONS[lessonFor(progress({ lit: true }))]).toBe('回る壁に触れる')
    expect(LESSONS[lessonFor(progress({ lit: true, laid: true }))]).toBe('床をすくい上げる')
    expect(LESSONS[lessonFor(progress({ lit: true, laid: true, vessels: 2 }))]).toBe('火で結ぶ')
    expect(lessonFor(progress({ lit: true, laid: true, vessels: 2, tied: true }))).toBe(LESSONS.length)
  })

  test('いつも一言だけが床にあり、できた段は消えて戻らない', () => {
    const g = createGuide(false)
    expect(run(g, progress(), 4)).toEqual(['口に触れる'])
    expect(run(g, progress({ lit: true }), 5)).toEqual(['回る壁に触れる'])
    expect(run(g, progress({ lit: false }), 5)).toEqual(['回る壁に触れる'])
    expect(run(g, progress({ lit: true, laid: true, vessels: 2, tied: true }), 5)).toEqual([])
    expect(g.finished).toBe(true)
  })

  test('持ち替えが要るときは、その板が合図する', () => {
    const g = createGuide(false)
    run(g, progress({ lit: true, laid: true, vessels: 2 }), 3)
    expect(g.beckons).toBe('fire')
    g.step(FRAME, world, progress({ lit: true, laid: true, vessels: 2 }), 'fire')
    expect(g.beckons).toBeNull()
  })

  test('二度目からは何も出ない', () => {
    expect(run(createGuide(true), progress(), 5)).toEqual([])
  })

  test('何もない部屋から曲を開いたら、床ではなく器のことを教える', () => {
    const g = createGuide(false)
    expect(run(g, progress({ vessels: 0 }), 4)).toEqual(['床をすくい上げる'])
    expect(run(g, progress({ lit: true, vessels: 7, tied: true }), 5)).toEqual(['回る壁に触れる'])
  })

  test('何もない部屋に刻まれた言葉は、そこに器が生えたら脇へ退く', () => {
    const bare = { ...emptyWorld(1), vessels: [] }
    const g = createGuide(false)
    const done = { lit: true, laid: true }
    for (let i = 0; i < 4 * 60; i++) g.step(FRAME, bare, progress({ ...done, vessels: 0 }), 'earth')
    expect(run(g, progress(done), 5)).toEqual(['床をすくい上げる'])
    const [word] = g.engravings
    expect(Math.hypot(word!.x, word!.z)).toBeGreaterThan(wheelRadius(4) + 0.5)
  })

  test('器がいくつもあるときは、いちばん手前の器の前に刻む', () => {
    const full = { ...emptyWorld(1), vessels: [bareVessel(1, '奥', 0, -3, 0), bareVessel(2, '手前', 1, 2, 0), bareVessel(3, '中', -2, 0, 0)] }
    const g = createGuide(false)
    for (let i = 0; i < 4 * 60; i++) g.step(FRAME, full, progress({ vessels: 3 }), 'earth', 0)
    const [word] = g.engravings
    expect(word!.text).toBe('口に触れる')
    expect(word!.x).toBeCloseTo(1, 5)
    expect(word!.z).toBeGreaterThan(2)
  })
})
