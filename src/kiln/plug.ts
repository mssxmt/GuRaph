import type { App } from '../app/app.ts'
import { saveFile } from '../app/files.ts'
import type { MenuLine } from '../app/menu.ts'
import type { View, Workshop, World } from '../core/contract.ts'
import { createView } from '../view/view.ts'
import { bakeFilm } from './film.ts'
import { hire } from './hire.ts'
import { type Length, asPlayed, lengthOf } from './length.ts'
import { type Recording, startRecording } from './record.ts'
import { choosePlace } from './sink.ts'

/** Nobody films five seconds: a loop shorter than this is gone round again, always whole. */
const LEAST = 24
/** Seconds the world has to rest before the lengths in the menu are worked out again. */
const REST = 0.4

const FILMS = [
  { label: '映像', note: '1080p', width: 1920, height: 1080, ending: '' },
  { label: '縦の映像', note: '1080×1920', width: 1080, height: 1920, ending: ' 縦' },
  { label: '大きな映像', note: '4K', width: 3840, height: 2160, ending: ' 4K' },
] as const

/** What is being baked: the piece as it stood at the moment of the click. */
interface Load {
  world: World
  length: Length
  title: string
}
interface Line {
  label: string
  note(length: Length): string
  bake(load: Load, signal: AbortSignal, tell: (share: number) => void): Promise<void>
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const isAbort = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError'

export interface Means {
  createView(canvas: HTMLCanvasElement, workshop: Workshop): View
  /** The measuring layer on the screen, for the recording of a performance. */
  overlay: HTMLCanvasElement | null
}

/** Everything that leaves the room and everything that comes in, as lines in the menu and as files dropped on the floor. */
export function plugKiln(app: App, means: Partial<Means> = {}): void {
  const { createView: draw = createView, overlay = document.querySelector<HTMLCanvasElement>('canvas#trace') } = means
  plugBaking(app, draw, openTape(app, overlay))
}

// ---------------------------------------------------------------------------------------------------------------------
// Baking
// ---------------------------------------------------------------------------------------------------------------------

function plugBaking(app: App, draw: Means['createView'], tape: Tape): void {
  const { workshop, menu } = app

  const inWorker = (kind: 'wav' | 'stems' | 'forms', ending: string): Line['bake'] => async ({ world, length, title }, signal, tell) => {
    const helper = hire(signal)
    try {
      saveFile(title + ending, await helper.ask(kind, { world, length }, tell))
    } finally {
      helper.dismiss()
    }
  }
  const films = FILMS.map(({ label, note, width, height, ending }): Line => ({
    label,
    note: (length) => `${clock(length.seconds)} · ${note}`,
    async bake({ world, length, title }, signal, tell) {
      const start = structuredClone(app.camera)
      const place = await choosePlace(`${title}${ending}.mp4`, 'video/mp4')
      try {
        await bakeFilm({
          world, length, width, height, start, screen: innerWidth / innerHeight, density: app.trace.density,
          sink: place.sink, createView: draw, signal, progress: tell,
        })
        await place.keep()
      } catch (error) {
        await place.drop()
        throw error
      }
    },
  }))
  const others: Line[] = [
    { label: '音', note: (length) => `${clock(length.seconds)} · WAV 24bit`, bake: inWorker('wav', '.wav') },
    { label: '器ごとの音', note: (length) => `${clock(length.seconds)} · WAV ×${workshop.world.vessels.length}`, bake: inWorker('stems', ' 器ごと.zip') },
    { label: '立体', note: () => 'STL · OBJ', bake: inWorker('forms', ' 立体.zip') },
  ]

  /** One load at a time: two would only make each other slower. */
  let fire: AbortController | null = null
  const hold = (event: Event): void => event.preventDefault()
  const asMenuLine = (line: Line, note: string): MenuLine => ({
    label: line.label,
    note,
    async run(progress) {
      if (fire) return '先のものが焼き上がってからにしてください'
      if (workshop.world.vessels.length === 0) return 'まだ器がありません'
      const { signal } = (fire = new AbortController())
      const forget = menu.add('bake', { label: 'やめる', run: () => fire?.abort() })
      addEventListener('beforeunload', hold)
      try {
        progress('0 %')
        const world = structuredClone(asPlayed(workshop.world))
        const load = { world, length: lengthOf(world, LEAST), title: world.title || 'guraph' }
        await line.bake(load, signal, (share) => progress(`${Math.floor(share * 100)} %`))
        return '焼き上がりました'
      } catch (error) {
        if (!signal.aborted && !isAbort(error)) throw error
      } finally {
        removeEventListener('beforeunload', hold)
        forget()
        fire = null
      }
    },
  })

  let shown = ''
  let removers: (() => void)[] = []
  /** A line cannot be told a new note, so all of them are put in again when one has changed. */
  function write(): void {
    const { world } = workshop
    const length = lengthOf(asPlayed(world), LEAST)
    const noted = (l: Line): MenuLine => asMenuLine(l, world.vessels.length > 0 ? l.note(length) : '')
    const wanted = [...films.map(noted), tape.line, ...others.map(noted)]
    const notes = wanted.map((l) => l.note).join()
    if (notes === shown) return
    shown = notes
    for (const remove of removers) remove()
    removers = wanted.map((l) => menu.add('bake', l))
  }
  write()

  let stale = Infinity
  workshop.subscribe(() => void (stale = REST))
  app.onFrame((dt) => {
    if (stale === Infinity || menu.isOpen || fire || tape.running) return
    stale -= dt
    if (stale > 0) return
    stale = Infinity
    write()
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------------------------------------------------

interface Tape {
  readonly line: MenuLine
  readonly running: boolean
}

/** The same line begins and ends it. */
function openTape(app: App, overlay: HTMLCanvasElement | null): Tape {
  let recording: Recording | null = null
  let ticking = 0
  const note = (): string => (recording ? `${clock(recording.seconds)} · もう一度で終わる` : 'いま触っているまま')
  return {
    get running() {
      return recording !== null
    },
    line: {
      label: '演奏を録る',
      get note() {
        return note()
      },
      async run(progress) {
        if (!recording) {
          recording = await startRecording(app, overlay)
          ticking = window.setInterval(() => progress(note()), 500)
          app.menu.close()
          return '録っています。終わりも目次から'
        }
        clearInterval(ticking)
        const { film, ending } = await recording.stop().finally(() => (recording = null))
        saveFile(`${app.workshop.world.title || 'guraph'} 演奏${ending}`, film)
      },
    },
  }
}
