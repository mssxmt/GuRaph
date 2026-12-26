import type { App } from '../app/app.ts'
import { COLS, ROWS, type Runtime, type Vessel, type Workshop } from '../core/contract.ts'
import { clamp } from '../core/math.ts'
import type { Floor } from './desk.ts'
import { SLOW, STRAIGHT } from './engrave-image.ts'
import { type Sight, columnsOf } from './engrave-sight.ts'
import { asItIs, isBare, press } from './engrave.ts'
import { hire } from './hire.ts'
import { clock } from './length.ts'
import { createFinder } from './viewfinder.ts'

/** Seconds between two looks. */
const EVERY = 0.09
/** Seconds a column is written before it stands under the comb. Sound that is on its way to the loudspeaker is written already. */
const AHEAD = 0.12
/** The same while the page is hidden. Steps come less evenly there, and a column that is missed sounds as it was a turn ago. */
const HIDDEN = 0.4
/** Seconds between two steps of a hidden page. */
const STEP = 0.04
/** Share of a picture that may be line. A room full of things would be one single cluster otherwise. */
const COVER = 0.045
/** What is left of a look in the next one. The grain of a camera is gone after three. */
const LINGER = 0.5
/** Columns at a time, at most: a wheel that howls would have the whole wall rewritten in every frame. */
const MOST = COLS / 8
/** The proportions of a picture that still go around a wall without being unrecognisable. */
const SHAPES = [0.75, 2] as const

interface Source {
  label: string
  note: string
  /** Of the vessel. */
  name: string
  code?: string
  missing: string
  open(): Promise<MediaStream>
}

const SOURCES: readonly Source[] = [
  {
    label: 'カメラで走査する', note: 'C  カメラ', name: '眼', code: 'KeyC', missing: 'カメラが使えないので、走査できません',
    open: () => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } }),
  },
  {
    label: '画面を走査する', note: '窓や動画', name: '窓', missing: '画面を見せてもらえなかったので、走査できません',
    open: () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } } }),
  },
]

interface Scanning {
  readonly source: Source
  readonly seconds: number
  /** Returns what there is to say about it. */
  end(): string
}

/** A line of light wanders over whatever a camera sees, once per turn. What it crosses sounds, and stays in the wall until the next turn. */
export function plugSight(app: App, floor: Floor, overlay: HTMLCanvasElement | null): void {
  let scanning: Scanning | null = null
  let asking = false
  const toggle = async (source: Source): Promise<string | void> => {
    if (scanning) return scanning.end()
    if (asking) return
    asking = true
    try {
      scanning = await scan(app, floor, source, overlay, () => (scanning = null))
      return '光の線が通ったものから鳴ります。もう一度で終わります'
    } catch (error) {
      console.warn(error)
      if (!(error instanceof DOMException)) throw error
      return error.name === 'NotFoundError' ? 'カメラが見つかりません' : source.missing
    } finally {
      asking = false
    }
  }
  for (const source of SOURCES) {
    const running = (): boolean => scanning?.source === source
    app.menu.add('open', {
      label: source.label, note: () => (running() ? `${clock(scanning!.seconds)} · もう一度で終わる` : source.note), run: () => toggle(source),
    })
    if (source.code) app.keys.set(source.code, () => void toggle(source).then((text) => text && app.menu.remark(text), (error: Error) => app.menu.remark(error.message)))
  }
}

/** It burns, because without a fire nothing would pass the comb. */
function grow(workshop: Workshop, name: string): Vessel {
  workshop.begin()
  try {
    const pot = press(workshop, null, { kind: 'sky' }, { planes: [], body: 0, beats: SLOW, profile: [...STRAIGHT] }, name)
    if (!pot) throw new Error('これ以上は置けません')
    workshop.kindle(pot.id, true)
    return pot
  } finally {
    workshop.commit()
  }
}

