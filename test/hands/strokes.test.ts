import { describe, expect, test, vi } from 'vitest'
import { COLS, type Link, type World } from '../../src/core/contract.ts'
import { dab } from '../../src/core/fixture.ts'
import { UNITS_PER_BEAT, columnAt, radiusAt, wheelRadius } from '../../src/core/geometry.ts'
import { turnDelta } from '../../src/core/math.ts'
import { nearestTooth, teethOf } from '../../src/core/pitch.ts'
import { openStep } from '../../src/hands/grip.ts'
import { linkCurve } from '../../src/hands/stance.ts'
import { attacksOf, clayOn, columnsOf, createStage, jar, strongestAt, world } from './stage.ts'

const link = (over: Partial<Link>): Link => ({ id: 1, kind: 'fire', from: 1, to: 2, amount: 0.5, beats: 4, path: [], zone: 'foot', ...over })
const pair = () => world(jar(1, -1.7, 0), jar(2, 1.7, 0))

describe('手', () => {
  test('胴を掴むとろくろが止まり、引いた模様が指についてきて、放すと回り出す', () => {
    const w = world(jar())
    dab(w.vessels[0]!.field, 0, 0, 0.5, 0.9, 0.02)
    const s = createStage(w)
    s.hold('hand')
    // Wait until the mark is in front of the player.
    for (let i = 0; i < 400 && Math.abs(turnDelta(s.stance(1).phase % 1, 0.75)) > 0.01; i++) s.wait(1 / 60)
    s.press(s.wall(1, 0, 0.5))
    expect(s.sound.calls.at(-1)).toEqual({ name: 'hold', args: [1, true] })
    s.wait(0.4)
    const before = strongestAt(s.workshop.vessel(1)!, 0)
    s.slide(s.wall(1, 0.1, 0.62), 0.5)
    s.lift()
    expect(s.count('push')).toBeGreaterThan(5)
    const after = strongestAt(s.workshop.vessel(1)!, 0)
    expect(turnDelta(before.u, after.u)).toBeGreaterThan(0.05)
    expect(after.v).toBeGreaterThan(before.v + 0.06)
    expect(s.sound.calls.filter((c) => c.name === 'hold').at(-1)!.args).toEqual([1, false])
    expect(s.open()).toBe(0)
  })

  /** A jar with one long mark, grabbed at it. */
  const grabbed = (tooth: number) => {
    const w = world(jar())
    const teeth = teethOf(w.vessels[0]!, w)
    dab(w.vessels[0]!.field, 2, 0, teeth.v[tooth]!, 0.9, 0.02)
    const s = createStage(w)
    s.hold('hand')
    for (let i = 0; i < 400 && Math.abs(turnDelta(s.stance(1).phase % 1, 0.75)) > 0.01; i++) s.wait(1 / 60)
    s.press(s.wall(1, 0, teeth.v[tooth]!))
    s.wait(0.5)
    return { s, teeth }
  }

  test('ろくろが止まる間に滑った壁は、掴んだ所が指の下へ戻る', () => {
    const { s, teeth } = grabbed(12)
    expect(Math.abs(turnDelta(columnAt(0, teeth.v[12]!, 0, s.stance(1).phase), 0))).toBeLessThan(0.012)
    s.lift()
    s.wait(1.5)
    const free = s.sound.runtime()
    expect(Math.abs(turnDelta(s.stance(1).phase, free.beat / 4))).toBeLessThan(0.01)
  })

  test('掴んだ跡は手の下で鳴り続け、持っていった先の高さに変わり、放すと止む', () => {
    const low = 12
    const { s, teeth } = grabbed(low)
    s.slide(s.wall(1, 0, teeth.v[low + 5]!), 0.6)
    const high = nearestTooth(teeth, strongestAt(s.workshop.vessel(1)!, 2).v)
    expect(high).toBeGreaterThan(low + 3)
    s.lift()
    // What each finger comes to rest on, in order.
    const arrivals: number[] = []
    const under = new Map<unknown, number>()
    for (const { name, args } of s.sound.calls) {
      if (name === 'release') args[1] === undefined ? under.clear() : under.delete(args[1])
      if (name !== 'touch') continue
      expect(args[1]).toBe(2)
      const tooth = teeth.v.indexOf(args[2] as number)
      if (under.get(args[4]) !== tooth) arrivals.push(tooth)
      under.set(args[4], tooth)
    }
    // Every degree on the way is struck once, and nothing is left sounding.
    expect(arrivals).toEqual(Array.from({ length: high - low + 1 }, (_, i) => low + i))
    expect(under.size).toBe(0)
  })

  test('何もない壁を掴んでも、手の下では何も鳴らない', () => {
    const s = createStage()
    s.hold('hand')
    s.press(s.wall(1, 0, 0.5))
    s.by(40, -40, 0.4)
    s.lift()
    expect(s.sound.calls.some((c) => c.name === 'touch')).toBe(false)
  })

  test('一つのドラッグは一回の取り消しで元に戻る', () => {
    const w = world(jar())
    for (let i = 0; i < 8; i++) dab(w.vessels[0]!.field, 0, i / 8, 0.5, 0.9, 0.05)
    const s = createStage(w)
    const original = s.workshop.vessel(1)!.field.slice()
    s.hold('hand')
    s.press(s.wall(1, 0, 0.5))
    s.wait(0.2)
    s.by(60, -40, 0.3)
    s.by(-90, 20, 0.3)
    s.lift()
    expect(s.workshop.vessel(1)!.field).not.toEqual(original)
    s.hands.key({ code: 'KeyZ', down: true, repeat: false, shift: false, command: false })
    expect(s.workshop.vessel(1)!.field).toEqual(original)
  })

  test('掴んだまま揺すると揉まれ、三回折り返すごとに一度だけ折り畳まれる', () => {
    const w = world(jar())
    dab(w.vessels[0]!.field, 0, 0.3, 0.5, 0.9, 0.03)
    const s = createStage(w)
    s.hold('hand')
    s.press(s.wall(1, 0, 0.5))
    let squashed = 0
    for (let i = 0; i < 4; i++) {
      s.by(i % 2 ? -80 : 80, 0, 0.12)
      squashed = Math.max(squashed, s.hands.bodies.poseOf(1).squash)
    }
    expect(s.count('fold')).toBe(1)
    for (let i = 0; i < 3; i++) s.by(i % 2 ? -80 : 80, 0, 0.12)
    expect(s.count('fold')).toBe(2)
    s.lift()
    expect(s.open()).toBe(0)
  })

  test('胴を短く叩くと、その高さで器が答え、模様は変わらない', () => {
    const s = createStage()
    s.hold('hand')
    s.tap(s.wall(1, 0, 0.6))
    const knock = s.sound.calls.find((c) => c.name === 'knock')!
    expect(knock.args[1]).toBeCloseTo(0.6, 1)
    expect(s.verbs).toHaveLength(0)
  })

  test('輪郭のきわを外へ引くと、引いた分だけその高さがふくらむ', () => {
    const s = createStage()
    s.hold('hand')
    const at = s.wall(1, 0.228, 0.5)
    const before = radiusAt(s.workshop.vessel(1)!.profile, 0.5)
    const outwards = s.see([before + 0.3, 1.08, 0]).x - s.see([before, 1.08, 0]).x
    s.press({ x: at.x - 3, y: at.y })
    s.by(outwards, 0, 0.5)
    s.lift()
    expect(radiusAt(s.workshop.vessel(1)!.profile, 0.5) - before).toBeCloseTo(0.3, 1)
    expect(s.open()).toBe(0)
  })

  test('縁を横へ引けば捻れ、上へ引けば伸びる。最初の向きだけが効く', () => {
    const s = createStage()
    s.hold('hand')
    s.press(s.wall(1, 0, 1))
    s.by(110, 6, 0.4)
    s.lift()
    expect(s.workshop.vessel(1)!.twist).toBeGreaterThan(0.2)
    expect(s.workshop.vessel(1)!.height).toBe(2)
    const rim = s.wall(1, 0, 1)
    const higher = s.see([0, 2.58, 0]).y - s.see([0, 2.08, 0]).y
    s.press(rim)
    s.by(4, higher, 0.4)
    s.lift()
    expect(s.workshop.vessel(1)!.height).toBeCloseTo(2.5, 1)
  })

  test('捻りは、ほどけた所に戻すと吸い付いて和音に戻る', () => {
    const s = createStage()
    s.hold('hand')
    s.press(s.wall(1, 0, 1))
    s.by(110, 0, 0.3)
    s.by(-108, 0, 0.3)
    s.lift()
    expect(s.workshop.vessel(1)!.twist).toBe(0)
  })

  test('足を引くと、指した床まで器が動く', () => {
    const s = createStage()
    s.hold('hand')
    s.press(s.floor(0, 0.7))
    s.slide(s.floor(1.5, 1.2), 0.8)
    s.wait(0.3)
    s.lift()
    expect(s.workshop.vessel(1)!.x).toBeCloseTo(1.5, 1)
    expect(s.workshop.vessel(1)!.z).toBeCloseTo(0.5, 1)
    expect(s.count('shatter')).toBe(0)
  })

  test('上へ放り投げると宙に飛び、落ちて割れ、元の場所に継がれて戻る。取り消しは一回', () => {
    const w = world(jar(1, 0.4, 0.3))
    for (let i = 0; i < 16; i++) dab(w.vessels[0]!.field, 3, i / 16, 0.3, 0.9, 0.02)
    const s = createStage(w)
    const original = s.workshop.vessel(1)!.field.slice()
    s.hold('hand')
    s.press(s.floor(0.4, 1))
    s.wait(0.1)
    const eye = structuredClone(s.hands.rig.camera)
    s.by(5, -330, 0.13)
    s.lift()
    let top = 0
    let highest = Infinity
    for (let i = 0; i < 120; i++) {
      s.wait(1 / 60)
      const { lift } = s.hands.bodies.poseOf(1)
      top = Math.max(top, lift)
      highest = Math.min(highest, s.see([0.4, lift + 2, 0.3]).y)
    }
    expect(top).toBeGreaterThan(1)
    // The eye goes up with it: the lip never leaves the picture.
    expect(highest).toBeGreaterThan(0)
    s.wait(1.5)
    expect(s.hands.rig.camera.target[1]).toBeCloseTo(eye.target[1], 2)
    expect(s.count('shatter')).toBe(1)
    expect(s.verbs.find((v) => v.name === 'shatter')!.args[1]).toBeGreaterThan(0.4)
    expect(s.workshop.vessel(1)!.x).toBeCloseTo(0.4, 1)
    expect(s.workshop.vessel(1)!.z).toBeCloseTo(0.3, 1)
    expect(s.open()).toBe(0)
    s.workshop.undo()
    expect(s.workshop.vessel(1)!.field).toEqual(original)
    expect(s.workshop.vessel(1)!.x).toBeCloseTo(0.4, 6)
  })

  test('器どうしは押しても重ならず、真上まで運んで放すと一つになる', () => {
    const s = createStage(pair())
    s.hold('hand')
    s.press(s.floor(-1.7, 0.7))
    s.slide(s.floor(0.2, 0.7), 0.6)
    s.wait(0.2)
    const gap = Math.hypot(s.workshop.vessel(1)!.x - 1.7, s.workshop.vessel(1)!.z)
    expect(gap).toBeGreaterThan(2 * wheelRadius(4))
    const eye = structuredClone(s.hands.rig.camera)
    s.slide(s.floor(1.6, 0.7), 0.4)
    s.wait(0.4)
    // Half sunk into the other one, both can be seen whole; the ground under the finger must not move.
    const { lift } = s.hands.bodies.poseOf(1)
    expect(lift).toBeGreaterThan(0.6)
    expect(s.see([1.7, lift + 2, 0]).y).toBeGreaterThan(0)
    expect(s.hands.rig.camera).toEqual(eye)
    s.lift()
    expect(s.verbs.at(-1)).toEqual({ name: 'merge', args: [2, 1] })
    expect(s.workshop.world.vessels.map((v) => v.id)).toEqual([2])
    expect(s.open()).toBe(0)
  })

  test('⌥ を押しながら足を引くと、同じ器がもう一つ付いてくる', () => {
    const w = world(jar(1, -1.7, 0))
    dab(w.vessels[0]!.field, 0, 0.3, 0.5, 0.9, 0.03)
    const s = createStage(w)
    s.hold('hand')
    s.press(s.floor(-1.7, 0.7), { alt: true })
    s.slide(s.floor(1.9, 0.7), 0.6)
    s.wait(0.3)
    s.lift()
    const [first, twin] = s.workshop.world.vessels
    expect(first!.x).toBeCloseTo(-1.7, 6)
    expect(twin!.x).toBeCloseTo(1.9, 1)
    expect(Buffer.from(twin!.field.buffer).equals(Buffer.from(first!.field.buffer))).toBe(true)
    expect(s.open()).toBe(0)
    s.workshop.undo()
    expect(s.workshop.world.vessels.map((v) => v.id)).toEqual([1])
  })

  test('写しを元の器の上で放すか、⌥ を押して触れただけなら、何も起きなかったことになる', () => {
    const s = createStage(world(jar(1, -1.7, 0)))
    s.hold('hand')
    const { profile } = structuredClone(s.workshop.vessel(1)!)
    s.press(s.floor(-1.7, 0.7), { alt: true })
    s.slide(s.floor(-1.5, 0.75), 0.3)
    s.wait(0.2)
    expect(s.workshop.world.vessels).toHaveLength(2)
    s.lift()
    s.press(s.floor(-1.7, 0.7), { alt: true })
    s.lift()
    expect(s.workshop.world.vessels.map((v) => v.id)).toEqual([1])
    expect(s.workshop.vessel(1)!.profile).toEqual(profile)
    expect(s.open()).toBe(0)
    expect(s.workshop.undo()).toBe(false)
  })

  test('櫛を上へずらすと歯の段ごとに高くなり、叩くと世界の音階が替わる', () => {
    const s = createStage()
    s.hold('hand')
    const at = s.comb(1, 1.1)
    s.press(at)
    s.by(0, -60, 0.4)
    s.lift()
    const { shift } = s.workshop.vessel(1)!
    expect(shift).toBeGreaterThan(0)
    // dorian on D: every step of the comb is a distance between two of its degrees.
    const degrees = [0, 2, 3, 5, 7, 9, 10]
    const steps = new Set(degrees.flatMap((a) => degrees.map((b) => (((b - a) % 12) + 12) % 12)))
    expect(steps.has(shift % 12)).toBe(true)
    expect(s.workshop.world.scale).toBe('dorian')
    s.tap(at)
    expect(s.workshop.world.scale).toBe('just')
  })

  test('ろくろの外周を外へ引くと、円盤の大きさに合う拍数になる', () => {
    const s = createStage()
    s.hold('hand')
    const a = 0.12 * Math.PI * 2
    const edge = (beats: number) => s.floor(Math.sin(a) * wheelRadius(beats), Math.cos(a) * wheelRadius(beats))
    s.press(edge(4))
    s.slide(edge(7), 0.5)
    s.lift()
    expect(s.workshop.vessel(1)!.beats).toBe(7)
    s.press(edge(7))
    s.slide(edge(0.5), 0.5)
    s.lift()
    expect(s.workshop.vessel(1)!.beats).toBe(0.5)
  })

  test('ろくろの外周を回る向きに沿って引くと、ループの頭が十六分ずつずれ、跡は指についてくる', () => {
    const w = world(jar())
    const s = createStage(w)
    s.hold('hand')
    const r = wheelRadius(4)
    const at = (turns: number) => s.floor(Math.sin(turns * Math.PI * 2) * r, Math.cos(turns * Math.PI * 2) * r)
    s.press(at(0.02))
    for (let i = 1; i <= 8; i++) s.slide(at(0.02 + i * 0.016), 0.06)
    s.lift()
    expect(s.workshop.vessel(1)!.beats).toBe(4)
    // Pulled an eighth of a turn against the wheel, everything on the wall comes half a beat later.
    expect(turnDelta(0, s.workshop.vessel(1)!.offset)).toBeCloseTo(-0.125, 6)
    s.workshop.undo()
    expect(s.workshop.vessel(1)!.offset).toBe(0)
  })

  test('シフトを押しながら足を引くと、芯がずれる', () => {
    const s = createStage()
    s.hold('hand')
    s.press(s.floor(0, 0.7), { shift: true })
    s.by(75, 0, 0.4)
    s.lift()
    expect(s.workshop.vessel(1)!.lean).toBeCloseTo(0.5, 1)
    expect(s.workshop.vessel(1)!.x).toBe(0)
  })

  test('床を引くと部屋が回り、世界は何も変わらない', () => {
    const s = createStage()
    s.hold('hand')
    const { yaw } = s.hands.rig.camera
    s.press(s.floor(2.4, 1))
    s.by(-200, 30, 0.4)
    s.lift()
    expect(Math.abs(s.hands.rig.camera.yaw - yaw)).toBeGreaterThan(0.05)
    expect(s.verbs).toHaveLength(0)
  })
})

