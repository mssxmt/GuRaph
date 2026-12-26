/**
 * Plays the app the way a person would: a muted headless Chrome, a real mouse, and a look at the world afterwards.
 *
 *   PORT=4650 npx vite &
 *   node test/hands/play.ts [name …] [--url http://127.0.0.1:4650/] [--out out/hands]
 *
 * Without names everything is played. Exits 1 when something did not do what it should, or the page complained.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { type Page, chromium } from 'playwright-core'
import type { World } from '../../src/core/contract.ts'
import type { App } from '../../src/app/app.ts'

declare const window: { guraph: App }

type Vec3 = [number, number, number]
interface Point {
  x: number
  y: number
}

const args = process.argv.slice(2)
const flag = (name: string, otherwise: string): string => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? otherwise : args.splice(i, 2)[1]!
}
const url = flag('url', 'http://127.0.0.1:4650/')
const out = flag('out', 'out/hands')
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--mute-audio', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
})
const complaints: string[] = []

/** A person in front of the page. */
class Player {
  readonly page: Page
  private at: Point = { x: 800, y: 500 }
  constructor(page: Page) {
    this.page = page
  }

  wait = (seconds: number): Promise<void> => this.page.waitForTimeout(seconds * 1000)
  key = (key: string): Promise<void> => this.page.keyboard.press(key)
  picture = async (name: string): Promise<void> => void (await this.page.screenshot({ path: `${out}/${name}.png` }))
  world = <T>(look: (world: World) => T): Promise<T> =>
    this.page.evaluate(`(${look.toString()})(window.guraph.workshop.world)`) as Promise<T>
  app = <T>(look: (app: App) => T | Promise<T>): Promise<T> => this.page.evaluate(`(${look.toString()})(window.guraph)`) as Promise<T>
  see = (p: Vec3): Promise<Point> => this.page.evaluate((q) => window.guraph.hands.lens.spot(q), p)
  wall = (id: number, v: number, aside = 0): Promise<Point> =>
    this.page.evaluate(async ([i, h, dx]) => {
      const { lens, stance } = window.guraph.hands
      const s = stance(i!)!
      const facing = Math.atan2(lens.eye[0] - s.x, lens.eye[2] - s.z) + dx! * 6.2832
      // Asked of the page itself: what is seen and touched is narrower towards the ends than the width that is stored.
      const { radiusAt } = (await import('/src/core/geometry.ts' as string)) as typeof import('../../src/core/geometry.ts')
      const r = radiusAt(s.vessel.profile, h!) * s.spread
      return lens.spot([s.x + Math.sin(facing) * r, s.y + h! * s.height, s.z + Math.cos(facing) * r])
    }, [id, v, aside])
  mouth = (id: number): Promise<Point> =>
    this.page.evaluate((i) => {
      const { lens, stance } = window.guraph.hands
      const s = stance(i)!
      return lens.spot([s.x + s.bendX, s.y + s.height, s.z + s.bendZ])
    }, id)
  comb = async (id: number, y: number): Promise<Point> => {
    const [x, z] = await this.page.evaluate((i) => {
      const v = window.guraph.workshop.vessel(i)!
      let girth = 0
      for (const r of v.profile) girth = Math.max(girth, r)
      return [v.x - Math.max(girth + 0.2, 0.62 + 0.2 * Math.sqrt(v.beats) + 0.13), v.z] as const
    }, id)
    return this.see([x, y, z])
  }

  async go(p: Point): Promise<void> {
    await this.page.mouse.move((this.at = p).x, p.y)
  }
  async down(p: Point, button: 'left' | 'right' | 'middle' = 'left'): Promise<void> {
    await this.go(p)
    await this.wait(0.05)
    await this.page.mouse.down({ button })
  }
  /** Moves at the pace of a hand, not in one jump. */
  async slide(p: Point, seconds = 0.4): Promise<void> {
    const from = this.at
    const started = performance.now()
    for (let t = 0; t < 1; ) {
      t = Math.min(1, (performance.now() - started) / (seconds * 1000))
      await this.page.mouse.move(from.x + (p.x - from.x) * t, from.y + (p.y - from.y) * t)
      await this.page.waitForTimeout(4)
    }
    this.at = p
  }
  by = (dx: number, dy: number, seconds = 0.4): Promise<void> => this.slide({ x: this.at.x + dx, y: this.at.y + dy }, seconds)
  up = (button: 'left' | 'right' | 'middle' = 'left'): Promise<void> => this.page.mouse.up({ button })
  async tap(p: Point): Promise<void> {
    await this.down(p)
    await this.wait(0.06)
    await this.up()
    await this.wait(0.1)
  }
}