async function scan(app: App, { scanned }: Floor, source: Source, overlay: HTMLCanvasElement | null, over: () => void): Promise<Scanning> {
  const { workshop, sound, hands } = app
  // Both need the click that led here, so neither waits for the other.
  const sounding = sound.start()
  sounding.catch(() => {})
  const stream = await source.open()
  const track = stream.getVideoTracks()[0]!
  const video = document.createElement('video')
  const close = (): void => {
    track.stop()
    video.srcObject = null
  }
  let pot: Vessel
  try {
    Object.assign(video, { srcObject: stream, muted: true, playsInline: true })
    await Promise.all([video.play(), sounding])
    // Pulled out in the meantime: nobody was listening yet when it said so.
    if (track.readyState === 'ended') throw new Error('カメラが外れました')
    pot = grow(workshop, source.name)
  } catch (error) {
    close()
    throw error
  }
  // Whoever looks into a camera expects a mirror. One that looks down on a desk, or at a screen, is not looked into.
  const { facingMode } = track.getSettings()
  const mirrored = source.code !== undefined && facingMode !== 'environment' && !/desk|デスク/i.test(track.label)

  const isUnused = asItIs(workshop, pot)
  scanned.add(pot)
  sound.ignite(pot.id, true)
  hands.beholdAll()

  /** By its number alone it could be another one: a vessel raised in its place, or one of the piece that has been opened since. */
  const isThere = (): boolean => workshop.vessel(pot.id) === pot

  const since = performance.now()
  const helper = hire()
  const glass = new OffscreenCanvas(ROWS, ROWS)
  const pen = glass.getContext('2d', { willReadFrequently: true })!
  let sight: Sight | null = null
  let wrote = false
  let looked = -Infinity
  let looking = false
  let delay = 0

  async function look(time: number): Promise<void> {
    looking = true
    looked = time
    const shape = clamp(video.videoWidth / video.videoHeight, ...SHAPES)
    const width = Math.round(ROWS * shape)
    // A window that is being watched may be drawn larger at any time.
    const fresh = glass.width !== width || !sight
    if (glass.width !== width) glass.width = width
    pen.globalAlpha = fresh ? 1 : 1 - LINGER
    pen.setTransform(mirrored ? -1 : 1, 0, 0, 1, mirrored ? width : 0, 0)
    pen.imageSmoothingQuality = 'medium'
    pen.drawImage(video, 0, 0, width, ROWS)
    const picture = { data: pen.getImageData(0, 0, width, ROWS).data, width, height: ROWS }
    try {
      const began = performance.now()
      const lines = await helper.ask('lines', { picture, room: COVER * width * ROWS })
      delay = performance.now() - began
      sight = lines && { ...lines, width, height: ROWS }
    } catch {
      // Sent home in the middle of it.
    } finally {
      looking = false
    }
  }

  /** Phase up to which the wall has been written. */
  let written = NaN
  const finder = overlay && createFinder(app, overlay, video, mirrored, track.label)
  const step = (time: number, { vessels }: Runtime): void => {
    if (!isThere()) return void end()
    if (!looking && time - looked > EVERY && video.readyState >= 2) void look(time)
    const wheel = vessels.get(pot.id)
    if (!wheel) return
    const ahead = document.hidden ? HIDDEN : AHEAD
    // Where the wall is twisted, some of it reaches the comb sooner.
    const front = wheel.phase + Math.max(0, wheel.rate) * ahead + Math.abs(pot.twist) / 2
    if (!(Math.abs(front - written) < 0.5)) written = front
    const from = Math.round(written * COLS)
    const n = Math.min(MOST, Math.floor(front * COLS) - from)
    if (n < 1) return
    const columns = columnsOf(sight, from, n)
    wrote ||= columns.some((x) => x > 0)
    workshop.expose(pot.id, from, n, columns)
    written = (from + n) / COLS
  }
  const leave = app.onFrame((_, { time, runtime }) => step(time, runtime))

  let ringing = false
  /**
   * The window that is scanned often hides this page, and then there are no frames. Writing far enough ahead for the
   * one tick a second that is left would make a camera that sees one picture a second.
   */
  const ring = async (): Promise<void> => {
    if (ringing) return
    ringing = true
    try {
      while (document.hidden) {
        step(performance.now() / 1000, sound.runtime())
        if (!scanned.has(pot)) return
        await helper.ask('wait', { seconds: STEP })
      }
    } catch {
      // Sent home in the middle of it.
    } finally {
      ringing = false
    }
  }

  const varnish = app.onPaint(() => {
    const wheel = app.frame.runtime.vessels.get(pot.id)
    if (wheel && !hands.watching) finder?.draw(pot, wheel.phase, sight, delay)
  })
  const unsubscribe = workshop.subscribe(({ kind }) => {
    if (kind === 'reset') end()
  })
  const stay = app.onLeave(() => void end())
  const end = (): string => {
    leave()
    document.removeEventListener('visibilitychange', ring)
    varnish()
    unsubscribe()
    stay()
    helper.dismiss()
    close()
    scanned.delete(pot)
    over()
    // Hands may have been on it as well, and what they put there lately is all there is of it.
    const isEmpty = isThere() && isBare(pot)
    if (isUnused()) workshop.sink(pot.id)
    return wrote && !isEmpty ? '見えたものを刻みました' : '線が見つかりませんでした'
  }
  track.addEventListener('ended', () => app.menu.remark(end()))
  document.addEventListener('visibilitychange', ring)
  // Whoever picks another tab to be scanned is taken there at once.
  void ring()
  return {
    source,
    get seconds() {
      return (performance.now() - since) / 1000
    },
    end,
  }
}
