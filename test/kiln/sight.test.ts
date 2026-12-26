import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { COLS, type Vessel, type Workshop, type World } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { CHUNK } from '../../src/kiln/engrave-voice.ts'
import type { Listener } from '../../src/kiln/microphone.ts'
import { openRoom } from './room.ts'
import { AH, RATE, sing } from './sounds.ts'

let camera: { readyState: 'live' | 'ended'; stop(): void }
/** What stands in front of the camera: a bar of light from one side to the other, or nothing at all. */
let bar = false

/** Whoever hears what is sung, and the keyboard. */
let hear: Listener
let keyboard: { state: 'connected'; name: string; onmidimessage: ((event: { data: Uint8Array; timeStamp: number }) => void) | null }

vi.mock('../../src/kiln/microphone.ts', () => ({
  askForMicrophone: async () => ({ getAudioTracks: () => [{ stop: () => {}, addEventListener: () => {} }] }),
  listenTo: async (_stream: unknown, _audio: unknown, _chunk: number, next: Listener) => {
    hear = next
    return () => {}
  },
}))

const pen = { setTransform: () => {}, drawImage: () => {}, getImageData: () => ({ data: null }) }
/** Finds the lines, in a browser, and has a clock of its own. */
class Helper {
  onmessage: ((event: { data: unknown }) => void) | null = null
  postMessage({ kind, order }: { kind: string; order: { seconds: number; picture: { width: number; height: number } } }): void {
    const say = (answer: unknown): void => this.onmessage?.({ data: { answer } })
    if (kind === 'wait') return void setTimeout(say, 1000 * order.seconds, null)
    const { width, height } = order.picture
    const lines = new Float32Array(width * height).fill(1, width * 60, width * 63)
    queueMicrotask(() => say(bar ? { lines, clays: new Int8Array(width * height).fill(2) } : null))
  }
  terminate(): void {}
}
class Page extends EventTarget {
  hidden = false
  createElement = () => ({ play: async () => {}, readyState: 4, videoWidth: 640, videoHeight: 480 })
  hide(): void {
    this.hidden = true
    this.dispatchEvent(new Event('visibilitychange'))
  }
}
let page: Page

beforeEach(() => {
  vi.useFakeTimers({ now: 0, toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  bar = false
  page = new Page()
  const track = { label: 'desk', readyState: 'live' as const, stop: vi.fn(), getSettings: () => ({}), addEventListener: () => {} }
  camera = track
  keyboard = { state: 'connected', name: '鍵盤', onmidimessage: null }
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [track] }) },
    requestMIDIAccess: async () => ({ inputs: new Map([['1', keyboard]]) }),
  })
  vi.stubGlobal('document', page)
  vi.stubGlobal('OffscreenCanvas', class { width = 0; getContext = () => pen })
  vi.stubGlobal('Worker', Helper)
})
afterEach(() => void vi.useRealTimers())

/** A camera has been looking at the floor of an empty room for a second. */
async function scanning() {
  const room = openRoom()
  await room.press('KeyC')
  await room.pass(1)
  expect(room.names()).toEqual(['眼'])
  return { ...room, pot: room.workshop.world.vessels[0]! }
}
function pieceOf(...names: string[]): World {
  const { raise, rename, world } = createWorkshop(emptyWorld(8))
  for (const name of names) rename(raise(0, 0, 0)!.id, name)
  return world
}

const isWritten = (v: Vessel): boolean => v.field.some((x) => x > 0)
/** Seconds in which every wheel here has gone round. */
const TURN = 9

test('a camera that was pulled out while it was getting ready leaves no vessel behind', async () => {
  camera.readyState = 'ended'
  const { names, press, remarks } = openRoom()
  await press('KeyC')
  expect(names()).toEqual([])
  expect(remarks).toEqual(['カメラが外れました'])
})

test('when its vessel cannot be drawn, the camera is let go of, and what is done after that can be taken back one by one', async () => {
  const { workshop, names, press, remarks } = openRoom()
  let fails = true
  workshop.subscribe(({ kind }) => {
    if (kind !== 'vessel-added' || !fails) return
    fails = false
    throw new Error('描けない')
  })
  await press('KeyC')
  expect(remarks).toEqual(['描けない'])
  expect(camera.stop).toHaveBeenCalled()
  const before = names()
  workshop.raise(0, 0, 0)
  workshop.raise(4, 0, 0)
  expect(workshop.undo()).toBe(true)
  expect(names()).toHaveLength(before.length + 1)
})

