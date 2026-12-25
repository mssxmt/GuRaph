import { describe, expect, test } from 'vitest'
import type { Runtime } from '../../src/core/contract.ts'
import { fixtureWorld } from '../../src/core/fixture.ts'
import { LEARNT, deedsAt, hintAt } from '../../src/hands/hints.ts'
import { createLens } from '../../src/hands/lens.ts'
import { beatAt, figuresAt, noteOf, turning } from '../../src/hands/measure.ts'
import type { Hit } from '../../src/hands/pick.ts'
import { HOME } from '../../src/hands/rig.ts'
import { type Held, type TrayInput, createTray, slotsOf } from '../../src/hands/tray.ts'

const FRAME = 1 / 60
const held = (over: Partial<Held> = {}): Held => ({ element: 'hand', clay: 0, mark: 'line', ...over })
const input = (over: Partial<TrayInput> = {}): TrayInput => ({
  width: 1600, height: 1000, held: held(), pointer: null, busy: false, hidden: false, ...over,
})
const run = (tray: ReturnType<typeof createTray>, seconds: number, over: Partial<TrayInput> = {}): void => {
  for (let i = 0; i < seconds / FRAME; i++) tray.step(FRAME, input(over))
}

const wall = (over: Partial<Extract<Hit, { kind: 'vessel' }>> = {}): Hit => ({
  kind: 'vessel', id: 1, zone: 'body', edge: 0, u: 0.25, v: 0.5, angle: 0, point: [0, 1, 0.8], ...over,
})

describe('道具の板', () => {
  test('六枚が画面の下に、左右の中央へそろって並ぶ', () => {
    const tray = createTray()
    run(tray, 1.5)
    const row = tray.tiles.filter((t) => t.face.kind === 'element')
    expect(row.map((t) => t.glyph).join('')).toBe('手土水火風空')
    expect((row[0]!.x + row[5]!.x + row[5]!.w) / 2).toBeCloseTo(800, 0)
    for (const t of row) {
      expect(t.y).toBeGreaterThan(860)
      expect(t.y + t.h).toBeLessThan(1000)
      expect(t.alpha).toBeGreaterThan(0.95)
    }
  })

  test('見えている板を押すと、その面が返る', () => {
    const tray = createTray()
    run(tray, 1.5)
    const fire = tray.tiles.find((t) => t.glyph === '火')!
    expect(tray.faceAt(fire.x + fire.w / 2, fire.y + fire.h / 2)).toEqual({ kind: 'element', element: 'fire' })
    expect(tray.faceAt(800, 500)).toBeNull()
  })

  test('土を持つと、その上に土六枚と跡四枚が現れ、手放すと消える', () => {
    const tray = createTray()
    run(tray, 1)
    const upper = () => tray.tiles.filter((t) => t.face.kind !== 'element')
    expect(upper().every((t) => t.alpha < 0.05)).toBe(true)
    run(tray, 1.5, { held: held({ element: 'earth', clay: 3 }) })
    expect(upper()).toHaveLength(10)
    expect(upper().every((t) => t.alpha > 0.9)).toBe(true)
    const row = tray.tiles.find((t) => t.glyph === '土')!
    expect(upper().every((t) => t.y + t.h < row.y)).toBe(true)
    expect(tray.tiles.find((t) => t.glyph === '黒曜')!.selected).toBeGreaterThan(0.95)
    run(tray, 1.5)
    expect(upper().every((t) => t.alpha < 0.05)).toBe(true)
  })

  test('四秒触らないと沈んで端だけ残り、下に寄ると浮く', () => {
    const tray = createTray()
    run(tray, 3.5)
    expect(tray.tiles[0]!.y).toBeLessThan(920)
    run(tray, 3)
    expect(tray.tiles[0]!.y).toBeGreaterThan(975)
    expect(tray.tiles[0]!.y).toBeLessThan(1000)
    run(tray, 1.2, { pointer: { x: 800, y: 960 } })
    expect(tray.tiles[0]!.y).toBeLessThan(920)
  })

  test('器に触れているあいだは退き、眺めるだけのときは消える', () => {
    const tray = createTray()
    run(tray, 1)
    run(tray, 1.5, { busy: true, pointer: { x: 800, y: 960 } })
    expect(tray.tiles[0]!.y).toBeGreaterThan(970)
    run(tray, 2, { hidden: true })
    expect(tray.tiles.every((t) => t.alpha < 0.01)).toBe(true)
  })

  test('狭い画面でも、はみ出さず重ならない', () => {
    for (const width of [360, 520, 900]) {
      const slots = slotsOf(width, 700, 0)
      for (const s of slots) {
        expect(s.x).toBeGreaterThanOrEqual(0)
        expect(s.x + s.w).toBeLessThanOrEqual(width)
      }
      for (const [i, a] of slots.entries())
        for (const b of slots.slice(i + 1))
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
    }
  })
})

