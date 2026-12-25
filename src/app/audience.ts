import type { FrameState, View, Workshop } from '../core/contract.ts'
import { letterScale } from '../core/glass.ts'
import { clamp } from '../core/math.ts'
import { type Director, createDirector } from '../hands/director.ts'
import type { Trace } from '../trace/trace.ts'
import type { App } from './app.ts'
import { createDusk, duskWanted } from './dusk.ts'
import { createGauge } from './gauge.ts'
import { createGovernor } from './governor.ts'

interface Means {
  createView(canvas: HTMLCanvasElement, workshop: Workshop): View
  createTrace(canvas: HTMLCanvasElement, workshop: Workshop): Trace
}

/** Seconds for which the new window says how it fills the screen. */
const HINT = 8

/** A window with nothing in it but the pictures, for a projector or a second screen, while somebody plays in this one. */
export function plugAudience(app: App, means: Means): void {
  let seat: Window | null = null
  const toggle = (): string | void => {
    if (seat) return void seat.close()
    const opened = open('', 'guraph-audience', 'popup,width=1280,height=720')
    if (!opened) return '窓を開けませんでした。ブラウザがポップアップを止めていないか確かめてください'
    seat = opened
    try {
      show(app, means, opened, () => (seat = null))
    } catch (error) {
      opened.close()
      seat = null
      throw error
    }
    return '観客の窓を開きました。カメラは、いま触っている器へ寄ります'
  }
  app.menu.add('bake', { label: 'もう一つの窓に映す', note: () => (seat ? 'もう一度で閉じる' : 'M  観客に見せる'), run: toggle })
  app.keys.set('KeyM', () => {
    const text = toggle()
    if (text) app.menu.remark(text)
  })
  addEventListener('pagehide', () => seat?.close())
}

/**
 * It belongs to this page and reads the same world and the same sound. Sending a description of both to a page of its
 * own was the alternative: more to keep in step, and always a little late.
 */
function show(app: App, { createView, createTrace }: Means, seat: Window, left: () => void): void {
  const { workshop, sound } = app
  const { document: page } = seat
  page.title = 'GuRaph — 観客の窓'
  Object.assign(page.body.style, { margin: '0', background: '#000', overflow: 'hidden', cursor: 'none' })
  const [stage, layer] = [page.createElement('canvas'), page.createElement('canvas')]
  for (const canvas of [stage, layer]) Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%' })
  const hint = page.createElement('p')
  hint.textContent = 'ダブルクリックで全画面'
  Object.assign(hint.style, {
    position: 'fixed', inset: 'auto 0 28px', margin: '0', textAlign: 'center', color: 'rgb(214 230 255 / .8)', transition: 'opacity 1s',
    font: '400 13px "Hiragino Sans", "Yu Gothic", "Noto Sans JP", sans-serif', letterSpacing: '.08em', pointerEvents: 'none',
  })
  page.body.replaceChildren(stage, layer, hint)

  let view = createView(stage, workshop)
  const trace = createTrace(layer, workshop)
  const dusk = createDusk(app.frame.dusk)
  let gauge = createGauge(stage, 1 - dusk.value)
  const governor = createGovernor()
  const frame: FrameState = { ...app.frame, camera: structuredClone(app.camera), hover: null, tiles: [], engravings: [] }

  let [width, height, dpr] = [1, 1, 1]
  const fit = (): void => {
    ;[width, height, dpr] = [Math.max(1, seat.innerWidth), Math.max(1, seat.innerHeight), seat.devicePixelRatio]
    trace.size = letterScale(width, height)
    view.resize(width, height, dpr)
    governor.moved()
  }
  fit()
  const direct = (): Director => createDirector({
    world: workshop.world, aspect: () => width / height, start: structuredClone(frame.camera),
    touched: () => app.touching ?? app.contacts.find((c) => workshop.vessel(c.vessel))?.vessel ?? null,
  })
  let director = direct()
  const unsubscribe = workshop.subscribe(({ kind }) => {
    if (kind === 'reset') director = direct()
  })

  const since = performance.now() / 1000
  let last = since
  let request = 0
  function draw(): void {
    request = seat.requestAnimationFrame(draw)
    const now = performance.now() / 1000
    const passed = now - last
    last = now
    const dt = clamp(passed, 0, 0.1)
    // Asked for here as well: the player's own window stands still when it is covered, and this one has to go on.
    const runtime = sound.runtime()
    const { contacts, draft, mound } = app.frame
    Object.assign(frame, { time: now, dt, runtime, contacts, draft, mound, camera: director.step(dt, runtime), dusk: dusk.step(dt, duskWanted(workshop.world, runtime, true), false) })
    if (seat.devicePixelRatio !== dpr) fit()
    const quality = governor.step(passed)
    if (view.quality !== quality) view.quality = quality
    view.render(frame)
    gauge.read(dt, width, height)
    trace.density = app.trace.density
    trace.draw(frame, width, height, dpr, gauge.at)
    if (now - since > HINT || page.fullscreenElement) hint.style.opacity = '0'
  }
  request = seat.requestAnimationFrame(draw)

  const fill = (): void => void (page.fullscreenElement ? page.exitFullscreen() : page.documentElement.requestFullscreen()).catch(() => {})
  seat.addEventListener('resize', fit)
  seat.addEventListener('dblclick', fill)
  // Whoever has just moved it to the projector still has the keyboard there.
  const relay = (event: KeyboardEvent): void => {
    // Loaded again it would be an empty window: everything in it has been put there from here.
    const isReload = event.code === 'F5' || (event.code === 'KeyR' && (event.metaKey || event.ctrlKey))
    if (isReload || !dispatchEvent(new KeyboardEvent(event.type, event))) event.preventDefault()
  }
  seat.addEventListener('keydown', relay)
  seat.addEventListener('keyup', relay)
  seat.addEventListener('contextmenu', (event) => event.preventDefault())
  stage.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    view.dispose()
  })
  stage.addEventListener('webglcontextrestored', () => {
    view = createView(stage, workshop)
    gauge = createGauge(stage, 0)
    fit()
  })
  seat.addEventListener('pagehide', () => {
    seat.cancelAnimationFrame(request)
    unsubscribe()
    view.dispose()
    for (const canvas of [stage, layer]) canvas.width = canvas.height = 0
    left()
  })
}
