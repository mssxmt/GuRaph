import type { Camera, Contact, Engraving, FrameState, SoundHost, View, Workshop, World } from '../core/contract.ts'
import { letterScale } from '../core/glass.ts'
import { clamp } from '../core/math.ts'
import { Packed, packWorld, unpackWorld } from '../core/pack.ts'
import { createWorkshop, emptyWorld } from '../core/workshop.ts'
import { type Hands, type Uses, createHands } from '../hands/hands.ts'
import type { Deed } from '../hands/hints.ts'
import type { Hit } from '../hands/pick.ts'
import { wallOf } from '../hands/stance.ts'
import { inkOver } from '../trace/quill.ts'
import type { Trace } from '../trace/trace.ts'
import { cursorFor } from './cursor.ts'
import { AT_REST, createDusk, duskWanted } from './dusk.ts'
import { chooseFile, saveFile } from './files.ts'
import { createGauge } from './gauge.ts'
import { createGovernor } from './governor.ts'
import { beckon, createGuide } from './guide.ts'
import { listen } from './input.ts'
import { type Menu, createMenu } from './menu.ts'
import { openNotes } from './notes.ts'
import { openingWorld } from './opening.ts'
import { type Attic, PIECE, type Shelf, createKeeper, openAttic, openHome, openShelf } from './shelf.ts'
import { createWhisper } from './whisper.ts'

/** What the app is put together from. */
export interface Parts {
  stage: HTMLCanvasElement
  trace: HTMLCanvasElement
  /** Holds the few words on the screen. */
  words: HTMLElement
  createSoundHost(): SoundHost
  createView(canvas: HTMLCanvasElement, workshop: Workshop): View
  createTrace(canvas: HTMLCanvasElement, workshop: Workshop): Trace
}

/** Takes a file that was dropped into the room, or resolves to false to leave it to the next one. */
export type Receiver = (file: File, at: Hit) => Promise<boolean>

/** Everything the other pairs of hands, the kiln and the tests get to hold. */
export interface App {
  readonly workshop: Workshop
  readonly sound: SoundHost
  readonly view: View
  readonly trace: Trace
  readonly hands: Hands
  readonly camera: Camera
  readonly menu: Menu
  readonly canvas: HTMLCanvasElement
  /** The frame on the screen. */
  readonly frame: Readonly<FrameState>
  /** Fingers of others. Put one in to show it, change it while it moves, take it out when it leaves. */
  readonly contacts: Contact[]
  /** Words of others on the floor. */
  readonly engravings: Engraving[]
  readonly receivers: Receiver[]
  /** What a key does that the hands have no use for, by its code. */
  readonly keys: Map<string, () => void>
  /** The vessel in the player's hand; others leave it alone until it is let go. */
  readonly touching: number | null
  /** Runs before every frame, and a few times a second while the page is hidden. Returns how to stop it. */
  onFrame(work: (dt: number, frame: FrameState) => void): () => void
  /** Runs when everything is on the screen, to draw something more over it. Returns how to stop it. */
  onPaint(work: () => void): () => void
  /** Runs when another piece is about to take the place of this one, before this one is set aside: the last moment to put away what is not part of it. Returns how to stop it. */
  onLeave(work: () => void): () => void
  /** Leaves most of the graphics card to a film that is being made: nobody waits for this room, but somebody waits for that. Returns how to have it back. */
  makeWay(): () => void
  /** Puts another piece on the floor. The one that was there is kept, and the menu can bring it back; if it cannot be kept, nothing happens. */
  open(world: World): Promise<void>
  /** Whether anybody has changed the piece since it was opened. Only such a piece is set aside for the next one. */
  worked: boolean
  /** Sets the piece aside as it is now, for the menu to bring back. */
  keep(): Promise<void>
}

const UNREAD = 'unread'
const FILE = '.guraph'
/** Shows that something has been put on the wall, whichever way. */
const LAYING: readonly Deed[] = ['lay', 'chord', 'rope', 'chatter']
/** Nothing is drawn while the page is hidden, but the AI may still be working and has to be heard. */
const HIDDEN_MS = 100
/** Sharpness of the room while a film is being made. */
const ASIDE = 0.5