interface Scene {
  name: string
  /** Vessels to start with, or 'first' for what a newcomer finds. */
  start: 'first' | 'one' | 'two'
  play(p: Player, check: (what: string, ok: boolean, seen?: unknown) => void): Promise<void>
}

const scenes: Scene[] = []
const scene = (name: string, start: Scene['start'], play: Scene['play']): void => void scenes.push({ name, start, play })

scene('最初の一分', 'first', async (p, check) => {
  await p.wait(2.2)
  await p.picture('01-first-sight')
  const resting = await p.app((a) => a.frame.dusk)
  await p.go(await p.mouth(1))
  await p.wait(0.6)
  await p.picture('02-over-the-mouth')
  await p.tap(await p.mouth(1))
  await p.wait(3.4)
  check('口に触れると火が入る', await p.app((a) => a.frame.runtime.vessels.get(1)!.burning))
  check('宇宙へ少し近づく', (await p.app((a) => a.frame.dusk)) > resting + 0.05, await p.app((a) => a.frame.dusk))
  check('音が動き出す', await p.app((a) => a.sound.running))
  await p.wait(1)
  await p.picture('03-lit')

  const before = await p.world((w) => w.vessels[0]!.field.reduce((a, b) => a + b, 0))
  await p.down(await p.wall(1, 0.62))
  await p.wait(1.6)
  await p.picture('04-laying')
  await p.up()
  check('壁に触れると土が盛られる', (await p.world((w) => w.vessels[0]!.field.reduce((a, b) => a + b, 0))) > before + 20)
  await p.wait(2.4)
  await p.picture('05-laid')

  const floor = await p.app((a) => a.engravings.length + a.frame.engravings.length)
  check('次の一言が床に出ている', floor > 0)
  await p.down(await p.see([2.9, 0, 0.2]))
  await p.by(6, -170, 0.6)
  await p.wait(0.2)
  await p.picture('06-scooping')
  await p.up()
  await p.wait(0.6)
  check('床をすくうと器になる', (await p.world((w) => w.vessels.length)) === 2)
  check('新しい器にもすぐ火が入る', await p.app((a) => a.frame.runtime.vessels.get(2)!.burning))
  await p.wait(2)
  await p.picture('07-two')

  await p.key('4')
  await p.down(await p.wall(1, 0.2))
  await p.slide(await p.see([1.5, 0, 1.6]), 0.5)
  await p.picture('08-trail')
  await p.slide(await p.wall(2, 0.4), 0.5)
  await p.wait(0.2)
  await p.up()
  await p.wait(0.4)
  check('火の道で結ばれる', (await p.world((w) => w.links.filter((l) => l.kind === 'fire').length)) === 1)
  check('受け手は火を待つ', !(await p.app((a) => a.frame.runtime.vessels.get(2)!.burning)))
  await p.picture('09-tied')
  await p.wait(0.5)
  check('手引きが終わる', await p.app((a) => a.frame.engravings.every((e) => e.alpha < 1)))
})

const clay = (w: World): number => w.vessels[0]!.field.reduce((a, b) => a + b, 0)

scene('手 胴', 'one', async (p, check) => {
  await p.app((a) => {
    for (let i = 0; i < 16; i++) a.workshop.lay(1, 0, { u: i / 16, v: 0.5 }, { u: i / 16, v: 0.5 }, { amount: 0.9 })
  })
  await p.key('1')
  const image = (w: World): number => w.vessels[0]!.field.reduce((sum, x, i) => (x > 0.2 ? (sum * 31 + i) % 1000003 : sum), 7)
  const before = await p.world(image)
  await p.down(await p.wall(1, 0.5))
  await p.wait(0.5)
  const phase = await p.app((a) => a.frame.runtime.vessels.get(1)!.phase)
  await p.wait(0.4)
  const later = await p.app((a) => a.frame.runtime.vessels.get(1)!.phase)
  check('掴むとろくろが止まる', Math.abs(later - phase) < 0.004, later - phase)
  await p.by(110, -70, 0.5)
  await p.picture('10-knead')
  await p.up()
  check('引くと模様が動く', (await p.world(image)) !== before)
  await p.key('z')
  check('Z で元に戻る', (await p.world(image)) === before)

  await p.down(await p.wall(1, 0.5))
  await p.wait(0.2)
  for (let i = 0; i < 4; i++) await p.by(i % 2 ? -70 : 70, 0, 0.12)
  await p.up()
  check('揺すると揉まれる', (await p.app((a) => a.hands.uses.fold ?? 0)) >= 1)
  await p.tap(await p.wall(1, 0.7))
  check('叩ける', (await p.app((a) => a.hands.uses.knock ?? 0)) === 1)
})