describe('指先の一行', () => {
  test('持ち物と場所で、これから起きることが変わる', () => {
    const say = (h: Held, hit: Hit, burning = false): string | undefined => hintAt(h, hit, burning, {})?.words
    expect(say(held(), wall({ zone: 'rim' }))).toBe('捻る　和音がほどける')
    expect(say(held(), wall({ zone: 'mouth' }))).toBe('火を入れる')
    expect(say(held(), wall({ zone: 'mouth' }), true)).toBe('火を消す')
    expect(say(held(), wall({ edge: 1 }))).toBe('ふくらます　この高さが響く')
    expect(say(held({ element: 'earth' }), wall())).toBe('盛る　ここが鳴る')
    expect(say(held({ element: 'earth', mark: 'comb' }), wall())).toBe('並べて盛る　和音になる')
    expect(say(held({ element: 'earth' }), { kind: 'ground', x: 3, z: 0 })).toBe('すくい上げる　新しい器')
    expect(say(held({ element: 'void' }), wall({ zone: 'foot' }))).toBe('押し続ける　床に還る')
    expect(say(held({ element: 'void' }), { kind: 'link', id: 1, t: 0.5 })).toBe('縁を切る')
  })

  test('五回使った操作の言葉は消え、まだ知らない操作の言葉に替わる', () => {
    expect(hintAt(held(), wall(), false, { knead: LEARNT })?.deed).toBe('fold')
    expect(hintAt(held(), wall(), false, { knead: LEARNT, fold: LEARNT, knock: LEARNT })).toBeNull()
    expect(hintAt(held(), wall(), false, { knead: LEARNT, fold: LEARNT, knock: LEARNT }, true)?.deed).toBe('knead')
  })

  test('どの持ち物でどこに触れても、できることが必ず一つはある', () => {
    const places: Hit[] = [
      wall(), wall({ zone: 'mouth' }), wall({ zone: 'rim' }), wall({ edge: -1 }), wall({ zone: 'foot', v: 0.03 }),
      wall({ zone: 'foot', v: 0, point: [1, 0, 0] }), { kind: 'comb', id: 1, v: 0.5 }, { kind: 'wheel', id: 1, angle: 0, radius: 1 },
      { kind: 'link', id: 1, t: 0.5 }, { kind: 'ground', x: 4, z: 0 }, { kind: 'sky' },
    ]
    for (const element of ['hand', 'earth', 'water', 'fire', 'wind', 'void'] as const)
      for (const place of places) expect(deedsAt(held({ element }), place).length, `${element} ${place.kind}`).toBeGreaterThan(0)
  })
})

describe('添える数値', () => {
  test('音名はいちばん近い平均律で、ずれが聞こえるときだけセントを付ける', () => {
    expect(noteOf(440)).toBe('A4')
    expect(noteOf(261.6256)).toBe('C4')
    expect(noteOf(440 * 2 ** (14 / 1200))).toBe('A4+14')
    expect(noteOf(440 * 2 ** (-31 / 1200))).toBe('A4−31')
  })

  test('拍の位置は一拍目を 1 と数える', () => {
    expect(beatAt(0, 4)).toBe('1.00/4')
    expect(beatAt(0.25, 8)).toBe('3.00/8')
    expect(beatAt(0.5, 0.5)).toBe('1.25/0.5')
  })

  test('ゆっくりなら一周の秒数、速ければ毎秒の回転数で言う', () => {
    expect(turning(0.4)).toBe('2.50 s/rev')
    expect(turning(55)).toBe('55.0 rev/s')
    expect(turning(0)).toBe('0 rev/s')
  })

  test('触っている所の値は、鳴らす側が使う値と同じ', () => {
    const world = fixtureWorld()
    const runtime: Runtime = { time: 0, beat: 0, playing: false, vessels: new Map(), embers: [], streams: new Map(), level: 0 }
    const lens = createLens({ ...HOME, target: [0, 1, 0] }, 1600, 1000)
    const say = (hit: Hit, h: Held = held()): string => figuresAt(hit, h, world, runtime, lens)
    expect(say(wall({ u: 0.25 }), held({ element: 'earth' }))).toMatch(/^[A-G]♯?\d  \d+\.\d Hz  3\.00\/8$/)
    expect(say({ kind: 'link', id: 1, t: 0.4 })).toBe('8 beats  100 %')
    expect(say({ kind: 'ground', x: 1, z: 2 }, held({ element: 'wind' }))).toBe('96 BPM')
    expect(say({ kind: 'comb', id: 3, v: 0.5 })).toContain('律')
  })
})
