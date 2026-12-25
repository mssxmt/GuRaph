import type { World } from '../core/contract.ts'
import { bakeStems, bakeWav } from './audio.ts'
import { type Sound, engraveSound } from './engrave-audio.ts'
import { CAMERA, type Picture, engravePicture, linesIn } from './engrave-image.ts'
import type { Wall } from './engrave.ts'
import { bakeForms } from './form.ts'
import type { Length } from './length.ts'
import { midiFile } from './midi.ts'
import { notesOf } from './notes.ts'
import { type Passage, Performer } from './perform.ts'

/** Tells how far a long piece of work has got, 0 … 1. */
export type Note = (share: number) => void

let performer: Performer | null = null

/** Everything that takes longer than a frame. One order at a time, answered in the order they came. */
const works = {
  /** Sets up a performance; `play` then hands it out bit by bit, so that ten minutes of sound never lie around at once. */
  open({ world, length, fps }: { world: World; length: Length; fps: number }): null {
    performer = new Performer(world, length, fps)
    return null
  },
  play({ samples }: { samples: number }): Passage {
    if (!performer) throw new Error('nothing has been opened')
    return performer.play(samples)
  },
  wav: bakeWav,
  stems: bakeStems,
  forms: bakeForms,
  notes: ({ world, length }: { world: World; length: Length }): Blob => new Blob([midiFile(world, notesOf(world, length.beats))], { type: 'audio/midi' }),
  sound: ({ sound, wall }: { sound: Sound; wall: Wall }, note: Note) => engraveSound(sound, wall, note),
  picture: ({ picture, wall, u }: { picture: Picture; wall: Wall; u: number }) => engravePicture(picture, wall, u),
  lines: ({ picture, room }: { picture: Picture; room: number }) => linesIn(picture, room, CAMERA),
  /** The clock of a page that is hidden ticks once a second and no more. The one in here is not held back. */
  wait: ({ seconds }: { seconds: number }) => new Promise<null>((done) => setTimeout(done, 1000 * seconds, null)),
}
export type Works = typeof works
export type Order<K extends keyof Works> = Parameters<Works[K]>[0]
export type Answer<K extends keyof Works> = Awaited<ReturnType<Works[K]>>
export type Reply = { note: number } | { answer: unknown } | { error: string }

const port = self as unknown as {
  onmessage: ((event: MessageEvent<{ kind: keyof Works; order: never }>) => void) | null
  postMessage(reply: Reply, transfer?: Transferable[]): void
}

function buffersIn(value: unknown, found = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer)
  else if (Array.isArray(value)) value.forEach((v) => buffersIn(v, found))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => buffersIn(v, found))
  return found
}

let queue = Promise.resolve()
port.onmessage = ({ data: { kind, order } }) => {
  queue = queue.then(async () => {
    try {
      const work = works[kind] as (order: never, note: Note) => unknown
      const answer = await work(order, (note) => port.postMessage({ note }))
      port.postMessage({ answer }, [...buffersIn(answer)])
    } catch (error) {
      port.postMessage({ error: error instanceof Error ? error.message : String(error) })
    }
  })
}