scene('手 形', 'one', async (p, check) => {
  await p.key('1')
  const edge = await p.wall(1, 0.6, 0.247)
  await p.go(edge)
  await p.wait(0.4)
  await p.picture('11-edge')
  const widest = (w: World): number => w.vessels[0]!.profile[38]!
  const before = await p.world(widest)
  await p.down(edge)
  await p.by(60, 0)
  await p.picture('12-shape')
  await p.up()
  check('きわを引くとふくらむ', (await p.world(widest)) > before + 0.08, await p.world(widest))

  await p.down(await p.wall(1, 1))
  await p.by(150, 4)
  await p.picture('13-twist')
  await p.up()
  check('縁を横へ引くと捻れる', Math.abs(await p.world((w) => w.vessels[0]!.twist)) > 0.1, await p.world((w) => w.vessels[0]!.twist))
  await p.down(await p.wall(1, 1))
  await p.by(3, -110)
  await p.up()
  check('縁を上へ引くと伸びる', (await p.world((w) => w.vessels[0]!.height)) > 2.3, await p.world((w) => w.vessels[0]!.height))
})

scene('手 足とろくろ', 'one', async (p, check) => {
  await p.key('1')
  await p.down(await p.wall(1, 0.03))
  await p.by(170, 30, 0.6)
  await p.picture('14-carry')
  await p.up()
  check('足を引くと動く', (await p.world((w) => w.vessels[0]!.x)) > 0.5, await p.world((w) => w.vessels[0]!.x))
  await p.wait(0.5)

  await p.page.keyboard.down('Shift')
  await p.down(await p.wall(1, 0.03))
  await p.by(80, 0)
  await p.up()
  await p.page.keyboard.up('Shift')
  check('Shift で芯がずれる', (await p.world((w) => w.vessels[0]!.lean)) > 0.3, await p.world((w) => w.vessels[0]!.lean))

  const [x, z, r] = await p.world((w) => [w.vessels[0]!.x, w.vessels[0]!.z, 0.62 + 0.2 * Math.sqrt(w.vessels[0]!.beats)] as const)
  await p.down(await p.see([x + r, 0, z]))
  await p.slide(await p.see([x + r + 0.3, 0, z]))
  await p.picture('15-beats')
  await p.up()
  check('ろくろを広げると拍が増える', (await p.world((w) => w.vessels[0]!.beats)) > 5, await p.world((w) => w.vessels[0]!.beats))

  await p.down(await p.comb(1, 1))
  await p.by(0, -60)
  await p.up()
  check('櫛をずらすと高さが変わる', (await p.world((w) => w.vessels[0]!.shift)) > 1, await p.world((w) => w.vessels[0]!.shift))
  const scale = await p.world((w) => w.scale)
  await p.tap(await p.comb(1, 1))
  check('櫛を叩くと音階が替わる', (await p.world((w) => w.scale)) !== scale)
})

scene('手 投げる', 'one', async (p, check) => {
  await p.app((a) => {
    for (let i = 0; i < 16; i++) a.workshop.lay(1, i % 3 === 0 ? 3 : 0, { u: i / 16, v: 0.2 + (i % 5) * 0.14 }, { u: i / 16, v: 0.2 + (i % 5) * 0.14 }, { amount: 0.9 })
  })
  await p.key('1')
  await p.down(await p.wall(1, 0.03))
  await p.wait(0.15)
  await p.by(4, -330, 0.13)
  await p.up()
  await p.wait(0.12)
  const lip = await p.mouth(1)
  await p.picture('16-airborne')
  check('宙にいる間も、縁まで画面に収まる', lip.y > 0, lip.y)
  await p.wait(1.4)
  await p.picture('17-mended')
  check('投げると割れて継がれる', (await p.app((a) => a.hands.uses.throw ?? 0)) === 1)
  check('割れ目に金が入る', (await p.world((w) => w.vessels[0]!.field.slice(6 * 131072, 7 * 131072).reduce((a, b) => a + b, 0))) > 10)
  check('元の場所に戻る', Math.abs(await p.world((w) => w.vessels[0]!.x)) < 0.15, await p.world((w) => w.vessels[0]!.x))
})

