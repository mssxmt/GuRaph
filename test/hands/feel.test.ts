import { describe, expect, test } from 'vitest'
import { SCAN_SPEED } from '../../src/core/contract.ts'
import { createBodies } from '../../src/hands/bodies.ts'
import { createMotion, createShaker, isTap } from '../../src/hands/motion.ts'
import { chargeOf, createScans } from '../../src/hands/scans.ts'

const FRAME = 1 / 60

describe('指の動き', () => {
  test('払って放した速さがわかる', () => {
    const m = createMotion(100, 100, 0)
    for (let i = 1; i <= 10; i++) m.add(100 + i * 20, 100, i * 0.01)
    const [vx, vy] = m.velocity(0.1)
    expect(vx).toBeGreaterThan(1700)
    expect(vx).toBeLessThan(2300)
    expect(vy).toBe(0)
  })

  test('止めてから放すと、速さは残らない', () => {
    const m = createMotion(100, 100, 0)
    for (let i = 1; i <= 10; i++) m.add(100 + i * 20, 100, i * 0.01)
    expect(Math.abs(m.velocity(0.6)[0])).toBeLessThan(400)
    m.add(300, 100, 0.6)
    expect(m.velocity(0.62)[0]).toBe(0)
  })

  test('短く動かさずに触れれば「叩く」、長いか動いていれば違う', () => {
    const still = createMotion(10, 10, 0)
    still.add(12, 11, 0.05)
    expect(isTap(still, 0.1)).toBe(true)
    expect(isTap(still, 0.6)).toBe(false)
    const moved = createMotion(10, 10, 0)
    moved.add(40, 10, 0.05)
    moved.add(11, 10, 0.08)
    expect(isTap(moved, 0.1)).toBe(false)
  })
})

describe('揉む動き', () => {
  const shake = (swings: number, width: number, seconds: number): number => {
    const s = createShaker()
    let turns = 0
    const perSwing = Math.round(seconds / FRAME)
    for (let i = 0; i <= swings * perSwing; i++) {
      const phase = (i / perSwing) % 2
      turns = s.add(400 + width * (phase < 1 ? phase : 2 - phase), 300, i * FRAME)
    }
    return turns
  }

  test('手を素早く往復させると、折り返した回数がわかる', () => {
    expect(shake(7, 70, 0.12)).toBe(6)
  })

  test('小さな震えや、ゆっくりした行き来は数えない', () => {
    expect(shake(9, 8, 0.12)).toBe(0)
    expect(shake(6, 90, 1.2)).toBeLessThan(3)
  })

  test('一方向へ引いているあいだは数えない', () => {
    const s = createShaker()
    let turns = 0
    for (let i = 0; i < 60; i++) turns = s.add(100 + i * 9, 300 + Math.sin(i) * 3, i * FRAME)
    expect(turns).toBe(0)
  })
})