describe('土', () => {
  test('短く触れると一滴、櫛歯の高さと十六分の格子に吸い付く', () => {
    const s = createStage()
    s.hold('earth')
    s.wait(0.3)
    s.tap(s.wall(1, 0.03, 0.47))
    expect(s.count('lay')).toBe(1)
    const v = s.workshop.vessel(1)!
    const mark = strongestAt(v, 0)
    expect((mark.u * 16) % 1).toBeCloseTo(0, 5)
    const teeth = teethOf(v, s.workshop.world)
    expect(Math.min(...Array.from(teeth.v, (t) => Math.abs(t - mark.v)))).toBeLessThan(0.006)
    expect(attacksOf(v, 0)).toHaveLength(1)
    expect(s.sound.calls.some((c) => c.name === 'touch')).toBe(true)
    expect(s.sound.calls.at(-1)!.name).toBe('release')
  })

  test('見えている指の下に跡が付く', () => {
    const s = createStage()
    s.hold('earth')
    for (const wait of [0.13, 0.41, 0.77]) {
      s.wait(wait)
      const { phase } = s.stance(1)
      s.tap(s.wall(1, 0.02, 0.5))
      const lay = s.verbs.filter((v) => v.name === 'lay').at(-1)!.args[2] as { u: number }
      expect(Math.abs(turnDelta(lay.u, 0.02 - 0.75 + phase))).toBeLessThan(1 / 16)
    }
  })

  test('押し続けると、回る壁の上に途切れない線が伸びる', () => {
    const s = createStage()
    s.hold('earth')
    s.press(s.wall(1, 0, 0.5))
    s.wait(1)
    s.lift()
    const columns = columnsOf(s.workshop.vessel(1)!, 0)
    const covered = columns.reduce((n, c) => n + (c > 0.4 ? 1 : 0), 0) / COLS
    // One second at 96 bpm on a wheel of four beats is 0.4 turns.
    expect(covered).toBeGreaterThan(0.33)
    expect(covered).toBeLessThan(0.52)
    expect(attacksOf(s.workshop.vessel(1)!, 0, 0.3)).toHaveLength(1)
    expect(s.open()).toBe(0)
  })

  test('一周押し続けると輪が閉じ、それ以上は描かない', () => {
    const s = createStage()
    s.hold('earth')
    s.press(s.wall(1, 0, 0.5))
    s.wait(3)
    const strokes = s.count('lay')
    s.wait(1)
    expect(s.count('lay')).toBe(strokes)
    s.lift()
    expect(columnsOf(s.workshop.vessel(1)!, 0).every((c) => c > 0.4)).toBe(true)
  })

  test('とても速い器でも、描いた所だけでなく一周ぶんがきちんと埋まる', () => {
    const w = world(jar())
    w.vessels[0]!.speed = 200
    const s = createStage(w)
    s.hold('earth')
    s.press(s.wall(1, 0, 0.5))
    s.wait(0.6)
    s.lift()
    expect(columnsOf(s.workshop.vessel(1)!, 0).every((c) => c > 0.4)).toBe(true)
  })

  test('櫛で盛ると平行な三本になる', () => {
    const s = createStage()
    s.hold('earth', 'comb')
    s.press(s.wall(1, 0, 0.4))
    s.wait(0.6)
    s.lift()
    const comb = s.verbs.find((v) => v.name === 'comb')!
    expect((comb.args[4] as number[]).length).toBe(3)
    // The hand hears all three while it draws them, not only the one it follows.
    const heard = new Set(s.sound.calls.filter((c) => c.name === 'touch').map((c) => c.args[2]))
    expect(heard.size).toBe(3)
    const v = s.workshop.vessel(1)!
    const column = strongestAt(v, 0).u * COLS
    let lines = 0
    for (let r = 1; r < 128; r++) {
      const now = v.field[r * COLS + column]!
      const below = v.field[(r - 1) * COLS + column]!
      if (now >= 0.4 && below < 0.4) lines++
    }
    expect(lines).toBe(3)
  })

  test('環は一周転がした拍になり、横に引くほど打数が増える', () => {
    const s = createStage()
    s.hold('earth', 'rope')
    s.press(s.wall(1, 0, 0.3))
    expect(attacksOf(s.workshop.vessel(1)!, 0, 0.2)).toHaveLength(4)
    s.by(24 * 3, 0, 0.3)
    expect(attacksOf(s.workshop.vessel(1)!, 0, 0.2)).toHaveLength(7)
    s.by(-24 * 5, 0, 0.3)
    expect(attacksOf(s.workshop.vessel(1)!, 0, 0.2)).toHaveLength(2)
    s.lift()
    s.workshop.undo()
    expect(clayOn(s.workshop.vessel(1)!, 0)).toBe(0)
  })

  test('環をやり直しても、もとから盛ってあった土は残る', () => {
    const w = world(jar())
    dab(w.vessels[0]!.field, 0, 0.1, 0.3, 0.7, 0.05)
    dab(w.vessels[0]!.field, 0, 0.6, 0.8, 0.7, 0.05)
    const s = createStage(w)
    const original = s.workshop.vessel(1)!.field.slice()
    s.hold('earth', 'rope')
    s.press(s.wall(1, 0, 0.3))
    s.by(100, 0, 0.3)
    s.hands.key({ code: 'Escape', down: true, repeat: false, shift: false, command: false })
    expect(s.workshop.vessel(1)!.field).toEqual(original)
  })

  test('刻は、速く引くほど詰まって弾む', () => {
    const ratioAfter = (seconds: number): number => {
      const s = createStage()
      s.hold('earth', 'chatter')
      s.press(s.wall(1, 0.95, 0.5))
      s.by(150, 0, seconds)
      s.lift()
      expect(s.open()).toBe(0)
      return (s.verbs.filter((v) => v.name === 'chatter').at(-1)!.args[3] as { ratio: number }).ratio
    }
    expect(ratioAfter(0.1)).toBeLessThan(0.8)
    expect(ratioAfter(1.6)).toBeGreaterThan(0.95)
  })

  test('外へ強く引くと一塊がちぎれ、放した所に新しい器ができる。このとき付いた土は残らない', () => {
    const w = world(jar())
    for (let i = 0; i < 16; i++) dab(w.vessels[0]!.field, 3, i / 16, 0.5, 0.9, 0.04)
    const s = createStage(w)
    s.hold('earth')
    s.press(s.wall(1, 0.1, 0.5))
    s.wait(0.1)
    s.by(300, 10, 0.35)
    s.slide(s.floor(3, 0.5), 0.3)
    s.lift()
    expect(s.workshop.world.vessels).toHaveLength(2)
    const piece = s.workshop.world.vessels[1]!
    expect(piece.x).toBeCloseTo(3, 0)
    expect(clayOn(piece, 3)).toBeGreaterThan(0)
    expect(clayOn(s.workshop.vessel(1)!, 0)).toBe(0)
    expect(s.open()).toBe(0)
    s.workshop.undo()
    expect(s.workshop.world.vessels).toHaveLength(1)
  })

  test('床を上へ引き上げると盛り上がり、放すと引いた高さの器になる', () => {
    const s = createStage()
    s.hold('earth')
    const at = s.floor(2.6, 0.4)
    s.press(at)
    const up = s.see([2.6, 1.6, 0.4]).y - at.y
    s.by(0, up, 0.5)
    expect(s.hands.mound!.height).toBeGreaterThan(1.3)
    s.lift()
    expect(s.workshop.world.vessels).toHaveLength(2)
    const born = s.workshop.world.vessels[1]!
    expect(born.x).toBeCloseTo(2.6, 1)
    expect(born.height).toBeGreaterThan(1.3)
    s.wait(0.1)
    expect(s.hands.mound).toBeNull()
  })

  test('少ししか引き上げなければ、盛り上がりは静かに沈む', () => {
    const s = createStage()
    s.hold('earth')
    s.press(s.floor(2.6, 0.4))
    s.by(0, -20, 0.2)
    s.lift()
    expect(s.hands.mound).not.toBeNull()
    s.wait(1)
    expect(s.hands.mound).toBeNull()
    expect(s.workshop.world.vessels).toHaveLength(1)
  })

  test('ほかの器が燃えていれば、新しい器にもすぐ火が入る', () => {
    const s = createStage()
    s.hold('earth')
    s.tap(s.mouth(1))
    s.wait(0.1)
    s.press(s.floor(2.6, 0.4))
    s.by(0, -300, 0.4)
    s.lift()
    const born = s.workshop.world.vessels[1]!
    expect(born.kindled).toBe(true)
    expect(s.sound.runtime().vessels.get(born.id)!.burning).toBe(true)
  })
})

