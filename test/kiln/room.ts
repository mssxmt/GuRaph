import { vi } from 'vitest'
import type { App } from '../../src/app/app.ts'
import type { MenuLine } from '../../src/app/menu.ts'
import type { Contact, FrameState, View, VesselRuntime } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { plugKiln } from '../../src/kiln/plug.ts'

/** A room without a page, with everything of the kiln in it. Its wheels go round for as long as a test says; timers have to be fake. */
export function openRoom() {
  const workshop = createWorkshop({ ...emptyWorld(3), bpm: 120 })
  const wheels = new Map<number, VesselRuntime>()
  const frame = { time: 0, runtime: { vessels: wheels } } as unknown as FrameState
  const work = new Set<(dt: number, frame: FrameState) => void>()
  const leaving = new Set<() => void>()
  const keys = new Map<string, () => void>()
  const lines = new Map<string, MenuLine>()
  const remarks: string[] = []
  const at: { touching: number | null } = { touching: null }
  let last = 0
  /** Turns the wheels to where they are now. */
  function runtime(): FrameState['runtime'] {
    const passed = performance.now() / 1000 - last
    last += passed
    for (const { id, beats, speed, kindled } of workshop.world.vessels) {
      const rate = (speed * workshop.world.bpm) / 60 / beats
      wheels.set(id, { ...wheels.get(id)!, phase: (wheels.get(id)?.phase ?? 0) + rate * passed, rate, burning: kindled })
    }
    return frame.runtime
  }
  const app = {
    workshop, frame, keys, contacts: [] as Contact[], receivers: [],
    camera: { target: [0, 0, 0] },
    sound: { running: true, output: { context: {} }, runtime, start: async () => {}, ignite: () => {}, touch: () => {}, release: () => {} },
    hands: { watching: false, held: { clay: 0 }, beholdAll: () => {} },
    menu: {
      add(_: string, line: MenuLine) {
        lines.set(line.label, line)
        return () => void lines.delete(line.label)
      },
      remark: (text: string) => void remarks.push(text),
    },
    onFrame(each: (dt: number, frame: FrameState) => void) {
      work.add(each)
      return () => void work.delete(each)
    },
    onPaint: () => () => {},
    onLeave(last: () => void) {
      leaving.add(last)
      return () => void leaving.delete(last)
    },
    get touching() {
      return at.touching
    },
  } as unknown as App
  plugKiln(app, { overlay: null, createView: () => ({}) as View })

  /** Whatever was asked for elsewhere arrives between two frames. */
  const settled = (): Promise<void> => new Promise((done) => setImmediate(done))
  /** Time goes by, a picture at a time or, with nobody looking, without any. */
  async function pass(seconds: number, every = 1 / 60, seen = true): Promise<void> {
    for (let n = Math.round(seconds / every); n > 0; n--) {
      await vi.advanceTimersByTimeAsync(1000 * every)
      if (!seen) continue
      app.sound.runtime()
      frame.time = performance.now() / 1000
      for (const each of [...work]) each(every, frame)
      await settled()
    }
  }
  async function press(code: string): Promise<void> {
    keys.get(code)!()
    await settled()
  }
  async function choose(label: string): Promise<void> {
    const text = await lines.get(label)!.run(() => {})
    if (text) remarks.push(text)
  }
  /** Another piece is about to take the place of this one. */
  const leave = (): void => [...leaving].forEach((last) => last())
  return { app, workshop, remarks, at, pass, press, choose, leave, names: () => workshop.world.vessels.map((v) => v.name) }
}