scene('手 写す', 'one', async (p, check) => {
  await p.app((a) => {
    for (let i = 0; i < 5; i++) a.workshop.lay(1, i % 2 ? 1 : 5, { u: i / 5, v: 0.3 + i * 0.1 }, { u: i / 5 + 0.12, v: 0.3 + i * 0.1 }, { amount: 0.9 })
  })
  await p.key('1')
  await p.tap(await p.mouth(1))
  await p.page.keyboard.down('Alt')
  await p.go(await p.wall(1, 0.03))
  await p.wait(0.6)
  const words = await p.app((a) => a.hands.whisper.words)
  check('⌥ で写せることが、触る前に分かる', words.includes('写す'), words)
  await p.down(await p.wall(1, 0.03))
  await p.by(150, 0, 0.3)
  await p.picture('17a-copying')
  await p.by(230, 0, 0.4)
  await p.up()
  await p.page.keyboard.up('Alt')
  await p.wait(0.5)
  await p.picture('17b-copied')
  check('同じ器が二つになる', (await p.world((w) => w.vessels.length)) === 2)
  check('写しもすぐ鳴る', await p.app((a) => a.frame.runtime.vessels.get(2)!.burning))
  await p.key('z')
  check('一手で戻る', (await p.world((w) => w.vessels.length)) === 1)
})

scene('ろくろの輪', 'one', async (p, check) => {
  await p.app((a) => {
    for (let i = 0; i < 4; i++) a.workshop.lay(1, 3, { u: i / 4, v: 0.3 }, { u: i / 4, v: 0.3 }, { amount: 0.9 })
  })
  const rim = (turns: number, away = 0): Promise<Point> =>
    p.see([Math.sin(turns * 6.2832) * (0.62 + 0.2 * 2 + away), 0, Math.cos(turns * 6.2832) * (0.62 + 0.2 * 2 + away)])
  await p.tap(await p.mouth(1))
  await p.key('1')
  await p.down(await rim(0.02))
  for (let i = 1; i <= 8; i++) await p.slide(await rim(0.02 + i * 0.016), 0.08)
  await p.wait(0.3)
  await p.picture('17c-late')
  const told = await p.app((a) => a.hands.whisper.words)
  await p.up()
  check('輪に沿って引くと、頭が十六分ずつずれる', (await p.world((w) => w.vessels[0]!.offset)) === 0.875, await p.world((w) => w.vessels[0]!.offset))
  check('ずれた分が読める', told.includes('遅れる'), told)
  check('拍数は変わらない', (await p.world((w) => w.vessels[0]!.beats)) === 4)
  await p.key('4')
  await p.go(await rim(0.12))
  await p.wait(0.6)
  await p.picture('17d-over-the-ring-with-fire')
  await p.down(await rim(0.12))
  await p.slide(await rim(0.12, -0.5), 0.5)
  await p.wait(0.2)
  await p.picture('17e-stoking')
  const turns = await p.world((w) => w.vessels[0]!.burn)
  check('火で輪を内へ引くと、燃える周の数が決まる', turns > 0 && turns < 64, turns)
  await p.slide(await rim(0.12, 1.4), 0.5)
  await p.up()
  check('外へ引ききると、消すまで燃える', (await p.world((w) => w.vessels[0]!.burn)) === 0)
  await p.key('z')
  await p.key('z')
  check('二手で元に戻る', await p.world((w) => w.vessels[0]!.offset === 0 && w.vessels[0]!.burn === 0))
})

scene('手 重ねる', 'two', async (p, check) => {
  await p.key('1')
  await p.down(await p.wall(1, 0.03))
  await p.slide(await p.wall(2, 0.03), 0.8)
  await p.picture('18-merging')
  await p.up()
  check('重ねると一つになる', (await p.world((w) => w.vessels.length)) === 1, await p.world((w) => w.vessels.length))
})

