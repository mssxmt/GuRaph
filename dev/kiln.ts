import { openingWorld } from '../src/app/opening.ts'
import type { World } from '../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld, ring } from '../src/core/fixture.ts'
import { teethOf } from '../src/core/pitch.ts'
import { HOME } from '../src/hands/rig.ts'
import { createSketch } from '../src/hands/dev/sketch.ts'
import { type FilmOrder, bakeFilm, bitrateFor } from '../src/kiln/film.ts'
import { asPlayed, lengthOf } from '../src/kiln/length.ts'
import { BlobSink } from '../src/kiln/sink.ts'
import { createView } from '../src/view/view.ts'

/** Pieces with one property each, so that a recording of them can be checked by a machine. */
export const WORLDS: Record<string, () => World> = {
  opening: () => asPlayed(openingWorld()),
  fixture: fixtureWorld,
  /** One short stroke per beat and nothing else: wherever a mark meets the comb, a stroke must be heard. */
  clock() {
    const v = bareVessel(1, '時計', 0, 0, 3)
    v.beats = 8
    v.wet = 0
    for (let i = 0; i < 8; i++) for (const h of [0.3, 0.5, 0.7]) dab(v.field, 3, i / 8, h, 0.95, 0.008, 2)
    return { ...fixtureWorld(), title: '時計', vessels: [v], links: [], space: 0, bpm: 100 }
  },
  /** Night, one dim vessel, much empty air: the hardest thing for an encoder. */
  night() {
    const w = fixtureWorld()
    const v = bareVessel(1, '夜', 0, 0, 1)
    v.beats = 16
    const t = teethOf(v, w)
    ring(v.field, 1, t.v[9]!, 0.45)
    dab(v.field, 0, 0.1, t.v[20]!, 0.8, 0.03)
    return { ...w, title: '夜', dusk: 1, vessels: [v], links: [] }
  },
}

export interface Take extends Partial<Omit<FilmOrder, 'world' | 'sink' | 'createView'>> {
  world: string | World
  view?: 'gl' | 'sketch'
  /** Seconds, for a look at the beginning only. */
  only_first?: number
}

async function film({ world: named, view = 'gl', only_first, ...over }: Take): Promise<{ blob: Blob; ms: number; film: Awaited<ReturnType<typeof bakeFilm>> }> {
  const world = typeof named === 'string' ? WORLDS[named]!() : named
  const length = over.length ?? lengthOf(world)
  const sink = new BlobSink()
  const began = performance.now()
  const film = await bakeFilm({
    width: 1920, height: 1080, start: HOME, screen: 1.6, density: 1, ...over, world, sink,
    length: only_first ? { ...length, seconds: Math.min(length.seconds, only_first) } : length,
    createView: view === 'gl' ? createView : createSketch,
  })
  return { blob: sink.blob('video/mp4'), ms: performance.now() - began, film }
}

const bench = { WORLDS, film, lengthOf, bitrateFor, HOME }
declare global {
  interface Window {
    kiln?: typeof bench
  }
}
window.kiln = bench