describe('水', () => {
  test('胴を撫でると鋭い跡が均され、器が濡れる', () => {
    const w = world(jar())
    for (let i = 0; i < 8; i++) dab(w.vessels[0]!.field, 0, i / 8, 0.5, 0.9, 0.03)
    const s = createStage(w)
    const before = attacksOf(s.workshop.vessel(1)!, 0, 0.5).length
    const { wet } = s.workshop.vessel(1)!
    s.hold('water')
    s.press(s.wall(1, 0, 0.5))
    s.wait(3)
    s.lift()
    expect(attacksOf(s.workshop.vessel(1)!, 0, 0.5).length).toBeLessThan(before)
    expect(s.workshop.vessel(1)!.wet).toBeGreaterThan(wet + 0.15)
  })

  test.each(['body', 'mouth'] as const)('%s から隣の器へ引くと、音が注がれる', (start) => {
    const s = createStage(pair())
    const smooth = clayOn(s.workshop.vessel(1)!, 0)
    s.hold('water')
    s.press(start === 'body' ? s.wall(1, 0.05, 0.5) : s.mouth(1))
    s.slide({ x: 800, y: 420 }, 0.25)
    expect(s.hands.draft).toMatchObject({ kind: 'water', from: 1, target: null })
    s.slide(s.wall(2, 0.95, 0.6), 0.25)
    expect(s.hands.draft).toMatchObject({ target: 2 })
    s.lift()
    expect(s.workshop.world.links).toMatchObject([{ kind: 'water', from: 1, to: 2 }])
    expect(clayOn(s.workshop.vessel(1)!, 0)).toBe(smooth)
    expect(s.hands.draft).toBeNull()
  })

  test('床を撫でると、世界の響きが変わる', () => {
    const s = createStage()
    s.hold('water')
    s.press(s.floor(2.4, 1))
    s.by(150, 0, 0.4)
    s.lift()
    expect(s.workshop.world.space).toBeCloseTo(0.5 + 150 / 620, 1)
  })
})

