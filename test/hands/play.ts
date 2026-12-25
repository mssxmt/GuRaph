/**
 * Plays the app the way a person would: a muted headless Chrome, a real mouse, and a look at the world afterwards.
 *
 *   PORT=4650 npx vite &
 *   node test/hands/play.ts [name …] [--url http://127.0.0.1:4650/] [--out out/hands]
 *
 * Without names everything is played. Exits 1 when something did not do what it should, or the page complained.
 */
import { mkdirSync } from 'node:fs'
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
  app = <T>(look: (app: App) => T): Promise<T> => this.page.evaluate(`(${look.toString()})(window.guraph)`) as Promise<T>
  see = (p: Vec3): Promise<Point> => this.page.evaluate((q) => window.guraph.hands.lens.spot(q), p)
  wall = (id: number, v: number, aside = 0): Promise<Point> =>
    this.page.evaluate(([i, h, dx]) => {
      const { lens, stance } = window.guraph.hands
      const s = stance(i!)!
      const facing = Math.atan2(lens.eye[0] - s.x, lens.eye[2] - s.z) + dx! * 6.2832
      const r = s.vessel.profile[Math.round(h! * 63)]! * s.swell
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
      return [v.x - Math.max(girth + 0.2, 0.62 + 0.2 * Math.sqrt(v.beats) + 0.06), v.z] as const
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
  await p.picture('01-white-room')
  await p.go(await p.mouth(1))
  await p.wait(0.6)
  await p.picture('02-over-the-mouth')
  await p.tap(await p.mouth(1))
  await p.wait(3.4)
  check('口に触れると火が入る', await p.app((a) => a.frame.runtime.vessels.get(1)!.burning))
  check('部屋が暗くなる', (await p.app((a) => a.frame.dusk)) > 0.75, await p.app((a) => a.frame.dusk))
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
