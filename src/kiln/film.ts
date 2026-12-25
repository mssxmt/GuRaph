import { AT_REST, createDusk, duskWanted } from '../app/dusk.ts'
import { createGauge } from '../app/gauge.ts'
import { blendShots, stillRuntime } from '../audio/snapshot.ts'
import type { Camera, FrameState, View, Workshop, World } from '../core/contract.ts'
import { createWorkshop } from '../core/workshop.ts'
import { createDirector } from '../hands/director.ts'
import { type Trace, createTrace } from '../trace/trace.ts'
import {
  type Pictures, type Sounds, audioData, bytesOf, choosePictures, chooseSounds, colorOf, copied, recordOf, skipOf,
} from './codecs.ts'
import { hire } from './hire.ts'
import { FPS, type Length, RATE } from './length.ts'
import { type Movie, Mp4Writer, type VideoTrack } from './mp4.ts'
import type { Sink } from './sink.ts'

export interface FilmOrder {
  world: World
  length: Length
  width: number
  height: number
  /** Bits per second for the pictures. */
  bitrate?: number
  /** Where the camera begins, and the shape of the screen it was seen on (width over height). */
  start: Readonly<Camera>
  screen: number
  /** How much the measuring layer says, as on the screen. 0 leaves it out. */
  density: number
  /** Insist on one kind of compression, to see whether the others work as well. */
  only?: VideoTrack['codec']
  sink: Sink
  createView(canvas: HTMLCanvasElement, workshop: Workshop, longSide?: number): View
  signal?: AbortSignal
  progress?(share: number): void
}

export interface Film {
  frames: number
  seconds: number
  pictures: string
  sounds: string | null
}

/** Pictures on their way through the encoder at once. More would only fill the graphics memory. */
const IN_FLIGHT = 4
/** Pictures drawn before the first one that counts: maps of light are worked out one by one, and lines settle. */
const REHEARSAL = 24
/** A decoder can jump to any of these. */
const KEY_EVERY = 2
/** The clock of the drawing does not start at zero, so that nothing in it looks as if it had been born with the film. */
const EPOCH = 100
/** Seconds from the player's view to one that holds the whole room. */
const OPENING = 14
/** Short side of the page the measuring layer believes to be drawn on: its small letters stay legible on a phone. */
const PAGE = 720

/**
 * Bits per second that keep the dark gradients whole: below this the encoder flattens the grain of the night, and what
 * is left are contour lines. Measured with `node test/kiln/bake.ts bitrate` as the error of the tone in dark places,
 * in steps of 1/255. At 1920×1080: 1.43 with 8 Mbps, 0.81 with 16, 0.62 with 24, 0.41 with 40, 0.33 with 60. At
 * 3840×2160: 0.86 with 40, 0.50 with 80, 0.38 with 120. Less than half a step does not show; four times the area needs
 * less than three times as much, because it is the same picture.
 */
export const bitrateFor = (width: number, height: number): number => Math.round(40e6 * ((width * height) / (1920 * 1080)) ** 0.75)

/**
 * Films a piece picture by picture. Nothing here waits for a clock: on a slow machine it takes longer, and sound and
 * picture still belong together to the sample, because both come from the same steps of the same engine.
 *
 * It works on its own copy of the piece and in its own drawing, so the room on the screen stays the player's.
 */