describe('火', () => {
  test('ろくろの外周を外へ引くと燃える周の数が増え、引ききると消すまで燃える', () => {
    const s = createStage()
    s.workshop.setBurn(1, 4)
    s.hold('fire')
    const a = 0.12 * Math.PI * 2
    const edge = (away: number) => s.floor(Math.sin(a) * (wheelRadius(4) + away), Math.cos(a) * (wheelRadius(4) + away))
    s.press(edge(0))
    s.slide(edge(0.5), 0.4)
    const more = s.workshop.vessel(1)!.burn
    expect(more).toBeGreaterThan(4)
    s.slide(edge(6), 0.4)
    expect(s.workshop.vessel(1)!.burn).toBe(0)
    s.slide(edge(-0.9), 0.4)
    s.lift()
    expect(s.workshop.vessel(1)!.burn).toBe(1)
    expect(s.workshop.vessel(1)!.beats).toBe(4)
    expect(s.open()).toBe(0)
  })

  test('口に触れると火が入り、もう一度触れると消える。何を持っていても同じ', () => {
    for (const element of ['hand', 'earth', 'water', 'fire', 'wind', 'void'] as const) {
      const s = createStage()
      s.hold(element)
      s.wait(0.1)
      s.tap(s.mouth(1))
      expect(s.workshop.vessel(1)!.kindled, element).toBe(true)
      expect(s.sound.calls.at(-1)).toEqual({ name: 'ignite', args: [1, true] })
      s.wait(0.3)
      s.tap(s.mouth(1))
      expect(s.workshop.vessel(1)!.kindled, element).toBe(false)
      expect(s.open()).toBe(0)
    }
  })

  test('胴でも灯せて、上へ引けば灼ける', () => {
    const s = createStage()
    const { heat } = s.workshop.vessel(1)!
    s.hold('fire')
    s.tap(s.wall(1, 0, 0.5))
    expect(s.workshop.vessel(1)!.kindled).toBe(true)
    s.press(s.wall(1, 0, 0.4))
    s.by(3, -140, 0.4)
    s.lift()
    expect(s.workshop.vessel(1)!.heat).toBeCloseTo(heat + 0.5, 1)
    expect(s.workshop.vessel(1)!.kindled).toBe(true)
  })

  test('器から器へ床をなぞると、なぞった道が溝になり、長さが拍数になる', () => {
    const s = createStage(pair())
    s.hold('fire')
    s.press(s.wall(1, 0.08, 0.3))
    s.slide(s.floor(-0.8, 1.6), 0.3)
    s.slide(s.floor(0.6, 2.4), 0.4)
    expect(s.hands.draft).toMatchObject({ kind: 'fire', from: 1, target: null })
    s.slide(s.floor(1.6, 0.6), 0.4)
    expect(s.hands.draft).toMatchObject({ target: 2 })
    s.lift()
    const [trail] = s.workshop.world.links
    expect(trail).toMatchObject({ kind: 'fire', from: 1, to: 2 })
    const farthest = Math.max(...trail!.path.filter((_, i) => i % 2))
    expect(farthest).toBeGreaterThan(1.9)
    let length = 0
    for (let i = 2; i < trail!.path.length; i += 2)
      length += Math.hypot(trail!.path[i]! - trail!.path[i - 2]!, trail!.path[i + 1]! - trail!.path[i - 1]!)
    expect(trail!.beats).toBe(Math.max(1, Math.round(length / 0.5)))
    expect(s.workshop.vessel(1)!.heat).toBeCloseTo(0.15, 6)
    expect(s.open()).toBe(0)
  })

  test('器の口や胴から隣の器へまっすぐ引くと、火は宙を渡り、床の道もまっすぐになる', () => {
    const straight = (1.7 * 2 - 2 * wheelRadius(4)) / UNITS_PER_BEAT
    for (const [out, into] of [[0.95, 0.5], [0.5, 0.5], [0.5, 0.95], [0.04, 0.8]] as const) {
      const s = createStage(pair())
      s.hold('fire')
      s.press(s.wall(1, 0.05, out))
      s.slide(s.wall(2, 0, into), 0.7)
      s.lift()
      const [trail] = s.workshop.world.links
      expect(trail, `${out} → ${into}`).toMatchObject({ kind: 'fire', from: 1, to: 2 })
      expect(trail!.beats, `${out} → ${into}`).toBeLessThanOrEqual(Math.round(straight) + 1)
      expect(Math.max(...trail!.path.filter((_, i) => i % 2).map(Math.abs)), `${out} → ${into}`).toBeLessThan(0.45)
    }
  })

  test('胴から出て手前の床を回る道は、指の下にそのまま残る', () => {
    const s = createStage(pair())
    s.hold('fire')
    s.press(s.wall(1, 0.05, 0.6))
    s.slide(s.floor(0, 1.5), 0.4)
    s.slide(s.floor(0.8, 2.3), 0.4)
    s.slide(s.wall(2, 0, 0.6), 0.4)
    s.lift()
    const { path } = s.workshop.world.links[0]!
    const nearest = (x: number, z: number): number => Math.min(...path.flatMap((_, i) => (i % 2 ? [] : [Math.hypot(path[i]! - x, path[i + 1]! - z)])))
    expect(nearest(0, 1.5)).toBeLessThan(0.2)
    expect(nearest(0.4, 1.9)).toBeLessThan(0.1)
    expect(nearest(0.8, 2.3)).toBeLessThan(0.2)
    // Never behind the two: that is where the finger was over their walls.
    expect(Math.min(...path.filter((_, i) => i % 2))).toBeGreaterThan(-0.4)
  })

  test('足元から奥へ描いた遠回りも、指の下にそのまま残る', () => {
    const s = createStage(pair())
    s.hold('fire')
    s.press(s.wall(1, 0.05, 0.06))
    s.slide(s.floor(0, -2.4), 0.5)
    s.slide(s.wall(2, 0, 0.06), 0.5)
    s.lift()
    const { path } = s.workshop.world.links[0]!
    expect(Math.min(...path.filter((_, i) => i % 2))).toBeLessThan(-1.9)
  })

  test('床の輪から引いても、隣の器に届けば火の道になり、燃える長さは元に戻る', () => {
    const w = pair()
    w.vessels[0]!.burn = 3
    const s = createStage(w)
    s.hold('fire')
    s.press(s.floor(-1.7 + wheelRadius(4), 0))
    s.slide(s.floor(0.4, 0.3), 0.4)
    expect(s.workshop.vessel(1)!.burn).toBeGreaterThan(3)
    s.slide(s.wall(2, 0, 0.5), 0.3)
    expect(s.hands.draft).toMatchObject({ kind: 'fire', from: 1, target: 2 })
    s.lift()
    expect(s.workshop.world.links).toMatchObject([{ kind: 'fire', from: 1, to: 2 }])
    expect(s.workshop.world.links[0]!.beats).toBeLessThanOrEqual(5)
    expect(s.workshop.vessel(1)!.burn).toBe(3)
    expect(s.open()).toBe(0)
  })

  /** One behind the other, seen a little from above: the way to the far one leads upwards. */
  const behind = () => {
    const s = createStage(world(jar(1, 0, 0.6), jar(2, 0.4, -2.4)))
    s.hands.rig.glide({ ...s.hands.rig.camera, pitch: 0.11 }, 0.01)
    s.wait(1)
    s.hold('fire')
    return s
  }

  test('奥に立つ器へ引き上げて放すと、灼けずに火の道になる', () => {
    const s = behind()
    const { heat } = s.workshop.vessel(1)!
    s.press(s.wall(1, 0, 0.5))
    s.slide(s.wall(2, 0, 0.8), 0.6)
    s.wait(0.1)
    expect(s.hands.draft).toMatchObject({ kind: 'fire', from: 1, target: 2 })
    s.lift()
    expect(s.workshop.world.links).toMatchObject([{ kind: 'fire', from: 1, to: 2 }])
    expect(s.workshop.vessel(1)!.heat).toBeCloseTo(heat, 6)
    expect(s.open()).toBe(0)
  })

  test('手前の器のきわに軽く触れたときは、指がぶれて奥の器にかかっても、火の有無が変わるだけ', () => {
    const s = behind()
    const [near, far] = [s.wall(1, 0, 0.5), s.wall(2, 0, 0.8)]
    const between = (k: number) => ({ x: near.x + (far.x - near.x) * k, y: near.y + (far.y - near.y) * k })
    const over = (id: number) => ({ x, y }: { x: number; y: number }): boolean => {
      const hit = s.hands.at(x, y)
      return 'id' in hit && hit.id === id
    }
    const edge = Array.from({ length: 1000 }, (_, i) => between(i / 1000)).findLast(over(1))!
    const beyond = { x: edge.x, y: edge.y - 4 }
    expect(over(2)(beyond)).toBe(true)
    const { kindled } = s.workshop.vessel(1)!
    s.press(edge)
    s.slide(beyond, 0.05)
    s.wait(0.12)
    s.lift()
    expect(s.workshop.world.links).toEqual([])
    expect(s.workshop.vessel(1)!.kindled).toBe(!kindled)
    expect(s.open()).toBe(0)
  })

  test('奥の器を通り過ぎて引き上げ続ければ、道は消えて灼ける', () => {
    const s = behind()
    const { heat } = s.workshop.vessel(1)!
    s.press(s.wall(1, 0, 0.5))
    s.slide(s.wall(2, 0, 0.5), 0.6)
    s.wait(0.1)
    expect(s.hands.draft).toMatchObject({ target: 2 })
    s.by(0, -330, 0.4)
    expect(s.hands.draft).toBeNull()
    s.lift()
    expect(s.workshop.world.links).toEqual([])
    expect(s.workshop.vessel(1)!.heat).toBeGreaterThan(heat + 0.5)
    expect(s.open()).toBe(0)
  })

  test('床の輪から隣の輪へ引いても火の道になり、燃える長さは変わらない', () => {
    const w = world(jar(1, -2, 0), jar(2, 2, 0))
    w.vessels[0]!.burn = 3
    const s = createStage(w)
    s.hold('fire')
    s.press(s.floor(-2 + wheelRadius(4), 0))
    s.slide(s.floor(2 - wheelRadius(4), 0), 0.4)
    s.lift()
    expect(s.workshop.world.links).toMatchObject([{ kind: 'fire', from: 1, to: 2 }])
    expect(s.workshop.vessel(1)!.burn).toBe(3)
    expect(s.open()).toBe(0)
  })

  test('燃えている器から火の道を引くと、受け手は消えて、火が届くまで待つ', () => {
    const s = createStage(world(jar(1, -1.5, 0), jar(2, 1.5, 0)))
    s.hold('fire')
    s.tap(s.mouth(1))
    s.wait(0.3)
    s.tap(s.mouth(2))
    s.wait(0.3)
    s.press(s.wall(1, 0, 0.04))
    s.slide(s.floor(0, 1.4), 0.3)
    s.slide(s.wall(2, 0, 0.3), 0.3)
    s.lift()
    s.wait(0.1)
    const burning = (id: number): boolean => s.sound.runtime().vessels.get(id)!.burning
    expect([burning(1), burning(2)]).toEqual([true, false])
    expect(s.workshop.vessel(2)!.kindled).toBe(false)
    expect(s.sound.runtime().vessels.get(1)!.turnsLeft).toBeGreaterThan(2.9)

    let flew = 0
    for (let i = 0; i < 400 && !burning(2); i++) {
      s.wait(0.05)
      flew = Math.max(flew, s.sound.runtime().embers[0]?.t ?? 0)
    }
    expect([burning(1), burning(2)]).toEqual([false, true])
    expect(flew).toBeGreaterThan(0.8)
  })

  test('火のない器から引いたときは、受け手の火に触れない', () => {
    const s = createStage(world(jar(1, -1.5, 0), jar(2, 1.5, 0)))
    s.hold('fire')
    s.tap(s.mouth(2))
    s.wait(0.3)
    s.press(s.wall(1, 0, 0.04))
    s.slide(s.floor(0, 1.4), 0.3)
    s.slide(s.wall(2, 0, 0.3), 0.3)
    s.lift()
    s.wait(0.1)
    expect(s.workshop.world.links).toHaveLength(1)
    expect(s.sound.runtime().vessels.get(2)!.burning).toBe(true)
    expect(s.workshop.vessel(2)!.kindled).toBe(true)
  })

  test('出ていった火を自分へ戻すと、輪になる', () => {
    const s = createStage()
    s.hold('fire')
    s.press(s.floor(0.5, 0.5))
    s.slide(s.floor(2.6, 1), 0.4)
    s.slide(s.floor(0.3, 0.7), 0.4)
    s.lift()
    expect(s.workshop.world.links).toMatchObject([{ kind: 'fire', from: 1, to: 1 }])
  })

  test('床の上で下へ引くと部屋が暗くなり、触れるだけなら火にまかせる', () => {
    const s = createStage()
    s.hold('fire')
    s.press(s.floor(2.4, -1))
    s.by(0, 190, 0.4)
    s.lift()
    expect(s.workshop.world.dusk).toBeCloseTo(0.5, 1)
    s.tap(s.floor(2.4, 1))
    expect(s.workshop.world.dusk).toBeNull()
  })
})