scene('手 視点', 'one', async (p, check) => {
  await p.key('1')
  const yaw = await p.app((a) => a.camera.yaw)
  await p.down({ x: 300, y: 850 })
  await p.by(200, 0)
  await p.up()
  check('床を引くと部屋が回る', Math.abs((await p.app((a) => a.camera.yaw)) - yaw) > 0.05)
  await p.key('2')
  const again = await p.app((a) => a.camera.yaw)
  await p.down({ x: 800, y: 500 }, 'right')
  await p.by(-200, 40)
  await p.up('right')
  check('右ドラッグはいつでも視点', Math.abs((await p.app((a) => a.camera.yaw)) - again) > 0.05 && (await p.world(clay)) === 0)
  await p.wait(1)
  const far = await p.app((a) => a.camera.distance)
  await p.go(await p.wall(1, 0.5))
  await p.page.keyboard.down('Control')
  for (let i = 0; i < 12; i++) {
    await p.page.mouse.wheel(0, -30)
    await p.wait(0.016)
  }
  await p.page.keyboard.up('Control')
  await p.wait(0.6)
  check('ピンチで寄る', (await p.app((a) => a.camera.distance)) < far * 0.5, await p.app((a) => a.camera.distance))
  await p.picture('19-close')
  await p.key('0')
  await p.wait(1.4)
  const x = await p.app((a) => a.camera.target[0])
  await p.page.mouse.wheel(200, 0)
  await p.wait(0.5)
  check('二本指で横へ動く', Math.abs((await p.app((a) => a.camera.target[0])) - x) > 0.2)
})

scene('土', 'one', async (p, check) => {
  const layers = (w: World): number[] => Array.from({ length: 6 }, (_, l) => w.vessels[0]!.field.slice(l * 131072, (l + 1) * 131072).reduce((a, b) => a + b, 0))
  await p.key('2')
  await p.key('w')
  await p.tap(await p.wall(1, 0.7))
  let seen = await p.world(layers)
  check('一滴、選んだ土で', seen[1]! > 1 && seen[0] === 0, seen)

  await p.key('q')
  await p.key('s')
  await p.down(await p.wall(1, 0.5))
  await p.wait(0.8)
  await p.up()
  seen = await p.world(layers)
  check('櫛で和音', (await p.app((a) => a.hands.uses.chord ?? 0)) === 1 && seen[0]! > 50, seen)

  await p.key('r')
  await p.key('d')
  await p.down(await p.wall(1, 0.12))
  await p.by(120, 0)
  await p.picture('20-rope')
  await p.up()
  seen = await p.world(layers)
  check('環で拍', seen[3]! > 5, seen)

  await p.key('y')
  await p.key('f')
  await p.down(await p.wall(1, 0.85))
  await p.by(170, 0, 0.25)
  await p.picture('21-chatter')
  await p.up()
  seen = await p.world(layers)
  check('刻で連打', seen[5]! > 1, seen)

  await p.key('a')
  await p.key('e')
  await p.down(await p.wall(1, 0.3))
  await p.wait(2.9)
  const ring = await p.app((a) => a.hands.whisper.words)
  await p.up()
  check('一周で輪になる', ring.startsWith('輪になった'), ring)
  await p.wait(0.3)
  await p.picture('22-clays')

  await p.key('q')
  await p.down(await p.wall(1, 0.5))
  await p.slide({ x: 1240, y: 560 }, 0.6)
  await p.wait(0.3)
  await p.picture('23-torn')
  await p.up()
  check('外へ引くとちぎれる', (await p.world((w) => w.vessels.length)) === 2, await p.world((w) => w.vessels.length))
  await p.wait(0.5)
  await p.key('z')
  check('ちぎれも一手で戻る', (await p.world((w) => w.vessels.length)) === 1)
})

scene('水', 'two', async (p, check) => {
  await p.key('3')
  const wet = await p.world((w) => w.vessels[0]!.wet)
  await p.down(await p.wall(1, 0.5))
  for (let i = 0; i < 4; i++) await p.by(i % 2 ? -60 : 60, i % 2 ? 10 : -30, 0.2)
  await p.picture('24-smooth')
  await p.up()
  check('撫でると濡れる', (await p.world((w) => w.vessels[0]!.wet)) > wet + 0.05, await p.world((w) => w.vessels[0]!.wet))
  await p.down(await p.mouth(1))
  await p.slide({ x: 800, y: 260 }, 0.3)
  await p.picture('25-pouring')
  await p.slide(await p.wall(2, 0.6), 0.4)
  await p.wait(0.1)
  await p.up()
  check('器から器へ注ぐ', await p.world((w) => w.links[0]?.kind === 'water' && w.links[0].from === 1 && w.links[0].to === 2), await p.world((w) => w.links))
  const space = await p.world((w) => w.space)
  await p.down({ x: 700, y: 930 })
  await p.by(160, -40)
  await p.up()
  check('床を撫でると世界が響く', (await p.world((w) => w.space)) > space + 0.1)
})