interface Opening {
  world: World
  /** What the player has to know about the piece that should have been there. */
  trouble?: string
  /** The last piece may still lie where this visit would save, so it must not save there. */
  occupied?: boolean
  /** What lay where the visit begins. */
  seen?: string | null
}

async function firstWorld(shelf: Shelf, attic: Attic, blank: boolean, worked: boolean): Promise<Opening> {
  let kept: string | null
  try {
    kept = await shelf.read(PIECE).catch(() => shelf.read(PIECE))
  } catch (error) {
    // Not the same as nothing being there. Taken for that, the next save would bury the piece.
    console.warn('保存場所を読めませんでした', error)
    return {
      world: blank ? emptyWorld() : openingWorld(), occupied: true,
      trouble: 'ブラウザの保存場所を読めません。前の作品には触れていないので、読み込み直すと開けることがあります',
    }
  }
  if (blank) {
    const isSafe = !kept || !worked || (await attic.put(kept).then(() => true, () => false))
    return { world: emptyWorld(), occupied: !isSafe, seen: kept }
  }
  if (!kept) return { world: openingWorld() }
  try {
    return { world: await unpackWorld(kept), seen: kept }
  } catch (error) {
    console.warn('前の作品を開けませんでした', error)
    const isSafe = await shelf.write(`${UNREAD}.${Date.now()}`, kept).then(() => true, () => false)
    return { world: openingWorld(), occupied: !isSafe, seen: kept, trouble: '前の作品を開けませんでした。中身は目次の「棚」から書き出せます' }
  }
}

const WHEN = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

const DENSITIES = ['触れた所だけ', '鳴っているもの', 'すべて'] as const