describe('風', () => {
  test('回る向きへ払うと速くなり、払い重ねると可聴域まで届く', () => {
    const s = createStage()
    s.hold('wind')
    const speeds = [1]
    for (let i = 0; i < 7; i++) {
      s.press(s.wall(1, 0.05, 0.5))
      s.by(-130, 0, 0.09)
      s.lift()
      s.wait(0.2)
      speeds.push(s.workshop.vessel(1)!.speed)
    }
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]).toBeGreaterThan(speeds[i - 1]!)
    expect(Number.isInteger(speeds[1])).toBe(true)
    // Turns per second times sixteen marks around the wall is what the ear gets.
    expect(speeds.at(-1)! * 0.4 * 16).toBeGreaterThan(60)
    expect(s.sound.calls.filter((c) => c.name === 'scrub').length).toBeGreaterThan(10)
  })

  test('逆へ払うと遅くなり、やがて止まる。止まった器は触れると動き出す', () => {
    const s = createStage()
    s.hold('wind')
    for (let i = 0; i < 4 && s.workshop.vessel(1)!.speed > 0; i++) {
      s.press(s.wall(1, 0.95, 0.5))
      s.by(130, 0, 0.09)
      s.lift()
      s.wait(0.1)
    }
    expect(s.workshop.vessel(1)!.speed).toBe(0)
    s.tap(s.wall(1, 0, 0.5))
    expect(s.workshop.vessel(1)!.speed).toBe(1)
  })

  test('静かに擦って止めてから放せば、もとの速さに戻る', () => {
    const s = createStage()
    s.hold('wind')
    s.press(s.wall(1, 0, 0.5))
    s.by(60, 0, 0.6)
    s.by(-50, 0, 0.6)
    s.wait(0.3)
    s.lift()
    expect(s.workshop.vessel(1)!.speed).toBe(1)
    expect(s.count('spin')).toBe(0)
  })

  test('隣の器へゆっくり引くと風の縁になり、当てた場所で揺れるものが変わる', () => {
    for (const [v, zone] of [[0.55, 'body'], [1, 'rim']] as const) {
      const s = createStage(pair())
      s.hold('wind')
      s.press(s.wall(1, 0.05, 0.5))
      s.slide({ x: 800, y: 480 }, 0.7)
      expect(s.hands.draft).toMatchObject({ kind: 'wind', from: 1 })
      s.slide(s.wall(2, 0, v), 0.7)
      s.lift()
      expect(s.workshop.world.links).toMatchObject([{ kind: 'wind', from: 1, to: 2, zone }])
      expect(s.workshop.vessel(1)!.speed).toBe(1)
      expect(s.open()).toBe(0)
    }
  })

  test('床を横へ払うと、世界の速さが整数で変わる', () => {
    const s = createStage()
    s.hold('wind')
    s.press(s.floor(-2.4, 1))
    s.by(100, 0, 0.4)
    s.lift()
    expect(s.workshop.world.bpm).toBe(116)
  })
})

