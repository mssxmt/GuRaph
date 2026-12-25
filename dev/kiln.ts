import { createApp } from '../src/app/app.ts'
import { openingWorld } from '../src/app/opening.ts'
import { createSoundHost } from '../src/audio/host.ts'
import { CLAYS, COLS, ROWS, type View, type Workshop, type World } from '../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld, ring } from '../src/core/fixture.ts'
import { frac } from '../src/core/math.ts'
import { teethOf } from '../src/core/pitch.ts'
import { HOME } from '../src/hands/rig.ts'
import { createSketch } from '../src/hands/dev/sketch.ts'
import { type FilmOrder, bakeFilm, bitrateFor } from '../src/kiln/film.ts'
import { asPlayed, lengthOf } from '../src/kiln/length.ts'
import { plugKiln } from '../src/kiln/plug.ts'
import { BlobSink } from '../src/kiln/sink.ts'
import { PIECES } from '../src/pieces/index.ts'
import { plugPieces } from '../src/pieces/plug.ts'
import { createTrace } from '../src/trace/trace.ts'
import { createView } from '../src/view/view.ts'

/** Pieces with one property each, so that a recording of them can be checked by a machine. */
export const WORLDS: Record<string, () => World> = {
  ...Object.fromEntries(PIECES.map((p) => [p.id, () => asPlayed(p.make())])),
  opening: () => asPlayed(openingWorld()),
  fixture: fixtureWorld,
  /** One short stroke per beat and nothing else: wherever a mark meets the comb, a stroke must be heard. */
  clock() {
    const v = bareVessel(1, '時計', 0, 0, 3)
    v.beats = 8
    v.wet = 0
    // Even from front to end, and without the three columns of rise a finger leaves: the picture knows no other beginning.
    for (let i = 0; i < 8; i++) for (const row of [38, 64, 90]) for (let r = -2; r <= 2; r++)
      v.field.fill(0.95 - 0.15 * Math.abs(r), (3 * ROWS + row + r) * COLS + i * 128, (3 * ROWS + row + r) * COLS + i * 128 + 24)
    return { ...fixtureWorld(), title: '時計', vessels: [v], links: [], space: 0, bpm: 97 }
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

/** White while anything on the wall is at the comb, black otherwise: what a machine can read off a picture. */
function createSignal(canvas: HTMLCanvasElement, workshop: Workshop): View {
  const pen = canvas.getContext('2d')!
  return {
    quality: 1,
    resize(w, h, dpr) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    },
    render({ runtime }) {
      let most = 0
      for (const v of workshop.world.vessels) {
        const now = runtime.vessels.get(v.id)
        if (!now?.burning) continue
        const col = Math.floor(frac(now.phase) * COLS)
        for (let row = 0; row < CLAYS * ROWS; row++) most = Math.max(most, v.field[row * COLS + col]!)
      }
      pen.fillStyle = most > 0.5 ? '#fff' : '#000'
      pen.fillRect(0, 0, canvas.width, canvas.height)
    },
    dispose() {},
  }
}
const VIEWS = { gl: createView, sketch: createSketch, signal: createSignal }

export interface Take extends Partial<Omit<FilmOrder, 'world' | 'sink' | 'createView'>> {
  world: string | World
  view?: keyof typeof VIEWS
  /** Seconds, for a look at the beginning only. */
  only_first?: number
  /** Numbers of pictures to keep as they were drawn, to hold what the encoder made of them against. */
  keep?: number[]
}

interface Taken {
  blob: Blob
  ms: number
  film: Awaited<ReturnType<typeof bakeFilm>>
  /** RGBA, top row first. */
  kept: Uint8ClampedArray[]
}

async function film({ world: named, view = 'gl', only_first, keep = [], ...over }: Take): Promise<Taken> {
  const world = typeof named === 'string' ? WORLDS[named]!() : named
  const length = over.length ?? lengthOf(world)
  const sink = new BlobSink()
  const kept: Uint8ClampedArray[] = []
  const watched: FilmOrder['createView'] = (canvas, workshop, longSide) => {
    const real = VIEWS[view](canvas, workshop, longSide)
    if (keep.length === 0) return real
    const copy = document.createElement('canvas')
    return {
      quality: 1,
      resize: (...size) => real.resize(...size),
      dispose: () => real.dispose(),
      render(frame) {
        real.render(frame)
        if (!keep.includes(Math.round((frame.time - 100) * 60 - 0.5))) return
        copy.width = over.width ?? 1920
        copy.height = over.height ?? 1080
        const pen = copy.getContext('2d', { alpha: false })!
        pen.imageSmoothingQuality = 'high'
        pen.drawImage(canvas, 0, 0, copy.width, copy.height)
        kept.push(pen.getImageData(0, 0, copy.width, copy.height).data)
      },
    }
  }
  const began = performance.now()
  const film = await bakeFilm({
    width: 1920, height: 1080, start: HOME, screen: 1.6, density: 1, ...over, world, sink,
    length: only_first ? { ...length, seconds: Math.min(length.seconds, only_first) } : length,
    createView: watched,
  })
  return { blob: sink.blob('video/mp4'), ms: performance.now() - began, film, kept }
}

const bench = { WORLDS, film, lengthOf, bitrateFor, HOME }
export type Bench = typeof bench

/** The app as src/main.ts puts it together, with the kiln in it. */
async function openRoom(wishes: URLSearchParams): Promise<void> {
  const shell = new DOMParser().parseFromString(await (await fetch('/index.html')).text(), 'text/html')
  document.head.append(...shell.querySelectorAll('style'))
  document.body.replaceChildren(...shell.querySelectorAll('body > :not(script)'))
  const part = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
  const draw = wishes.get('view') === 'sketch' ? createSketch : createView
  const app = await createApp({
    stage: part<HTMLCanvasElement>('stage'), trace: part<HTMLCanvasElement>('trace'), words: part('words'), createSoundHost, createView: draw, createTrace,
  })
  plugPieces(app)
  plugKiln(app, { createView: draw })
  const world = WORLDS[wishes.get('world') ?? '']
  if (world) await app.open(world())
  window.guraph = app
}

const wishes = new URLSearchParams(location.search)
if (!wishes.has('bench')) await openRoom(wishes)
Object.assign(window, { kiln: bench })