scene('火', 'two', async (p, check) => {
  await p.key('4')
  await p.tap(await p.wall(1, 0.5))
  check('胴に触れても灯る', await p.app((a) => a.frame.runtime.vessels.get(1)!.burning))
  const heat = await p.world((w) => w.vessels[0]!.heat)
  await p.down(await p.wall(1, 0.4))
  await p.by(2, -140)
  await p.picture('26-heat')
  await p.up()
  check('上へ引くと灼ける', (await p.world((w) => w.vessels[0]!.heat)) > heat + 0.3, await p.world((w) => w.vessels[0]!.heat))
  await p.down({ x: 520, y: 930 })
  await p.by(0, -200)
  await p.up()
  const dusk = await p.world((w) => w.dusk)
  check('床を上下に引くと明るさが変わる', dusk !== null && dusk < 0.6, dusk)
  await p.down(await p.wall(1, 0.05))
  await p.slide(await p.see([-0.4, 0, 1.6]), 0.3)
  await p.slide(await p.wall(2, 0.3), 0.4)
  await p.up()
  check('なぞった道が溝になる', await p.world((w) => w.links[0]?.kind === 'fire' && w.links[0].beats >= 3), await p.world((w) => w.links[0]?.beats))
  await p.tap(await p.mouth(1))
  check('口に触れると消える', !(await p.app((a) => a.frame.runtime.vessels.get(1)!.burning)))
})

scene('風', 'two', async (p, check) => {
  await p.key('5')
  await p.down(await p.wall(1, 0.5))
  await p.by(-180, 0, 0.09)
  await p.up()
  check('払うと速く回る', (await p.world((w) => w.vessels[0]!.speed)) >= 2, await p.world((w) => w.vessels[0]!.speed))
  await p.tap(await p.wall(1, 0.5))
  check('触れると止まる', (await p.world((w) => w.vessels[0]!.speed)) === 0)
  await p.down(await p.wall(1, 0.5))
  await p.slide(await p.wall(1, 0.5, 0.2), 0.5)
  await p.slide({ x: 800, y: 480 }, 0.5)
  await p.slide(await p.wall(2, 0.99), 0.6)
  await p.wait(0.1)
  await p.picture('27-blow')
  await p.up()
  check('器から器へ動きを送る', await p.world((w) => w.links[0]?.kind === 'wind'), await p.world((w) => w.links))
  const bpm = await p.world((w) => w.bpm)
  await p.down({ x: 700, y: 930 })
  await p.by(100, 0)
  await p.picture('28-tempo')
  await p.up()
  check('床を横へ払うと世界が速くなる', (await p.world((w) => w.bpm)) === bpm + 20, await p.world((w) => w.bpm))
})

scene('空', 'two', async (p, check) => {
  await p.app((a) => {
    const { workshop: w } = a
    for (let v = 0.1; v < 0.95; v += 0.05) for (let i = 0; i < 5; i++) w.lay(1, 1, { u: i / 5, v }, { u: (i + 1) / 5, v }, { amount: 0.8, tail: 0 })
    w.trail(1, 2)
    w.pour(2, 1)
  })
  await p.key('6')
  const before = await p.world(clay)
  await p.down(await p.wall(1, 0.5))
  await p.wait(0.8)
  await p.picture('29-scrape')
  await p.up()
  check('撫でた所が削れる', (await p.world(clay)) < before * 0.985, (await p.world(clay)) / before)
  await p.down({ x: 760, y: 900 })
  await p.slide({ x: 815, y: 60 }, 0.7)
  await p.up()
  check('横切った縁が切れる', (await p.world((w) => w.links.length)) === 0, await p.world((w) => w.links.length))
  await p.down(await p.wall(2, 0.03))
  await p.wait(0.6)
  await p.picture('30-sinking')
  await p.wait(0.7)
  await p.up()
  check('足を押し続けると床に還る', (await p.world((w) => w.vessels.length)) === 1)
  await p.key('z')
  check('還した器も戻る', (await p.world((w) => w.vessels.length)) === 2)
})