export async function bakeFilm(order: FilmOrder): Promise<Film> {
  const { width, height, length, signal, sink } = order
  const frames = Math.round(length.seconds * FPS)
  const pictures = await choosePictures(width, height, FPS, order.bitrate ?? bitrateFor(width, height), order.only)
  if (!pictures) throw new Error('このブラウザでは映像を焼けません')
  const sounds = await chooseSounds()
  const skip = sounds ? await skipOf(sounds) : 0
  signal?.throwIfAborted()

  const movie: Movie = {
    title: order.world.title, seconds: length.seconds, frames,
    video: { codec: pictures.codec, config: new Uint8Array(0), width, height, fps: FPS },
    audio: sounds && {
      codec: sounds.codec, config: new Uint8Array(0), rate: RATE, channels: 2, bitrate: sounds.config.bitrate!, perPacket: sounds.perPacket, skip,
    },
  }
  const writer = new Mp4Writer(sink, movie)
  await writer.begin()

  const camera = openCamera(order)
  const helper = hire(signal)
  const line = openLine(writer, movie, pictures, sounds, skip)
  try {
    await helper.ask('open', { world: camera.world, length, fps: FPS })
    let coming = helper.ask('play', { samples: RATE })
    camera.rehearse()
    let k = 0
    for (let at = 0; at < Math.round(length.seconds * RATE);) {
      const passage = await coming
      // The next one is made while this one is drawn. If the film is stopped before it is needed, nobody hears it fail.
      coming = helper.ask('play', { samples: RATE })
      coming.catch(() => {})
      line.hear(passage.left, passage.right, at)
      at += passage.left.length
      for (const shot of passage.shots) {
        signal?.throwIfAborted()
        const picture = camera.take(shot, k)
        line.see(picture, k++)
        picture.close()
        order.progress?.(k / frames)
        await line.settle()
        await breathe()
      }
    }
    await line.end()
    await writer.end()
  } finally {
    helper.dismiss()
    line.close()
    camera.close()
  }
  return { frames, seconds: length.seconds, pictures: pictures.config.codec, sounds: sounds?.config.codec ?? null }
}

// ---------------------------------------------------------------------------------------------------------------------
// What is filmed
// ---------------------------------------------------------------------------------------------------------------------

interface FilmCamera {
  /** The copy that is being filmed. */
  readonly world: World
  rehearse(): void
  take(shot: Float64Array, k: number): VideoFrame
  close(): void
}