describe('空', () => {
  test('胴に当てていると、通り過ぎた土が削れる', () => {
    const w = world(jar())
    for (let i = 0; i < 16; i++) dab(w.vessels[0]!.field, 0, i / 16, 0.5, 0.9, 0.03)
    dab(w.vessels[0]!.field, 0, 0.4, 0.9, 0.9, 0.03)
    const s = createStage(w)
    s.hold('void')
    s.press(s.wall(1, 0, 0.5))
    s.wait(3)
    s.lift()
    expect(attacksOf(s.workshop.vessel(1)!, 0, 0.5)).toHaveLength(1)
    expect(strongestAt(s.workshop.vessel(1)!, 0).v).toBeCloseTo(0.9, 1)
  })

  test('削られる跡は、消える前に一度だけ鳴る', () => {
    // Wide gaps between the notes, so that one mark is one note.
    const w: World = { ...world(jar()), scale: 'ritsu' }
    for (let i = 0; i < 8; i++) dab(w.vessels[0]!.field, 3, i / 8, 0.5, 0.9, 0.02)
    const s = createStage(w)
    s.hold('void')
    s.press(s.wall(1, 0, 0.5))
    s.wait(6)
    const calls = s.sound.calls.filter((c) => c.name === 'touch' || c.name === 'release')
    s.lift()
    expect(new Set(calls.filter((c) => c.name === 'touch').map((c) => c.args[1]))).toEqual(new Set([3]))
    // Six seconds are more than two turns, but the second time round there is nothing left.
    expect(calls.filter((c) => c.name === 'release')).toHaveLength(8)
    expect(calls.at(-1)!.name).toBe('release')
  })

  test('縁に触れると切れ、横切るようになぞれば続けて切れる', () => {
    const w = pair()
    w.links = [
      link({ id: 1, kind: 'fire', path: [-0.68, 0.2, 0, 1.2, 0.68, 0.2] }),
      link({ id: 2, kind: 'fire', from: 2, to: 1, path: [0.68, 0.3, 0, 1.8, -0.68, 0.3] }),
      link({ id: 3, kind: 'water' }),
    ]
    const s = createStage(w)
    s.hold('void')
    const curve = linkCurve(w.links[2]!, s.stance(1), s.stance(2))
    s.tap(s.see(curve[14]!))
    expect(s.workshop.world.links.map((l) => l.id)).toEqual([1, 2])
    s.press(s.floor(0, 0.9))
    s.slide(s.floor(0, 2.2), 0.5)
    s.lift()
    expect(s.workshop.world.links).toHaveLength(0)
    expect(s.open()).toBe(0)
  })

  test('一瞬で払っても、横切った縁は残らず切れる', () => {
    const w = pair()
    w.links = [
      link({ id: 1, kind: 'fire', path: [-0.68, 0.2, 0, 1.2, 0.68, 0.2] }),
      link({ id: 2, kind: 'fire', from: 2, to: 1, path: [0.68, 0.3, 0, 1.8, -0.68, 0.3] }),
      link({ id: 3, kind: 'water' }),
    ]
    for (const frames of [1, 2, 3]) {
      const s = createStage(structuredClone(w))
      s.hold('void')
      s.press(s.floor(0, 2.6))
      s.slide({ x: s.floor(0, 0).x, y: 20 }, frames / 60)
      s.lift()
      expect(s.workshop.world.links, `${frames}`).toHaveLength(0)
    }
  })

  test('足を一秒押し続けると床に還り、途中で放せば戻ってくる', () => {
    const s = createStage()
    s.hold('void')
    s.press(s.wall(1, 0, 0.03))
    s.wait(0.6)
    expect(s.hands.bodies.poseOf(1).lift).toBeLessThan(-0.3)
    s.lift()
    s.wait(1.5)
    expect(s.workshop.world.vessels).toHaveLength(1)
    expect(s.hands.bodies.poseOf(1).lift).toBe(0)
    s.press(s.wall(1, 0, 0.03))
    s.wait(1.2)
    expect(s.workshop.world.vessels).toHaveLength(0)
    s.lift()
    expect(s.open()).toBe(0)
  })
})

