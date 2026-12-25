import type { App } from '../app/app.ts'
import type { Contact, Engraving } from '../core/contract.ts'
import { wheelRadius } from '../core/geometry.ts'
import { clamp } from '../core/math.ts'
import { createGhost } from './ghost.ts'
import { createTouch } from './touch.ts'

const PATH = '/hands'
const PICTURE_WIDTH = 1280
/** Seconds a sentence stays on the floor. */
const SPOKEN = 16
const [SOONEST, LATEST] = [2_000, 60_000]

type Page = Pick<App, 'open' | 'workshop' | 'sound' | 'hands' | 'contacts' | 'engravings' | 'onFrame' | 'canvas' | 'frame' | 'touching'>

/** Lets an AI reach into the room through the server this page came from. Without one, nothing happens at all. */
export function connectHands(app: Page, overlay: HTMLCanvasElement | null = null): void {
  const ghost = createGhost(app.workshop)
  const spoken: { line: Engraving; age: number }[] = []
  const wanted: ((picture: string | null) => void)[] = []

  const touch = createTouch({
    workshop: app.workshop,
    sound: app.sound,
    glance: (x, z) => app.hands.scans.emit(x, z, 0.4, true),
    async open(world) {
      await app.open(world)
      app.sound.play()
    },
    say(text, x, z) {
      const [px, pz] = quietPlace(app, x, z)
      const line: Engraving = { text, x: px, z: pz, size: 0.16, align: 'center', alpha: 0 }
      app.engravings.push(line)
      spoken.push({ line, age: 0 })
      if (spoken.length > 3) spoken[0]!.age = Math.max(spoken[0]!.age, SPOKEN - 1)
    },
    picture() {
      if (document.hidden) return Promise.resolve(null)
      return new Promise((resolve) => wanted.push(resolve))
    },
  }, ghost)

  let finger: Contact | null = null
  app.onFrame((dt, frame) => {
    ghost.step(dt)
    const next = ghost.contact(frame.runtime)
    if (finger && !next) app.contacts.splice(app.contacts.indexOf(finger), 1)
    else if (next && !finger) app.contacts.push(next)
    else if (next && finger) app.contacts[app.contacts.indexOf(finger)] = next
    finger = next
    if (next) next.by = 'AI'

    for (const s of [...spoken]) {
      s.age += dt
      s.line.alpha = 0.9 * clamp(s.age / 0.8, 0, 1) * clamp((SPOKEN - s.age) / 2, 0, 1)
      if (s.age < SPOKEN) continue
      spoken.splice(spoken.indexOf(s), 1)
      app.engravings.splice(app.engravings.indexOf(s.line), 1)
    }
    // The drawing buffer is gone once the frame has been shown. A callback asked for here runs right after the
    // next frame has been drawn and before that happens.
    if (wanted.length > 0) requestAnimationFrame(() => void photograph(app.canvas, overlay).then((p) => wanted.splice(0).forEach((take) => take(p))))
  })

  // In the capture phase, so that the machine has let go before the player's own hand takes hold.
  const held = new Set<number>()
  addEventListener('pointerdown', (e) => {
    held.add(e.pointerId)
    ghost.yield()
  }, true)
  const release = (e: PointerEvent): void => {
    held.delete(e.pointerId)
    if (held.size === 0) ghost.resume()
  }
  addEventListener('pointerup', release, true)
  addEventListener('pointercancel', release, true)
  addEventListener('keydown', () => {
    ghost.yield()
    if (held.size === 0) ghost.resume()
  }, true)

  let pause = SOONEST
  function dial(): void {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${PATH}`)
    const awake = (): void => {
      if (socket.readyState === WebSocket.OPEN) socket.send('{"awake":true}')
    }
    socket.addEventListener('open', () => (pause = SOONEST))
    socket.addEventListener('message', async ({ data }) => {
      let id: unknown
      try {
        const m = JSON.parse(String(data)) as { id?: unknown; tool?: unknown; args?: unknown }
        id = m.id
        if (typeof id !== 'number' || typeof m.tool !== 'string') return
        const before = app.workshop.world.vessels.length
        const answer = await touch.call(m.tool, m.args)
        // Something new may stand outside the picture. Never turn the room under the player's hand.
        if (app.workshop.world.vessels.length > before && app.touching === null) app.hands.beholdAll()
        socket.send(JSON.stringify({ id, ok: true, answer }))
      } catch (error) {
        if (typeof id === 'number' && socket.readyState === WebSocket.OPEN)
          socket.send(JSON.stringify({ id, ok: false, error: error instanceof Error ? error.message : String(error) }))
      }
    })
    addEventListener('focus', awake)
    socket.addEventListener('close', () => {
      removeEventListener('focus', awake)
      setTimeout(dial, pause)
      pause = Math.min(LATEST, pause * 2)
    })
  }
  // Published on some web site there is nobody to talk to, and every attempt would leave an error in the console.
  if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') dial()
}

/** A place on the floor where no vessel stands and nothing else is written. */
function quietPlace(app: Page, x: number, z: number): [number, number] {
  const { vessels } = app.workshop.world
  const free = (px: number, pz: number): boolean =>
    app.frame.engravings.every((e) => Math.abs(e.x - px) > 2.4 || Math.abs(e.z - pz) > 0.45) &&
    vessels.every((v) => Math.hypot(v.x - px, v.z - pz) > wheelRadius(v.beats) + 0.3)
  const places: [number, number][] = [[x, z], [-x, z], [0, 2.2], [-2.6, 1.6], [2.6, 1.6], [0, 2.9]]
  return places.find(([px, pz]) => free(px, pz)) ?? [0, 3.4]
}

async function photograph(...layers: (HTMLCanvasElement | null)[]): Promise<string | null> {
  const [stage] = layers
  if (!stage || stage.width === 0) return null
  const scale = Math.min(1, PICTURE_WIDTH / stage.width)
  const paper = document.createElement('canvas')
  paper.width = Math.round(stage.width * scale)
  paper.height = Math.round(stage.height * scale)
  const pen = paper.getContext('2d')!
  for (const layer of layers) if (layer?.width) pen.drawImage(layer, 0, 0, paper.width, paper.height)
  return paper.toDataURL('image/jpeg', 0.84).split(',')[1] ?? null
}