function openCamera(order: FilmOrder): FilmCamera {
  const { width, height, length } = order
  const world = structuredClone(order.world)
  const workshop = createWorkshop(world)
  const dpr = Math.min(width, height) / PAGE
  const page: [number, number, number] = [width / dpr, height / dpr, dpr]
  const stage = document.createElement('canvas')
  const view = order.createView(stage, workshop, Math.max(width, height))
  // Drawing on would go through without a word, and leave the rest of the film black.
  let lost = false
  stage.addEventListener('webglcontextlost', () => void (lost = true))
  view.resize(...page)
  view.quality = 1

  let trace: Trace | null = null
  const layer = document.createElement('canvas')
  if (order.density > 0) {
    trace = createTrace(layer, workshop)
    trace.density = order.density
  }
  const paper = document.createElement('canvas')
  paper.width = width
  paper.height = height
  const pen = paper.getContext('2d', { alpha: false })!
  pen.imageSmoothingQuality = 'high'

  const director = createDirector({
    world, aspect: () => width / height, start: order.start, screen: order.screen, opening: Math.min(OPENING, Math.max(2, 0.45 * length.seconds)),
  })
  const dusk = createDusk(world.dusk ?? AT_REST)
  const gauge = createGauge(stage, 1 - dusk.value)
  const runtime = stillRuntime()
  const frame: FrameState = {
    time: EPOCH, dt: 1 / FPS, camera: { ...order.start }, dusk: dusk.value, runtime, contacts: [], hover: null, draft: null, mound: null,
    poses: new Map(), scans: [], tiles: [], engravings: [],
  }
  const draw = (): void => {
    view.render(frame)
    if (!trace) return
    gauge.read(frame.dt, page[0], page[1])
    trace.draw(frame, ...page, gauge.at)
  }

  return {
    world,
    rehearse() {
      for (const v of world.vessels)
        runtime.vessels.set(v.id, {
          phase: v.offset, rate: 0, burning: false, glow: 0, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0,
          gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
        })
      for (let k = -REHEARSAL; k < 0; k++) {
        frame.time = EPOCH + k / FPS
        draw()
      }
    },
    take(shot, k) {
      if (lost) throw new Error('描画が途切れて、映像を焼ききれませんでした。もう一度焼いてください')
      blendShots(shot, shot, 1, runtime)
      frame.time = EPOCH + runtime.time
      frame.camera = director.step(k === 0 ? 0 : 1 / FPS, runtime)
      // Whoever sees a film is looking on, and for them the night goes all the way.
      frame.dusk = dusk.step(1 / FPS, duskWanted(world, runtime, true), false)
      draw()
      const timing = { timestamp: Math.round((k * 1e6) / FPS), duration: Math.round(1e6 / FPS) }
      // A drawing buffer is only good until this task ends; both ways of taking it copy it at once.
      if (!trace && stage.width === width && stage.height === height) return new VideoFrame(stage, timing)
      pen.drawImage(stage, 0, 0, width, height)
      if (trace) pen.drawImage(layer, 0, 0, width, height)
      return new VideoFrame(paper, timing)
    },
    close() {
      view.dispose()
      for (const c of [stage, layer, paper]) c.width = c.height = 0
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Where it goes
// ---------------------------------------------------------------------------------------------------------------------

interface Line {
  see(picture: VideoFrame, k: number): void
  hear(left: Float32Array, right: Float32Array, at: number): void
  /** Until there is room for the next picture. */
  settle(): Promise<void>
  end(): Promise<void>
  close(): void
}

function openLine(writer: Mp4Writer, movie: Movie, pictures: Pictures, sounds: Sounds | null, skip: number): Line {
  let failure: unknown = null
  const error = (e: unknown): void => void (failure ??= e)
  let writing = Promise.resolve()
  const write = (work: () => Promise<void>): void => {
    writing = writing.then(work).catch(error)
  }

  const eye = new VideoEncoder({
    output(chunk, meta) {
      const bytes = copied(chunk)
      const known = meta?.decoderConfig
      if (known) {
        movie.video.color = colorOf(known.colorSpace)
        movie.video.config = known.description ? bytesOf(known.description) : recordOf(movie.video, known.codec, bytes)
      }
      write(() => writer.picture(bytes, Math.round((chunk.timestamp * FPS) / 1e6), chunk.type === 'key'))
    },
    error,
  })
  eye.configure(pictures.config)

  let packets = 0
  const wanted = sounds ? Math.ceil((skip + movie.seconds * RATE) / sounds.perPacket) : 0
  const ear = sounds && new AudioEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig?.description) movie.audio!.config = bytesOf(meta.decoderConfig.description)
      if (packets++ >= wanted) return
      const bytes = copied(chunk)
      write(() => writer.sound(bytes))
    },
    error,
  })
  if (sounds) ear!.configure(sounds.config)

  const line: Line = {
    see: (picture, k) => eye.encode(picture, { keyFrame: k % (KEY_EVERY * FPS) === 0 }),
    hear(left, right, at) {
      if (!ear) return
      const data = audioData(left, right, at)
      ear.encode(data)
      data.close()
    },
    async settle() {
      if (failure) throw failure
      while (eye.encodeQueueSize >= IN_FLIGHT && !failure) await new Promise((done) => eye.addEventListener('dequeue', done, { once: true }))
    },
    async end() {
      if (ear) {
        // The encoder holds back as much as it runs late; without this, the last notes would stay inside.
        const rest = new Float32Array(skip + 2 * sounds!.perPacket)
        line.hear(rest, rest, Math.round(movie.seconds * RATE))
      }
      await Promise.all([eye.flush(), ear?.flush()])
      await writing
      if (failure) throw failure
    },
    close() {
      if (eye.state !== 'closed') eye.close()
      if (ear && ear.state !== 'closed') ear.close()
    },
  }
  return line
}

/** Lets the page draw and answer between two pictures. Timers would do, but a page in the background gets one per second. */
const breathe = (): Promise<void> => {
  const { scheduler } = globalThis as { scheduler?: { yield?(): Promise<void> } }
  if (scheduler?.yield) return scheduler.yield()
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      done()
    }
    port2.postMessage(null)
  })
}