scene('縁の太さ', 'two', async (p, check) => {
  await p.app((a) => void a.workshop.pour(1, 2, 0.5))
  await p.key('1')
  await p.wait(0.1)
  const top = await p.app((a) => {
    for (let y = 80; y < 500; y += 4) if (a.hands.at(800, y).kind === 'link') return y + 4
    return 0
  })
  check('弧に触れられる', top > 0)
  await p.down({ x: 800, y: top })
  await p.by(0, -80)
  await p.up()
  check('上へ引くと太くなる', (await p.world((w) => w.links[0]!.amount)) > 0.75, await p.world((w) => w.links[0]!.amount))
})

scene('走査', 'two', async (p, check) => {
  await p.key('6')
  await p.down({ x: 800, y: 800 })
  await p.wait(0.9)
  await p.up()
  await p.wait(0.3)
  check('長押しで波が広がる', await p.app((a) => a.frame.scans.length === 1 && a.frame.scans[0]!.radius > 0.8), await p.app((a) => a.frame.scans))
  await p.wait(0.6)
  await p.picture('31-scan')
  await p.page.keyboard.down('p')
  await p.wait(0.6)
  await p.page.keyboard.up('p')
  check('P でも放てる', (await p.app((a) => a.hands.uses.scan ?? 0)) === 2)
  await p.app((a) => {
    for (let i = 0; i < 12; i++) a.workshop.lay(1, i % 3 ? 5 : 3, { u: i / 12, v: 0.25 + (i % 5) * 0.1 }, { u: i / 12 + 0.03, v: 0.25 + (i % 5) * 0.1 }, { amount: 0.9 })
  })
  await p.wait(3)
  await p.go(await p.wall(1, 0.6))
  await p.wait(0.2)
  await p.key('p')
  await p.wait(0.5)
  await p.picture('31a-peeling')
  await p.wait(1)
  await p.picture('31b-rolled-out')
  check('器の上で P を叩くと、波はその器の足元から出る', await p.app((a) => {
    const v = a.workshop.vessel(1)!
    return a.frame.scans.some((s) => Math.hypot(s.x - v.x, s.z - v.z) < 1e-6)
  }))
})

scene('鍵盤', 'two', async (p, check) => {
  await p.key('Space')
  await p.wait(0.2)
  check('Space で火が入る', await p.app((a) => a.frame.runtime.playing))
  await p.key('Space')
  await p.wait(0.2)
  check('もう一度で消える', !(await p.app((a) => a.frame.runtime.playing)))
  await p.key('i')
  check('I で数字の濃さが替わる', (await p.app((a) => a.trace.density)) === 2)
  await p.key('v')
  await p.wait(1.6)
  await p.picture('32-watching')
  check('V で道具が消える', await p.app((a) => a.hands.watching && a.frame.tiles.every((t) => t.alpha < 0.05)))
  await p.key('v')
  await p.wait(0.6)
  check('もう一度で戻る', await p.app((a) => a.frame.tiles.some((t) => t.alpha > 0.5)))
})

scene('目次と保存', 'first', async (p, check) => {
  const title = p.page.getByRole('button', { name: 'GuRaph', exact: true })
  await title.click()
  await p.wait(0.8)
  await p.picture('33-contents')
  await p.page.getByRole('button', { name: '白紙' }).click()
  await p.wait(0.5)
  check('白紙になる', (await p.world((w) => w.vessels.length)) === 0)
  check('選ぶと目次は閉じる', (await title.getAttribute('aria-expanded')) === 'false')
  await title.click()
  await p.wait(0.5)
  const kept = p.page.locator('.menu section', { has: p.page.getByRole('heading', { name: '棚' }) }).getByRole('button')
  check('前の作品が棚に残る', (await kept.count()) === 1)
  await kept.first().click()
  await p.wait(0.6)
  check('前の作品に戻れる', (await p.world((w) => w.vessels[0]?.name)) === 'VEGA')
  await p.page.keyboard.press('Escape')
  await p.app((a) => a.workshop.rename(1, '試し'))
  await p.wait(2.2)
  await p.page.reload({ waitUntil: 'load' })
  await p.page.waitForFunction('window.guraph')
  check('開き直すと続きから', (await p.world((w) => w.vessels[0]?.name)) === '試し', await p.world((w) => w.vessels.map((v) => v.name)))
})