describe('while a camera writes a wall', () => {
  test('another piece may be opened, and all of it is there, although nothing had been seen yet', async () => {
    const { workshop, names, pass } = await scanning()
    workshop.load(pieceOf('波', '鼓', '底'))
    await pass(1)
    expect(names()).toEqual(['波', '鼓', '底'])
  })

  test('it is over before the piece is set aside for another one, and a wall on which nothing was seen does not go with it', async () => {
    const blind = await scanning()
    blind.leave()
    expect(blind.names()).toEqual([])
    await blind.pass(1)
    expect(blind.names()).toEqual([])

    bar = true
    const { leave, names, pass, pot } = await scanning()
    leave()
    expect(names()).toEqual(['眼'])
    const seen = pot.field.slice()
    await pass(1)
    expect(pot.field).toEqual(seen)
  })

  test('its vessel may be sunk, and what is raised in its place is left alone', async () => {
    bar = true
    const { workshop, names, pass, pot } = await scanning()
    expect(isWritten(pot)).toBe(true)
    workshop.sink(pot.id)
    const next = workshop.raise(0, 0, 0)!
    workshop.rename(next.id, '次')
    expect(next.id).toBe(pot.id)
    await pass(2)
    expect(names()).toEqual(['次'])
    expect(isWritten(next)).toBe(false)
  })

  test('what is sung is still there when its wheel has gone round', async () => {
    const { app, workshop, remarks, pass, press, pot } = await scanning()
    await press('KeyU')
    const song = sing(3, () => 220, () => AH, () => 0.6)
    for (let i = CHUNK; i <= song.length; i += CHUNK) {
      await pass(CHUNK / RATE, CHUNK / RATE)
      hear(song.slice(i - CHUNK, i), app.frame.time, RATE)
    }
    await pass(0.1)
    await press('KeyU')
    expect(remarks.at(-1)).toBe('声を刻みました')
    await pass(TURN)
    await press('KeyC')
    expect(workshop.world.vessels.filter(isWritten)).toHaveLength(1)
    expect(isWritten(pot)).toBe(false)
  })

  test('what is played on keys is still there when its wheel has gone round, even if the hand was on that wall before', async () => {
    const { app, workshop, at, pass, press, choose, pot } = await scanning()
    at.touching = pot.id
    await choose('鍵盤で刻む')
    const say = (...data: number[]): void => keyboard.onmidimessage!({ data: Uint8Array.from(data), timeStamp: app.frame.time * 1000 })
    for (const note of [57, 60, 62]) {
      say(0x90, note, 100)
      await pass(0.4)
      say(0x80, note, 0)
      await pass(0.2)
    }
    await pass(TURN)
    await press('KeyC')
    expect(workshop.world.vessels.filter(isWritten)).toHaveLength(1)
  })

  test('a knob turns the vessel it writes, if that was touched last, and the keys go on where they were', async () => {
    const { app, workshop, at, pass, choose, pot } = await scanning()
    await choose('鍵盤で刻む')
    const say = (...data: number[]): void => keyboard.onmidimessage!({ data: Uint8Array.from(data), timeStamp: app.frame.time * 1000 })
    say(0x90, 57, 100)
    say(0x80, 57, 0)
    const [, own] = workshop.world.vessels
    workshop.raise(0, 0, 0)
    await pass(0.5)
    at.touching = pot.id
    await pass(0.1)
    say(0xb0, 1, 127)
    expect(workshop.world.vessels.map((v) => v.twist)).toEqual([1, 0, 0])
    say(0x90, 60, 100)
    expect(app.contacts.map((c) => c.vessel)).toEqual([own!.id])
  })

  test('and has seen nothing, the vessel stays all the same if there is something else on its wall in the end', async () => {
    const { workshop, names, press, pot } = await scanning()
    workshop.lay(pot.id, 1, { u: 0.5, v: 0.5 }, { u: 0.6, v: 0.5 })
    await press('KeyC')
    expect(names()).toEqual(['眼'])
  })

  test.each<[string, (w: Workshop, id: number) => void]>([
    ['given it another shape', (w, id) => w.setTwist(id, 0.3)],
    ['tied it to itself', (w, id) => void w.trail(id, id)],
    ['carried it elsewhere', (w, id) => w.move(id, 3, 3)],
  ])('and has seen nothing, the vessel stays all the same if a hand has %s', async (_, deed) => {
    const { workshop, names, press, pot } = await scanning()
    deed(workshop, pot.id)
    await press('KeyC')
    expect(names()).toEqual(['眼'])
  })

  test('and has seen nothing, an empty vessel is not left behind', async () => {
    const { names, remarks, press } = await scanning()
    await press('KeyC')
    expect(names()).toEqual([])
    expect(remarks.at(-1)).toBe('線が見つかりませんでした')
  })

  test.each([
    ['hidden on the way', false],
    ['hidden before it begins, by the tab that was picked', true],
  ])('the page may be %s, where frames come once a second: all that is heard has still been seen a moment ago', async (_, early) => {
    bar = true
    const { app, workshop, pass, press } = openRoom()
    // Whatever changes on a wall is sent off to be heard when the sound is next asked how it is getting on.
    const [written, told] = [new Set<number>(), new Float64Array(COLS).fill(-Infinity)]
    workshop.subscribe((change) => {
      if (change.kind === 'field') for (let k = 0; k < change.dirty.cols; k++) written.add((change.dirty.col0 + k) % COLS)
    })
    const { runtime } = app.sound
    app.sound.runtime = () => {
      for (const c of written) told[c] = performance.now()
      written.clear()
      return runtime()
    }
    if (early) page.hide()
    await press('KeyC')
    await pass(1, 1 / 60, !early)
    if (!early) page.hide()
    const pot = workshop.world.vessels[0]!
    let late = 0
    for (let k = 0; k < 2 * TURN * 50; k++) {
      await pass(0.02, 0.02, k % 50 === 49)
      const { phase } = runtime().vessels.get(pot.id)!
      if (performance.now() - told[Math.floor((phase % 1) * COLS)]! > 1000) late++
    }
    expect(late).toBe(0)
  })

  test('and what it saw has gone again a turn ago, neither is that', async () => {
    bar = true
    const { names, remarks, pass, press } = await scanning()
    bar = false
    await pass(TURN)
    await press('KeyC')
    expect(names()).toEqual([])
    expect(remarks.at(-1)).toBe('線が見つかりませんでした')
  })
})