export async function createApp(parts: Parts): Promise<App> {
  const { stage, words } = parts
  const wishes = new URLSearchParams(location.search)
  const shelf = openShelf()
  const attic = openAttic(shelf)
  const notes = openNotes()

  let worked = notes.read('worked', true)
  const { world: first, trouble, occupied = false, seen = null } = await firstWorld(shelf, attic, wishes.has('fresh'), worked)
  const workshop = createWorkshop(first)
  const sound = parts.createSoundHost()
  sound.attach(workshop)
  if (wishes.has('mute')) sound.setVolume(0)
  let view = parts.createView(stage, workshop)
  const trace = parts.createTrace(parts.trace, workshop)
  trace.density = notes.read('density', 1)

  let width = innerWidth
  let height = innerHeight
  let dpr = devicePixelRatio
  const stillness = matchMedia('(prefers-reduced-motion: reduce)')
  const hands = createHands({
    workshop, sound, width, height, uses: notes.read<Uses>('uses', {}), remember: (uses) => notes.write('uses', uses), still: () => stillness.matches,
  })
  const menu = createMenu(words)
  const whisper = createWhisper(words)
  const guide = createGuide(notes.read('guided', false))
  const dusk = createDusk(workshop.world.dusk ?? AT_REST)
  const governor = createGovernor()
  let gauge = createGauge(stage, 1 - dusk.value)

  const packed = new Packed()
  workshop.subscribe((change) => {
    const wall = change.kind === 'field' && workshop.vessel(change.id)?.field
    if (wall) packed.forget(wall, change.dirty.layers)
  })
  const pack = (): Promise<string> => packWorld(workshop.world, packed)
  let homeless = false
  const home = openHome({
    shelf, attic, notes, seen, occupied,
    tell(what) {
      if (what === 'second') menu.remark('別の窓でも開いています。こちらで作るものは、目次の「棚」に残していきます')
      if (what === 'heir') menu.remark('もう一つの窓が閉じたので、次に開いたときはこの作品から始まります')
      if (what !== 'moved') return
      menu.remark('もう一つの窓で作ったものは「棚」に移しました。次に開いたときは、この作品から始まります')
      void showAttic().catch(() => {})
    },
    wake: () => keeper.distrust(),
  })
  const keeper = createKeeper(workshop, async () => {
    await home.save(await pack(), worked)
    homeless = false
  }, (error) => {
    console.warn('自動保存できませんでした', error)
    if (!homeless) menu.remark('自動で保存できません。目次の「作品のファイル」で書き出してください')
    homeless = true
  })
  if (trouble) menu.remark(trouble)

  const contacts: Contact[] = []
  const engravings: Engraving[] = []
  const receivers: Receiver[] = []
  const keys = new Map<string, () => void>()
  const work = new Set<(dt: number, frame: FrameState) => void>()
  const varnish = new Set<() => void>()
  const leaving = new Set<() => void>()
  const frame: FrameState = {
    time: 0, dt: 0, camera: hands.rig.camera, dusk: dusk.value, runtime: sound.runtime(), contacts, hover: null, draft: null, mound: null,
    poses: hands.bodies.poses, scans: hands.scans.waves, tiles: [], engravings,
  }

  const laidSoFar = (): number => LAYING.reduce((sum, deed) => sum + (hands.uses[deed] ?? 0), 0)
  const laidBefore = laidSoFar()
  let lit = false
  let guided = guide.finished
  let guiding = false
  // The first thing to be seen is a vessel, not a set of tools.
  if (!guided) hands.tray.rest()

  function instruct(dt: number): void {
    if (hands.guiding !== guiding) {
      guiding = hands.guiding
      if (guiding) guide.restart()
      else guide.dismiss()
    }
    if (!lit && [...frame.runtime.vessels.values()].some((v) => v.burning)) {
      lit = true
      hands.tray.wake()
    }
    const { world } = workshop
    const progress = { lit, laid: laidSoFar() > laidBefore, vessels: world.vessels.length, tied: world.links.some((l) => l.kind === 'fire') }
    guide.step(dt, world, progress, hands.held.element, hands.rig.camera.yaw)
    if (guide.finished !== guided) notes.write('guided', (guided = guide.finished))
    if (guide.beckons) hands.tray.wake()
  }

  let wasWithin = false
  let last = performance.now() / 1000
  /** One step of everything except the picture. Returns the seconds that have really passed. */
  function advance(): number {
    const now = performance.now() / 1000
    const passed = now - last
    last = now
    const dt = clamp(passed, 0, 0.1)
    const runtime = sound.runtime()
    hands.step(dt, now, runtime, dusk.value)
    const dimming = hands.working && hands.held.element === 'fire' && hands.touching === null
    dusk.step(dt, duskWanted(workshop.world, runtime, hands.watching), dimming)
    Object.assign(frame, { time: now, dt, dusk: dusk.value, runtime, hover: hands.hover, draft: hands.draft, mound: hands.mound })
    instruct(dt)
    frame.tiles = hands.tray.tiles
    if (guide.beckons) beckon(frame.tiles, guide.beckons, now)
    frame.contacts = hands.contact ? [hands.contact, ...contacts] : contacts
    // Whoever only watches is not told what to do.
    frame.engravings = guide.engravings.length && !hands.watching ? [...guide.engravings, ...engravings] : engravings
    for (const w of work) w(dt, frame)
    keeper.step(dt, hands.working)
    const isWithin = hands.within !== null
    if (isWithin && !wasWithin) menu.remark('器の中です。N か、引き続けると外に出ます')
    wasWithin = isWithin
    return passed
  }

  let films = 0
  let cursor = ''
  let night = ''
  let title = ''
  function paint(passed: number): void {
    if (devicePixelRatio !== dpr) fit()
    // How slow it is beside a film says nothing about this machine. The governor would believe it for minutes.
    const quality = films > 0 ? ASIDE : governor.step(passed)
    if (view.quality !== quality) view.quality = quality
    view.render(frame)
    gauge.read(frame.dt, width, height)
    trace.draw(frame, width, height, dpr, gauge.at)
    for (const coat of varnish) coat()
    const { size } = trace
    const nightAt = (x: number, y: number): number => inkOver(gauge.at(x * size, y * size))
    const { x, y } = hands.whisper
    whisper.draw({ ...hands.whisper, x: x / size, y: y / size }, width / size, height / size, { figures: trace.density > 0, ring: ringOf(hands.contact) / size, nightAt })

    const wanted = hands.watching ? 'none' : hands.tray.over ? 'pointer' : cursorFor(hands.held, hands.working)
    if (wanted !== cursor) stage.style.cursor = cursor = wanted
    // Grey on grey cannot be read: the words change over quickly while the room passes through dusk.
    const ink = nightAt(70, 60).toFixed(2)
    if (ink !== night) words.style.setProperty('--night', (night = ink))
    words.classList.toggle('watching', hands.watching)
    if (workshop.world.title !== title) {
      title = workshop.world.title
      document.title = title ? `${title} — GuRaph` : 'GuRaph'
    }
  }
  function ringOf(contact: Contact | null): number {
    const stance = contact && hands.stance(contact.vessel)
    if (!stance) return 0
    const { depth } = hands.lens.spot(wallOf(stance, contact.angle, contact.v))
    return Math.max(7, contact.radius * hands.lens.scale(Math.max(0.05, depth)))
  }

  function fit(): void {
    width = innerWidth
    height = innerHeight
    dpr = devicePixelRatio
    trace.size = letterScale(width, height)
    words.style.setProperty('--size', trace.size.toFixed(4))
    view.resize(width, height, dpr)
    governor.moved()
    hands.resize(width, height)
  }
  addEventListener('resize', fit)
  fit()

  // A driver that restarts or a machine that wakes up can take everything on the graphics card away. The browser gives
  // it back only to a page that says here that it will draw again, and gives it back empty.
  stage.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    view.dispose()
    menu.remark('描画が途切れました。戻らなければ、ページを読み込み直してください')
  })
  stage.addEventListener('webglcontextrestored', () => {
    view = parts.createView(stage, workshop)
    gauge = createGauge(stage, gauge.at(width / 2, height / 2))
    fit()
    menu.remark('描画が戻りました')
  })

  /** One after the other: first those that already sound, then those the fire has yet to reach. */
  const arrive = ({ vessels }: World): void =>
    [...vessels].sort((a, b) => Number(b.kindled) - Number(a.kindled)).forEach((v, i) => hands.bodies.arrive(v.id, 4 * 1.55 ** i))
  /** A file of the piece as it stands has been handed to the browser. Nobody says whether it arrived. */
  let exported = false
  workshop.subscribe(({ kind }) => {
    exported = false
    if (kind !== 'reset') worked = true
  })

  const app: App = {
    workshop, sound, trace, hands, camera: hands.rig.camera, menu, canvas: stage, frame, contacts, engravings, receivers, keys,
    get view() {
      return view
    },
    get touching() {
      return hands.touching
    },
    get worked() {
      return worked
    },
    set worked(now) {
      worked = now
    },
    async keep() {
      try {
        await home.leave(await pack())
      } catch (error) {
        console.warn(error)
        if (exported) return
        throw new Error('いまの作品を棚に残せないので、やめました。目次の「作品のファイル」で書き出すと、先へ進めます')
      }
      await showAttic().catch(() => {})
    },
    onFrame(each) {
      work.add(each)
      return () => void work.delete(each)
    },
    makeWay() {
      films++
      let isOver = false
      return () => {
        if (!isOver) films--
        isOver = true
      }
    },
    onPaint(coat) {
      varnish.add(coat)
      return () => void varnish.delete(coat)
    },
    onLeave(last) {
      leaving.add(last)
      return () => void leaving.delete(last)
    },
    open: (world) => replace(world, false),
  }

  /** `own` is somebody's work, wherever it comes from: a stray key may not replace it, and only what is safe makes room. */
  async function replace(world: World, own: boolean): Promise<void> {
    for (const last of [...leaving]) last()
    // Leafing through pieces nobody has touched must not push somebody's own work off the shelf.
    if (worked && workshop.world.vessels.length > 0) await app.keep()
    hands.lose()
    worked = own
    workshop.load(world)
    if (!stillness.matches) arrive(workshop.world)
    hands.beholdAll()
  }

  const openFile = async (file: File): Promise<void> => replace(await unpackWorld(await file.text()), true)

  const shown: (() => void)[] = []
  async function showAttic(): Promise<void> {
    const pieces = await attic.list()
    for (const take of shown.splice(0)) take()
    for (const kept of pieces)
      shown.push(menu.add('shelf', {
        label: kept.title || '無題',
        note: `器 ${kept.vessels} · ${WHEN.format(kept.at)}`,
        async run() {
          const piece = await attic.get(kept)
          if (!piece) throw new Error('この作品は、もう棚にありません')
          await replace(await unpackWorld(piece), true)
        },
      }))
    for (const name of await shelf.names(`${UNREAD}.`))
      shown.push(menu.add('shelf', {
        label: '開けなかった作品',
        note: `${WHEN.format(Number(name.split('.')[1]))} · 書き出す`,
        async run() {
          saveFile(`${name}${FILE}`, new Blob([(await shelf.read(name)) ?? ''], { type: 'application/json' }))
        },
      }))
  }
  // Another window may have left something there in the meantime.
  addEventListener('focus', () => void showAttic().catch(() => {}))

  menu.add('open', { label: '白紙', run: () => app.open(emptyWorld()) })
  menu.add('open', {
    label: '読み込む',
    note: FILE,
    async run() {
      const file = await chooseFile(FILE)
      if (file) await openFile(file)
    },
  })
  menu.add('bake', {
    label: '作品のファイル',
    note: FILE,
    async run() {
      saveFile(`${workshop.world.title || 'guraph'}${FILE}`, new Blob([await pack()], { type: 'application/json' }))
      exported = true
    },
  })
  void showAttic().catch(() => {})
  receivers.push(async (file) => {
    if (!file.name.endsWith(FILE)) return false
    await openFile(file)
    return true
  })

  addEventListener('dragover', (event) => event.preventDefault())
  addEventListener('drop', async (event) => {
    event.preventDefault()
    const file = event.dataTransfer?.files[0]
    if (!file) return
    const at = hands.at(event.clientX, event.clientY)
    try {
      for (const receive of receivers) if (await receive(file, at)) return
      menu.remark('このファイルはまだ器にできません')
    } catch (error) {
      console.warn(error)
      menu.remark(error instanceof Error ? error.message : '読み込めませんでした')
    }
  })

  keys.set('KeyI', () => {
    trace.density = (trace.density + 1) % 3
    notes.write('density', trace.density)
  })
  listen(stage, hands, (code) => {
    const work = keys.get(code)
    work?.()
    return work !== undefined
  })

  const press = (code: string): void => {
    const stroke = { code, repeat: false, shift: false, command: false }
    if (!hands.key({ ...stroke, down: true })) keys.get(code)?.()
    hands.key({ ...stroke, down: false })
  }
  menu.add('keys', { label: '火を入れる・消す', note: 'Space', run: () => press('Space') })
  menu.add('keys', { label: '戻す', note: 'Z', stays: true, run: () => press('KeyZ') })
  menu.add('keys', { label: '走査する', note: 'P', run: () => press('KeyP') })
  menu.add('keys', { label: '計測の濃さ', note: () => `I  ${DENSITIES[trace.density]}`, stays: true, run: () => press('KeyI') })
  menu.add('keys', { label: '手元の一言', note: () => `H  ${hands.guiding ? '出したまま' : '慣れるまで'}`, stays: true, run: () => press('KeyH') })
  menu.add('keys', { label: '全体を見渡す', note: '0', run: () => press('Digit0') })
  menu.add('keys', { label: '器の中に入る', note: () => (hands.within === null ? 'N' : 'N  もう一度で出る'), run: () => press('KeyN') })
  menu.add('keys', { label: '観る', note: 'V', run: () => press('KeyV') })

  let unseen = 0
  document.addEventListener('visibilitychange', () => {
    clearInterval(unseen)
    if (!document.hidden) return
    unseen = window.setInterval(advance, HIDDEN_MS)
    void keeper.flush()
  })
  addEventListener('pagehide', () => void keeper.flush())

  if (workshop.world.vessels.length > 1) hands.beholdAll()
  let isOdd = false
  let owed = 0
  const loop = (): void => {
    requestAnimationFrame(loop)
    const passed = advance()
    owed += frame.dt
    isOdd = !isOdd
    if (films > 0 && isOdd && !hands.working) return
    // The picture has to catch up on the time of those that were left out.
    frame.dt = Math.min(0.1, owed)
    owed = 0
    paint(passed)
  }
  requestAnimationFrame(loop)
  return app
}