describe('縁の太さ', () => {
  test.each(['hand', 'water'] as const)('%s で縁を上へ引くと、流れが太くなる', (element) => {
    const w = pair()
    w.links = [link({ kind: 'water' })]
    const s = createStage(w)
    s.hold(element)
    s.press(s.see(linkCurve(w.links[0]!, s.stance(1), s.stance(2))[14]!))
    s.by(0, -69, 0.3)
    s.lift()
    expect(s.workshop.link(1)!.amount).toBeCloseTo(0.8, 1)
  })
})

describe('走査', () => {
  test('床を長く押して放すと波が広がり、届いた器が一度ずつ答える。火は要らない', () => {
    const s = createStage(pair())
    s.hold('hand')
    s.press(s.floor(-0.2, -1.4))
    s.wait(1)
    expect(s.hands.scans.waves).toMatchObject([{ radius: 0 }])
    s.lift()
    s.wait(2)
    const pings = s.sound.calls.filter((c) => c.name === 'ping')
    expect(pings.map((c) => c.args[0]).sort()).toEqual([1, 2])
    expect(pings[0]!.args[1]).toBeGreaterThan(0.3)
    expect(s.verbs).toHaveLength(0)
  })

  const scanning = (seconds: number, point?: (s: ReturnType<typeof createStage>) => { x: number; y: number }) => {
    const s = createStage(pair())
    const key = (down: boolean) => s.hands.key({ code: 'KeyP', down, repeat: false, shift: false, command: false })
    if (point) s.hands.point({ ...point(s), t: 0, pressure: 0.5, shift: false, alt: false })
    s.wait(0.05)
    key(true)
    s.wait(seconds)
    key(false)
    const wave = { ...s.hands.scans.waves[0]! }
    s.wait(1.5)
    return { wave, pings: s.sound.calls.filter((c) => c.name === 'ping') }
  }

  test('鍵でも放てて、押した長さが強さになる。軽く叩くだけでもよい', () => {
    const [short, long] = [scanning(0.05), scanning(1.4)]
    expect(short.pings).toHaveLength(2)
    expect(long.pings).toHaveLength(2)
    expect(long.wave.strength).toBeGreaterThan(2 * short.wave.strength)
  })

  test('器の上で放つと、壁のどこを指していても、波はその器の足元から出る', () => {
    const { wave } = scanning(0.05, (s) => s.wall(2, 0, 0.9))
    expect(wave).toMatchObject({ x: 1.7, z: 0 })
  })
})

