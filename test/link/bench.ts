import type { ClayId, Runtime, World } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { createGhost } from '../../src/link/ghost.ts'
import { type Room, createTouch } from '../../src/link/touch.ts'

/** A room without a page: time passes whenever the ghost has something to do. */
export function bench(world: World = emptyWorld(5), unseen?: () => boolean) {
  const workshop = createWorkshop(world)
  /** What the finger made sound: clay and height, or null where it let go. */
  const touched: ({ clay: ClayId; v: number } | null)[] = []
  const ghost = createGhost(workshop, { touch: (_id, clay, v) => void touched.push({ clay, v }), release: () => void touched.push(null) }, unseen)
  const lit = new Map<number, boolean>()
  const said: string[] = []
  const runtime: Runtime = { time: 0, beat: 0, playing: false, vessels: new Map(), embers: [], streams: new Map(), level: 0 }
  const room: Room = {
    workshop,
    sound: { running: true, runtime: () => runtime, ignite: (id, on) => void lit.set(id, on), play: () => {}, stop: () => {} },
    say: (text) => void said.push(text),
    open: async (piece) => workshop.load(piece),
    glance: () => {},
    picture: async () => null,
  }
  const touch = createTouch(room, ghost)
  const call = async (tool: string, args: unknown = {}): Promise<string> => {
    const answer = touch.call(tool, args)
    let done = false
    answer.then(() => (done = true), () => (done = true))
    for (let i = 0; i < 2000 && !done; i++) {
      ghost.step(1 / 30)
      await Promise.resolve()
      if (i % 20 === 0) await new Promise((r) => setTimeout(r))
    }
    return (await answer).text
  }
  return { workshop, ghost, touch, call, lit, said, touched, runtime, world: workshop.world }
}
