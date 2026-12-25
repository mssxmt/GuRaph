import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { World } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { plugSight } from '../../src/kiln/sight.ts'
import { openRoom } from './room.ts'

/** What stands in front of the camera: a bar of light from one side to the other, or nothing at all. */
let bar = false

const pen = { setTransform: () => {}, drawImage: () => {}, getImageData: () => ({ data: null }) }
/** Finds the lines, in a browser. */
class Helper {
  onmessage: ((event: { data: unknown }) => void) | null = null
  postMessage({ order: { picture: { width, height } } }: { order: { picture: { width: number; height: number } } }): void {
    const lines = new Float32Array(width * height).fill(1, width * 60, width * 63)
    const answer = bar ? { lines, clays: new Int8Array(width * height).fill(2) } : null
    queueMicrotask(() => this.onmessage?.({ data: { answer } }))
  }
  terminate(): void {}
}

beforeEach(() => {
  bar = false
  const track = { label: 'desk', stop: () => {}, getSettings: () => ({}), addEventListener: () => {} }
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [track] }) } })
  vi.stubGlobal('document', { hidden: false, createElement: () => ({ play: async () => {}, readyState: 4, videoWidth: 640, videoHeight: 480 }) })
  vi.stubGlobal('OffscreenCanvas', class { width = 0; getContext = () => pen })
  vi.stubGlobal('Worker', Helper)
})

/** A camera has been looking at the floor of an empty room for a second. */
async function scanning() {
  const room = openRoom()
  plugSight(room.app, null)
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

describe('while a camera writes a wall', () => {
  test('another piece may be opened, and all of it is there, although nothing had been seen yet', async () => {
    const { workshop, names, pass } = await scanning()
    workshop.load(pieceOf('波', '鼓', '底'))
    await pass(1)
    expect(names()).toEqual(['波', '鼓', '底'])
  })

  test('its vessel may be sunk, and what is raised in its place is left alone', async () => {
    bar = true
    const { workshop, names, pass, pot } = await scanning()
    expect(pot.field.some((x) => x > 0)).toBe(true)
    workshop.sink(pot.id)
    const next = workshop.raise(0, 0, 0)!
    workshop.rename(next.id, '次')
    expect(next.id).toBe(pot.id)
    await pass(2)
    expect(names()).toEqual(['次'])
    expect(next.field.every((x) => x === 0)).toBe(true)
  })
})
