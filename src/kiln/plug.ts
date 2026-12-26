import type { App } from '../app/app.ts'
import { saveFile } from '../app/files.ts'
import type { MenuLine } from '../app/menu.ts'
import type { View, Workshop, World } from '../core/contract.ts'
import { createView } from '../view/view.ts'
import { bakeFilm } from './film.ts'
import { hire } from './hire.ts'
import { plugIntake } from './intake.ts'
import { type Length, asPlayed, clock, lengthOf } from './length.ts'
import { type Recording, startRecording } from './record.ts'
import { plugSight } from './sight.ts'
import { choosePlace } from './sink.ts'
import { plugVoice } from './voice.ts'
import { watchFloor } from './desk.ts'
import { plugKeyboard } from './keyboard.ts'

/** Nobody films five seconds: a loop shorter than this is gone round again, always whole. */
const LEAST = 24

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

const isAbort = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError'

export interface Means {
  createView(canvas: HTMLCanvasElement, workshop: Workshop, longSide?: number): View
  /** The measuring layer on the screen, for the recording of a performance. */
  overlay: HTMLCanvasElement | null
}

/** Everything that leaves the room and everything that comes in, as lines in the menu and as files dropped on the floor. */
export function plugKiln(app: App, means: Partial<Means> = {}): void {
  const { createView: draw = createView, overlay = document.querySelector<HTMLCanvasElement>('canvas#trace') } = means
  plugBaking(app, draw, openTape(app, overlay))
  plugIntake(app)
  const floor = watchFloor(app)
  plugVoice(app, floor)
  plugKeyboard(app, floor)
  plugSight(app, floor, overlay)
}

// ---------------------------------------------------------------------------------------------------------------------
// Baking
// ---------------------------------------------------------------------------------------------------------------------

function plugBaking(app: App, draw: Means['createView'], tape: MenuLine): void {
  const { workshop, menu } = app

  const inWorker = (kind: 'wav' | 'stems' | 'forms' | 'notes', ending: string): Line['bake'] => async ({ world, length, title }, signal, tell) => {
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
      const giveBack = app.makeWay()
      try {
        await bakeFilm({
          world, length, width, height, start, screen: innerWidth / innerHeight, density: app.trace.density,
          sink: place.sink, createView: draw, signal, progress: tell,
        })
        await place.keep()
      } catch (error) {
        await place.drop()
        throw error
      } finally {
        giveBack()
      }
    },
  }))
  const others: Line[] = [
    { label: '音', note: (length) => `${clock(length.seconds)} · WAV 24bit`, bake: inWorker('wav', '.wav') },
    { label: '器ごとの音', note: (length) => `${clock(length.seconds)} · WAV ×${workshop.world.vessels.length}`, bake: inWorker('stems', ' 器ごと.zip') },
    { label: '音符', note: () => 'MIDI · 器ごと', bake: inWorker('notes', '.mid') },
    { label: '立体', note: () => 'STL · OBJ', bake: inWorker('forms', ' 立体.zip') },
  ]

  /** One load at a time: two would only make each other slower. */
  let fire: AbortController | null = null
  const hold = (event: Event): void => event.preventDefault()
  const asMenuLine = (line: Line): MenuLine => ({
    label: line.label,
    note: () => (workshop.world.vessels.length > 0 ? line.note(lengthNow()) : ''),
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

  // Every line wants to know it whenever the menu opens, and it takes a moment to work out.
  let known: Length | null = null
  workshop.subscribe(() => void (known = null))
  const lengthNow = (): Length => (known ??= lengthOf(asPlayed(workshop.world), LEAST))

  for (const line of [...films.map(asMenuLine), tape, ...others.map(asMenuLine)]) menu.add('bake', line)
}

// ---------------------------------------------------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------------------------------------------------

/** The same line begins and ends it. */
function openTape(app: App, overlay: HTMLCanvasElement | null): MenuLine {
  let recording: Recording | null = null
  let ticking = 0
  const hold = (event: Event): void => event.preventDefault()
  const note = (): string => (recording ? `${clock(recording.seconds)} · もう一度で終わる` : 'いま触っているまま')
  return {
    label: '演奏を録る',
    note,
    async run(progress) {
      if (!recording) {
        recording = await startRecording(app, overlay)
        addEventListener('beforeunload', hold)
        ticking = window.setInterval(() => {
          progress(note())
          if (recording?.broken) app.menu.remark('途中で録れなくなりました。目次から終えると、そこまでを書き出します')
        }, 500)
        app.menu.close()
        return '録っています。終わりも目次から'
      }
      clearInterval(ticking)
      removeEventListener('beforeunload', hold)
      const { film, ending } = await recording.stop().finally(() => (recording = null))
      saveFile(`${app.workshop.world.title || 'guraph'} 演奏${ending}`, film)
    },
  }
}