scene('ファイル', 'two', async (p, check) => {
  const { page } = p
  const title = page.getByRole('button', { name: 'GuRaph', exact: true })
  const names = (): Promise<string[]> => p.world((w) => w.vessels.map((v) => v.name))
  const drop = (name: string, text: string): Promise<void> =>
    page.evaluate(([n, t]) => {
      const carried = new DataTransfer()
      carried.items.add(new File([t!], n!))
      document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: 700, clientY: 500, dataTransfer: carried }))
    }, [name, text])

  await title.click()
  await p.wait(0.5)
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '作品のファイル' }).click()])
  const path = `${out}/${saved.suggestedFilename()}`
  await saved.saveAs(path)
  const text = readFileSync(path, 'utf8')
  check('作品をファイルにできる', path.endsWith('.guraph') && text.length > 100, path)
  await page.keyboard.press('Escape')

  await p.app((a) => a.open({ ...a.workshop.world, vessels: [], links: [] }))
  await title.click()
  await p.wait(0.5)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '読み込む' }).click()])
  await chooser.setFiles(path)
  await p.wait(1)
  check('選んで読み込める', (await names()).join() === '一,二', await names())

  await p.app((a) => a.open({ ...a.workshop.world, vessels: [], links: [] }))
  await drop('作品.guraph', text)
  await p.wait(1)
  check('落としても読み込める', (await names()).join() === '一,二', await names())

  await drop('壊れた.guraph', '{"format":"guraph"')
  await p.wait(0.4)
  const remark = await page.evaluate(() => document.body.innerText)
  check('壊れたファイルでは、いまの作品が残る', (await names()).join() === '一,二', await names())
  check('壊れていることを言葉で伝える', /ファイル|読み|作品では/.test(remark), remark.slice(-120))
  complaints.splice(0, complaints.length, ...complaints.filter((c) => !c.startsWith('ファイル: ')))
})

scene('音なし', 'first', async (p, check) => {
  const loudest = (): Promise<number> =>
    p.app(async (a) => {
      const node = a.sound.output!
      const ear = node.context.createAnalyser()
      node.connect(ear)
      let top = 0
      const heard = new Float32Array(ear.fftSize)
      for (let i = 0; i < 40; i++) {
        await new Promise((next) => setTimeout(next, 25))
        ear.getFloatTimeDomainData(heard)
        for (const x of heard) top = Math.max(top, Math.abs(x))
      }
      return top
    })
  await p.wait(1)
  await p.tap(await p.mouth(1))
  await p.wait(1)
  const loud = await loudest()
  check('ふだんは口に触れると鳴る', loud > 0.01, loud)
  await p.page.goto(`${url}?mute`, { waitUntil: 'load' })
  await p.page.waitForFunction('window.guraph')
  await p.wait(1)
  await p.tap(await p.mouth(1))
  await p.wait(1)
  check('?mute を付けると、触れても何も鳴らない', (await loudest()) === 0, await loudest())
  check('それでもろくろは回る', (await p.app((a) => a.frame.runtime.beat)) > 0)
})

const only = args.filter((a) => !a.startsWith('--'))
let failed = 0
for (const s of scenes) {
  if (only.length && !only.some((n) => s.name.includes(n))) continue
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.on('pageerror', (e) => complaints.push(`${s.name}: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') complaints.push(`${s.name}: ${m.text()}`)
  })
  await page.goto(s.start === 'first' ? url : `${url}?fresh`, { waitUntil: 'load' })
  await page.waitForFunction('window.guraph')
  if (s.start !== 'first')
    await page.evaluate(async (two) => {
      const path = '/src/core/fixture.ts'
      const { bareVessel } = (await import(/* @vite-ignore */ path)) as typeof import('../../src/core/fixture.ts')
      const { workshop } = window.guraph
      const vessels = [bareVessel(1, '一', two ? -1.5 : 0, 0, 0), ...(two ? [bareVessel(2, '二', 1.5, 0, 2)] : [])]
      for (const v of vessels) v.kindled = false
      workshop.load({ ...workshop.world, vessels, links: [], bpm: 96 })
    }, s.start === 'two')
  const player = new Player(page)
  await player.wait(0.4)
  console.log(s.name)
  await s.play(player, (what, ok, seen) => {
    if (!ok) failed++
    console.log(`  ${ok ? 'ok' : 'NG'}  ${what}${ok || seen === undefined ? '' : `  ${JSON.stringify(seen)}`}`)
  })
  await page.close()
}
await browser.close()
if (complaints.length) console.error(complaints.join('\n'))
process.exit(failed || complaints.length ? 1 : 0)
