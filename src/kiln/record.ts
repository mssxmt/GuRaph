import type { App } from '../app/app.ts'
import { bitrateFor } from './film.ts'

/** From the one that plays everywhere to the one that is at least a film. */
const KINDS = [
  'video/mp4;codecs=avc1.640034,mp4a.40.2', 'video/mp4;codecs=avc1.64002A,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm',
]

/** The room is drawn no larger than this, and encoders refuse much more: on a very large screen nothing would be recorded at all. */
const LONGEST = 2560

/** The shape of the screen in a size that every encoder takes: whole pairs of lines, and not too many. */
export function filmSize(width: number, height: number): [number, number] {
  const k = Math.min(1, LONGEST / Math.max(width, height))
  return [2 * Math.round((width * k) / 2), 2 * Math.round((height * k) / 2)]
}

export interface Recording {
  /** Seconds since it began. */
  readonly seconds: number
  /** The encoder has given up; what came before that is still there. */
  readonly broken: boolean
  stop(): Promise<{ film: Blob; ending: string }>
}

/**
 * Records the room while somebody plays in it, as it happens. A film that is worked out picture by picture knows the
 * piece but not the hands. Call it first thing in a click: without one the browser gives no sound.
 */
export async function startRecording(app: App, overlay: HTMLCanvasElement | null): Promise<Recording> {
  await app.sound.start()
  const { output } = app.sound
  const type = KINDS.find((k) => MediaRecorder.isTypeSupported(k))
  if (!output || !type) throw new Error('このブラウザでは録れません')

  const { canvas } = app
  const paper = document.createElement('canvas')
  ;[paper.width, paper.height] = filmSize(canvas.width, canvas.height)
  const pen = paper.getContext('2d', { alpha: false })!
  pen.imageSmoothingQuality = 'medium'
  const put = (layer: HTMLCanvasElement): void => {
    // The window may change its shape on the way, the film cannot.
    const k = Math.min(paper.width / canvas.width, paper.height / canvas.height)
    const [w, h] = [canvas.width * k, canvas.height * k]
    pen.drawImage(layer, (paper.width - w) / 2, (paper.height - h) / 2, w, h)
  }
  const paint = (): void => {
    pen.fillRect(0, 0, paper.width, paper.height)
    put(canvas)
    if (overlay && overlay.width > 0) put(overlay)
  }
  // The drawing buffer is empty again once the frame has been shown. What is asked for here runs in the next frame, right
  // behind its drawing. Hidden, the room goes on without frames, and all that was asked for would come at once later.
  const rest = app.onFrame(() => {
    if (!document.hidden) requestAnimationFrame(paint)
  })

  const audio = output.context as AudioContext
  const ears = audio.createMediaStreamDestination()
  output.connect(ears)
  // Between a processor that broke and the next one nothing arrives at all. No time passes on the tape then, and
  // everything after it would be heard before it is seen.
  const hush = audio.createConstantSource()
  hush.offset.value = 0
  hush.connect(ears)
  hush.start()
  const stream = new MediaStream([...paper.captureStream().getVideoTracks(), ...ears.stream.getAudioTracks()])
  const recorder = new MediaRecorder(stream, {
    mimeType: type, videoBitsPerSecond: bitrateFor(paper.width, paper.height), audioBitsPerSecond: 256_000,
  })
  const parts: Blob[] = []
  let failure: unknown = null
  recorder.ondataavailable = ({ data }) => void parts.push(data)
  recorder.onerror = (event) => void (failure = (event as Event & { error?: unknown }).error ?? event)
  recorder.start(1000)
  const began = performance.now()

  return {
    get broken() {
      return failure !== null
    },
    get seconds() {
      return (performance.now() - began) / 1000
    },
    async stop() {
      if (recorder.state !== 'inactive') {
        await new Promise((done) => {
          recorder.addEventListener('stop', done, { once: true })
          recorder.stop()
        })
      }
      rest()
      hush.stop()
      for (const track of stream.getTracks()) track.stop()
      paper.width = paper.height = 0
      try {
        output.disconnect(ears)
      } catch (error) {
        // Nobody listens any more, and the film is there. It would be gone if this went any further.
        console.warn(error)
      }
      if (failure && parts.length === 0) throw failure
      return { film: new Blob(parts, { type }), ending: type.startsWith('video/mp4') ? '.mp4' : '.webm' }
    },
  }
}