describe('器の柔らかさ', () => {
  test('引けば指の側へしなり、放すと揺れて元に収まる', () => {
    const b = createBodies()
    b.pull(1, 0.3, 0)
    for (let i = 0; i < 60; i++) b.step(FRAME)
    expect(b.poseOf(1).bendX).toBeGreaterThan(0.2)
    b.loosen(1)
    let least = 1
    for (let i = 0; i < 240; i++) {
      b.step(FRAME)
      least = Math.min(least, b.poseOf(1).bendX)
    }
    expect(least).toBeLessThan(-0.03)
    expect(b.poses.size).toBe(0)
  })

  test('強く引いても、しなりには限りがある', () => {
    const b = createBodies()
    b.pull(1, 40, 0)
    for (let i = 0; i < 90; i++) {
      b.step(FRAME)
      expect(Math.abs(b.poseOf(1).bendX)).toBeLessThanOrEqual(0.7)
    }
  })

  test('降りてくる器は、近づくほどゆっくりになり、床を突き抜けずに収まる', () => {
    const b = createBodies()
    b.arrive(1, 6)
    b.step(FRAME)
    let last = b.poseOf(1).lift
    let speed = Infinity
    let frames = 0
    while (b.aloft(1) && frames++ < 600) {
      b.step(FRAME)
      const { lift } = b.poseOf(1)
      expect(lift).toBeGreaterThanOrEqual(0)
      // The last centimetre is taken in one step.
      if (b.aloft(1)) {
        expect(last - lift).toBeLessThanOrEqual(speed + 1e-6)
        speed = last - lift
      }
      last = lift
    }
    expect(frames * FRAME).toBeGreaterThan(2)
    expect(frames * FRAME).toBeLessThan(5)
    for (let i = 0; i < 180; i++) b.step(FRAME)
    expect(b.poses.size).toBe(0)
  })

  test('放り投げると弧を描いて落ち、投げた速さで床に当たり、一度だけ知らせる', () => {
    const b = createBodies()
    const speeds: number[] = []
    b.toss(1, 6, (s) => speeds.push(s))
    let top = 0
    for (let i = 0; i < 120; i++) {
      b.step(FRAME)
      top = Math.max(top, b.poseOf(1).lift)
    }
    expect(top).toBeGreaterThan(1)
    expect(speeds).toHaveLength(1)
    expect(speeds[0]).toBeGreaterThan(5.7)
    expect(speeds[0]).toBeLessThan(6.3)
    expect(b.aloft(1)).toBe(false)
  })

  test('持ち上げた高さから落とすと、高いほど強く当たる', () => {
    const drop = (height: number): number => {
      const b = createBodies()
      b.carry(1, height)
      for (let i = 0; i < 90; i++) b.step(FRAME)
      let speed = 0
      b.toss(1, 0, (s) => (speed = s))
      for (let i = 0; i < 120; i++) b.step(FRAME)
      return speed
    }
    expect(drop(1.6)).toBeGreaterThan(drop(0.4) * 1.7)
  })

  test('沈みかけた器は、放すと床から戻ってくる', () => {
    const b = createBodies()
    b.carry(1, -1.5, 6)
    for (let i = 0; i < 30; i++) b.step(FRAME)
    expect(b.poseOf(1).lift).toBeLessThan(-0.5)
    b.loosen(1)
    for (let i = 0; i < 240; i++) b.step(FRAME)
    expect(b.poseOf(1).lift).toBe(0)
  })

  test('長く止まったあとの大きな時間刻みでも発散しない', () => {
    const b = createBodies()
    b.nudge(1, 3, -2, 4)
    b.step(5)
    for (let i = 0; i < 30; i++) b.step(0.1)
    expect(Object.values(b.poseOf(1)).every((x) => Number.isFinite(x) && Math.abs(x) < 1)).toBe(true)
  })
})

describe('走査', () => {
  const things = [{ id: 1, x: 2, z: 0 }, { id: 2, x: 0, z: -6 }]
  const run = (s: ReturnType<typeof createScans>, seconds: number): { id: number; at: number; strength: number }[] => {
    const reached: { id: number; at: number; strength: number }[] = []
    for (let i = 0; i < seconds / FRAME; i++) s.step(FRAME, things, (id, strength) => reached.push({ id, at: (i + 1) * FRAME, strength }))
    return reached
  }

  test('輪が器の中心に届いた瞬間に、一度だけ知らせる', () => {
    const s = createScans()
    s.emit(0, 0, 1)
    const reached = run(s, 5)
    expect(reached.map((r) => r.id)).toEqual([1, 2])
    expect(reached[0]!.at).toBeCloseTo(2 / SCAN_SPEED, 1)
    expect(reached[1]!.at).toBeCloseTo(6 / SCAN_SPEED, 1)
    expect(reached[1]!.strength).toBeLessThan(reached[0]!.strength)
  })

  test('真上で放っても、その器が答える', () => {
    const s = createScans()
    s.emit(2, 0, 1)
    expect(run(s, 1).map((r) => r.id)).toEqual([1])
  })

  test('部屋の外へ出た波は消え、同時に走るのは四本まで', () => {
    const s = createScans()
    for (let i = 0; i < 7; i++) s.emit(i, 0, 1)
    expect(s.waves).toHaveLength(4)
    run(s, 6)
    expect(s.waves).toHaveLength(0)
  })

  test('長く押すほど強く、短すぎれば放たれない', () => {
    expect(chargeOf(0.1)).toBe(0)
    expect(chargeOf(1)).toBeGreaterThan(chargeOf(0.4))
    expect(chargeOf(9)).toBe(1)
    const s = createScans()
    s.charge(0, 0, 0.1)
    expect(s.send()).toBe(false)
    s.charge(1, 1, 0.8)
    expect(s.waves).toHaveLength(1)
    expect(s.waves[0]!.radius).toBe(0)
    s.drop()
    expect(s.waves).toHaveLength(0)
  })
})