describe('鍵盤', () => {
  const stroke = (code: string, over = {}) => ({ code, down: true, repeat: false, shift: false, command: false, ...over })

  test('数字で持ち替え、上の段で土、中の段で跡を選ぶ', () => {
    const s = createStage()
    s.hands.key(stroke('Digit4'))
    expect(s.hands.held.element).toBe('fire')
    s.hands.key(stroke('KeyR'))
    expect(s.hands.held).toMatchObject({ element: 'earth', clay: 3 })
    s.hands.key(stroke('KeyD'))
    expect(s.hands.held).toMatchObject({ element: 'earth', clay: 3, mark: 'rope' })
  })

  test('空白の鍵で火が入り、もう一度で消える。どの器も灯っていなければ、始まりになる器を灯す', () => {
    const w = pair()
    w.links = [link({ kind: 'fire', path: [-0.68, 0, 0.68, 0] })]
    const s = createStage(w)
    s.hands.key(stroke('Space'))
    expect(s.workshop.world.vessels.map((v) => v.kindled)).toEqual([true, false])
    expect(s.sound.calls.at(-1)!.name).toBe('play')
    s.wait(0.1)
    s.hands.key(stroke('Space'))
    expect(s.sound.calls.at(-1)!.name).toBe('stop')
  })

  test('取り消しとやり直し', () => {
    const s = createStage()
    s.hold('hand')
    s.press(s.wall(1, 0, 1))
    s.by(110, 0, 0.3)
    s.lift()
    const { twist } = s.workshop.vessel(1)!
    s.hands.key(stroke('KeyZ', { command: true }))
    expect(s.workshop.vessel(1)!.twist).toBe(0)
    s.hands.key(stroke('KeyZ', { shift: true }))
    expect(s.workshop.vessel(1)!.twist).toBe(twist)
  })

  test('指のほかに誰かが書いている途中でも、書いた所までがすぐに取り消され、書いていた者はそれを知る', () => {
    const s = createStage()
    let cut = 0
    const close = openStep(s.workshop, () => cut++)
    s.workshop.setTwist(1, 0.5)
    s.hands.key(stroke('KeyZ'))
    expect(s.workshop.vessel(1)!.twist).toBe(0)
    expect(cut).toBe(1)
    close()
    s.hands.key(stroke('KeyZ', { shift: true }))
    expect(s.workshop.vessel(1)!.twist).toBe(0.5)
    expect(cut).toBe(1)
  })

  test('ブラウザの近道は奪わない', () => {
    const s = createStage()
    expect(s.hands.key(stroke('KeyR', { command: true }))).toBe(false)
    expect(s.hands.key(stroke('Digit1', { command: true }))).toBe(false)
    expect(s.hands.held.element).toBe('earth')
  })
})

describe('板', () => {
  test('板を押すと持ち替わり、後ろの世界には触れない', () => {
    const s = createStage()
    s.wait(1)
    const water = s.hands.tray.tiles.find((t) => t.glyph === '水')!
    s.tap({ x: water.x + 20, y: water.y + 20 })
    expect(s.hands.held.element).toBe('water')
    expect(s.verbs).toHaveLength(0)
  })
})

describe('眺めるだけの視点', () => {
  test('道具が消え、触れても世界は変わらない', () => {
    const s = createStage()
    s.hands.watch(true)
    s.wait(2.5)
    expect(s.hands.tray.tiles.every((t) => t.alpha < 0.01)).toBe(true)
    s.press({ x: 800, y: 500 })
    s.by(100, 0, 0.3)
    s.lift()
    expect(s.verbs).toHaveLength(0)
  })

  test('曲を撮り続け、触れば手に渡し、放っておけばまた撮り始める', () => {
    const s = createStage()
    s.hands.watch(true)
    s.wait(0.5)
    expect(s.hands.shot).not.toBeNull()
    s.press({ x: 800, y: 500 })
    s.by(60, 0, 0.3)
    s.lift()
    expect(s.hands.shot).toBeNull()
    s.wait(5)
    expect(s.hands.shot).toBeNull()
    s.wait(2)
    expect(s.hands.shot).not.toBeNull()
    s.hands.watch(false)
    s.wait(8)
    expect(s.hands.shot).toBeNull()
  })

  test('動きを減らしたい人には、道具だけを消して、視点は止めておく', () => {
    const s = createStage(undefined, { still: () => true })
    s.hands.watch(true)
    s.wait(2.5)
    expect(s.hands.tray.tiles.every((t) => t.alpha < 0.01)).toBe(true)
    const before = structuredClone(s.hands.rig.camera)
    s.wait(20)
    expect(s.hands.shot).toBeNull()
    expect(s.hands.rig.camera).toEqual(before)
  })
})

describe('次のコマを待たずに押しても', () => {
  test('取り消しで消えたばかりの縁や器は、もう掴めない', () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = createStage(pair())
    s.workshop.pour(1, 2)
    s.wait(1 / 60)
    const [edge, wall] = [s.see(linkCurve(s.workshop.world.links[0]!, s.stance(1), s.stance(2))[14]!), s.wall(2, 0, 0.5)]
    s.workshop.undo()
    s.workshop.sink(2)
    for (const element of ['hand', 'earth', 'water', 'fire', 'wind', 'void'] as const) {
      s.hold(element)
      for (const at of [edge, wall]) {
        // As if each of these came before the picture has caught up.
        s.press(at)
        s.lift()
        expect(s.open(), element).toBe(0)
      }
    }
    expect(complaints).not.toHaveBeenCalled()
    complaints.mockRestore()
  })
})

describe('でたらめに触っても', () => {
  test('壊れず、取り消しの区切りが閉じ、面は 0..1 に収まる', () => {
    let seed = 20261226
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647
    const w = pair()
    w.links = [link({ kind: 'fire', path: [-0.68, 0.2, 0, 1.2, 0.68, 0.2] }), link({ id: 2, kind: 'water' }), link({ id: 3, kind: 'wind', zone: 'rim' })]
    for (let i = 0; i < 16; i++) dab(w.vessels[0]!.field, i % 6, i / 16, 0.1 + 0.05 * i, 0.9, 0.03)
    const s = createStage(w)
    const elements = ['hand', 'earth', 'water', 'fire', 'wind', 'void'] as const
    const marks = ['line', 'comb', 'rope', 'chatter'] as const
    const places = () => {
      const ids = s.workshop.world.vessels.map((v) => v.id)
      const id = ids[Math.floor(random() * ids.length)]
      if (id === undefined || random() < 0.3) return { x: random() * 1600, y: random() * 1000 }
      const r = random()
      return r < 0.4 ? s.wall(id, random(), random()) : r < 0.6 ? s.mouth(id) : r < 0.8 ? s.comb(id, random() * 2) : s.floor(s.workshop.vessel(id)!.x, s.workshop.vessel(id)!.z + 1)
    }
    for (let i = 0; i < 260; i++) {
      s.hold(elements[Math.floor(random() * 6)]!, undefined)
      if (random() < 0.4) s.hold('earth', marks[Math.floor(random() * 4)]!)
      s.press(places(), { shift: random() < 0.1, alt: random() < 0.2 })
      for (let k = 0; k < 3; k++) s.slide(places(), 0.02 + random() * 0.25)
      if (random() < 0.12) s.hands.lose()
      else s.lift()
      if (random() < 0.2) s.hands.key({ code: 'KeyZ', down: true, repeat: false, shift: random() < 0.3, command: false })
      if (random() < 0.1) s.wait(0.6)
    }
    s.wait(3)
    expect(s.open()).toBe(0)
    expect(s.hands.working).toBe(false)
    for (const v of s.workshop.world.vessels) {
      expect(v.field.every((x) => x >= 0 && x <= 1)).toBe(true)
      expect([v.x, v.z, v.height, v.twist, v.speed, v.heat, v.wet].every(Number.isFinite)).toBe(true)
    }
    expect(Object.values(s.hands.rig.camera).flat().every(Number.isFinite)).toBe(true)
  })
})
