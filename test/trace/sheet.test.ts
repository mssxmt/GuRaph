import { describe, expect, test } from 'vitest'
import type { FrameState, Runtime, VesselRuntime } from '../../src/core/contract.ts'
import { bareVessel, fixtureWorld } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { createWorkshop } from '../../src/core/workshop.ts'
import { createTrace } from '../../src/trace/trace.ts'

const W = 1600
const H = 1000

/** A canvas nobody sees: it keeps every filled outline and every word. */
function blindCanvas() {
  const fills: [number, number][][] = []
  const words: { text: string; x: number; y: number }[] = []
  let path: [number, number][] = []
  const pen = new Proxy({} as Record<string, unknown>, {
    get(own, name: string) {
      if (name in own) return own[name]
      switch (name) {
        case 'beginPath': return () => void (path = [])
        case 'moveTo': case 'lineTo': return (x: number, y: number) => void path.push([x, y])
        case 'fill': return () => void fills.push(path)
        case 'fillText': return (text: string, x: number, y: number) => void words.push({ text, x, y })
        case 'measureText': return (text: string) => ({ width: text.length * 6 })
        case 'createLinearGradient': return () => ({ addColorStop() {} })
        default: return () => {}
      }
    },
  })
  const canvas = { width: 0, height: 0, getContext: () => pen } as unknown as HTMLCanvasElement
  return { canvas, fills, words, wipe: () => void (fills.length = words.length = 0) }
}

const running = (phase: number): VesselRuntime => ({
  phase, rate: 0.5, burning: true, glow: 1, turnsLeft: NaN, cooling: 0, level: 0.2, low: 0.1, mid: 0.1, high: 0.1,
  gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
})

function theatre() {
  const shop = createWorkshop({ ...fixtureWorld(), links: [], vessels: [bareVessel(1, '一', -1.6, 0, 0), bareVessel(2, '二', 1.6, 0, 0)] })
  const { canvas, fills, words, wipe } = blindCanvas()
  const trace = createTrace(canvas, shop)
  let time = 0
  let scans: FrameState['scans'] = []
  const frame = (over: Partial<FrameState> = {}): void => {
    time += 1 / 60
    const runtime: Runtime = {
      time, beat: time * 2, playing: true, level: 0.3, embers: [], streams: new Map(),
      vessels: new Map([[1, running(time / 2)], [2, running(time / 2)]]),
    }
    scans = scans.map((s) => ({ ...s, radius: s.radius + 5 / 60 }))
    wipe()
    trace.draw({
      time, dt: 1 / 60, dusk: 1, runtime, contacts: [], hover: null, draft: null, mound: null, poses: new Map(), scans, tiles: [], engravings: [],
      camera: { target: [0, 0.92, 0], yaw: 0, pitch: 0.052, distance: 7.4, fov: 0.095 }, ...over,
    }, W, H, 1)
  }
  const wait = (seconds: number, over?: Partial<FrameState>): void => {
    for (let i = 0; i < seconds * 60; i++) frame(over)
  }
  return { shop, trace, fills, words, wait, scan: (x: number, z: number) => void (scans = [{ x, z, radius: 0, strength: 1 }]) }
}

describe('a scanned vessel is rolled out flat', () => {
  /** Outlines of marks: longer than a tick, thinner than a letter. */
  const marksIn = (fills: [number, number][][]) =>
    fills
      .filter((f) => f.length >= 4)
      .map((f) => ({ left: Math.min(...f.map((p) => p[0])), right: Math.max(...f.map((p) => p[0])), y: f[0]![1] }))
      .sort((a, b) => a.left - b.left)

  test('the whole loop lies there in the order it is heard, high notes above low ones, and follows the clay', () => {
    const { shop, fills, words, wait, scan } = theatre()
    const { v } = teethOf(shop.vessel(1)!, shop.world)
    for (const [i, k] of [6, 10, 14, 18].entries()) shop.lay(1, 0, { u: i / 4 + 0.05, v: v[k]! }, { u: i / 4 + 0.12, v: v[k]! }, { amount: 0.9 })
    wait(0.5)
    expect(marksIn(fills)).toHaveLength(0)
    scan(-1.6, 0)
    wait(2)
    const flat = marksIn(fills)
    expect(flat).toHaveLength(4)
    for (let i = 1; i < 4; i++) {
      expect(flat[i]!.left - flat[i - 1]!.left).toBeCloseTo(flat[1]!.left - flat[0]!.left, 0)
      expect(flat[i]!.y).toBeLessThan(flat[i - 1]!.y - 5)
    }
    expect(words.some((w) => w.text === '一' && w.y < flat[3]!.y)).toBe(true)
    shop.lay(1, 3, { u: 0.4, v: v[10]! }, { u: 0.45, v: v[10]! }, { amount: 0.9 })
    wait(0.1)
    expect(marksIn(fills)).toHaveLength(5)
  })

  test('it goes back when nobody looks any more, and at once when another one is scanned', () => {
    const { shop, fills, wait, scan } = theatre()
    const { v } = teethOf(shop.vessel(1)!, shop.world)
    shop.lay(1, 0, { u: 0.1, v: v[10]! }, { u: 0.2, v: v[10]! }, { amount: 0.9 })
    scan(-1.6, 0)
    wait(7, { hover: { vessel: 1, zone: 'body' } })
    expect(marksIn(fills)).toHaveLength(1)
    wait(3.5)
    expect(marksIn(fills)).toHaveLength(0)
    scan(-1.6, 0)
    wait(2)
    expect(marksIn(fills)).toHaveLength(1)
    scan(1.6, 0)
    wait(1)
    expect(marksIn(fills)).toHaveLength(0)
  })

  test('a wave from the open floor rolls nothing out', () => {
    const { shop, fills, wait, scan } = theatre()
    const { v } = teethOf(shop.vessel(1)!, shop.world)
    shop.lay(1, 0, { u: 0.1, v: v[10]! }, { u: 0.2, v: v[10]! }, { amount: 0.9 })
    scan(0, 0)
    wait(2)
    expect(marksIn(fills)).toHaveLength(0)
  })
})
