import type { App } from '../app/app.ts'
import { COMB_ANGLE, type Contact, type Vessel } from '../core/contract.ts'
import { type Breath, CHUNK, Stylus, Throat } from './engrave-voice.ts'
import { press } from './engrave.ts'
import { clock } from './length.ts'
import { askForMicrophone, listenTo } from './microphone.ts'

/** Seconds of silence after which what was sung becomes one step of undo. One evening in a single step could only be kept or lost. */
const BREATHER = 1.2
/** Seconds for which it is remembered how the wheel stood. What arrives from the microphone is a tenth of that old. */
const MEMORY = 1
/** A vessel raised to be sung into: long enough for a line of a song. */
const ROUND = 8

interface Singing {
  readonly seconds: number
  /** Returns what there is to say about it. */
  end(): string
}

/** The same line begins and ends it, so that both hands are free while singing. */
export function plugVoice(app: App): void {
  let touched: number | null = null
  app.onFrame(() => void (touched = app.touching ?? touched))

  let singing: Singing | null = null
  let asking = false
  const toggle = async (): Promise<string | void> => {
    if (singing) return singing.end()
    if (asking) return
    asking = true
    try {
      singing = await sing(app, () => touched, () => (singing = null))
      return '歌ってください。もう一度で終わります'
    } catch (error) {
      console.warn(error)
      return error instanceof DOMException && error.name === 'NotFoundError' ? 'マイクが見つかりません' : 'マイクが使えないので、声は刻めません'
    } finally {
      asking = false
    }
  }
  app.menu.add('open', { label: '声を刻む', note: () => (singing ? `${clock(singing.seconds)} · もう一度で終わる` : 'U  マイク'), run: toggle })
  app.keys.set('KeyU', () => void toggle().then((text) => text && app.menu.remark(text)))
}

async function sing(app: App, touched: () => number | null, over: () => void): Promise<Singing> {
  const { workshop, sound, contacts } = app
  // Both need the click that led here, so neither waits for the other.
  const sounding = sound.start()
  sounding.catch(() => {})
  const stream = await askForMicrophone()
  const track = stream.getAudioTracks()[0]!

  let throat: Throat | null = null
  let heard: { breath: Breath | null; at: number; seconds: number }[] = []
  let deafen: () => void
  try {
    await sounding
    deafen = await listenTo(stream, sound.output!.context as AudioContext, CHUNK, (samples, at, rate) => {
      throat ??= new Throat(rate)
      heard.push({ breath: throat.hear(samples), at: at - throat.late, seconds: CHUNK / rate })
    })
  } catch (error) {
    track.stop()
    throw error
  }

  const since = performance.now()
  const finger: Contact = { vessel: 0, angle: COMB_ANGLE, v: 0.4, radius: 0.1, pressure: 0, element: 'wind', by: '声' }
  let stylus: Stylus | null = null
  let turns: { at: number; phase: number }[] = []
  let wrote = false
  /** A vessel that is only there to be sung into. */
  let raised: number | null = null
  /** The step of undo that is under way, and how it stands. */
  let step: { sung: boolean; quiet: number } | null = null
  const begin = (): void => {
    if (step) return
    workshop.begin()
    step = { sung: false, quiet: 0 }
  }
  const commit = (): void => {
    if (step) workshop.commit()
    step = null
  }

  /** The vessel touched last, or else the one in the middle of the picture: those that burn come first. */
  function listener(): Vessel | null {
    const { camera: { target: [x, , z] }, frame: { runtime } } = app
    const away = (v: Vessel): number => Math.hypot(v.x - x, v.z - z) + (runtime.vessels.get(v.id)?.burning ? 0 : 100)
    const near = workshop.vessel(touched() ?? -1) ?? workshop.vessel(finger.vessel) ?? workshop.world.vessels.toSorted((a, b) => away(a) - away(b))[0]
    if (near || raised !== null) return near ?? null
    begin()
    const pot = press(workshop, null, { kind: 'sky' }, { planes: [], body: 1, beats: ROUND }, '声')
    raised = pot?.id ?? null
    return pot
  }
  const settle = (): void => {
    stylus?.lift()
    wrote ||= stylus?.wrote ?? false
  }
  /** Where the wheel stood at a moment of the last second. A hand may have held it since, or turned it back. */
  function stood(at: number): number | null {
    const i = turns.findLastIndex((t) => t.at <= at)
    const [a, b] = [turns[i], turns[i + 1]]
    // Given other beats, a wheel is somewhere else at once and was never in between.
    return a && b && Math.abs(b.phase - a.phase) < 0.5 ? a.phase + ((b.phase - a.phase) * (at - a.at)) / (b.at - a.at) : null
  }

  const leave = app.onFrame((_, { time, runtime }) => {
    const pot = listener()
    if (!pot) return void end()
    if (pot.id !== finger.vessel || !stylus) {
      settle()
      stylus = new Stylus(workshop, pot.id)
      turns = []
      Object.assign(finger, { vessel: pot.id, radius: 0.05 * pot.height })
    }
    const wheel = runtime.vessels.get(pot.id)
    // It was raised a moment ago, and the audio thread has not told about it yet.
    if (!wheel) return
    turns.push({ at: time, phase: wheel.phase })
    if (turns.length > 2 && turns[1]!.at < time - MEMORY) turns.shift()

    const moments = heard
    heard = []
    for (const { breath, at, seconds } of moments) {
      if (breath) {
        begin()
        // Whoever is sung to begins to burn. Without that nothing would ever come back.
        if (!step!.sung && !wheel.burning) {
          workshop.kindle(pot.id, true)
          sound.ignite(pot.id, true)
        }
        Object.assign(step!, { sung: true, quiet: 0 })
      } else if (step?.sung && (step.quiet += seconds) > BREATHER) commit()
      const mark = stylus.write(breath, stood(at) ?? wheel.phase + wheel.rate * (at - time), seconds)
      Object.assign(finger, mark ? { v: mark.v, pressure: mark.high, clay: mark.clay } : { pressure: 0 })
    }
  })
  const unsubscribe = workshop.subscribe(({ kind }) => {
    if (kind !== 'reset') return
    // Another piece lies on the floor, and its vessels have the same numbers. Nothing of this may reach them.
    stylus = step = raised = null
    end()
  })
  const end = (): string => {
    leave()
    unsubscribe()
    deafen()
    track.stop()
    contacts.splice(contacts.indexOf(finger), 1)
    settle()
    // Nobody sang, so nothing was ever there.
    if (!wrote && raised !== null) workshop.sink(raised)
    commit()
    over()
    return wrote ? '声を刻みました' : '声が聞こえませんでした'
  }
  track.addEventListener('ended', () => app.menu.remark(`マイクが外れました。${end()}`))
  contacts.push(finger)
  return {
    get seconds() {
      return (performance.now() - since) / 1000
    },
    end,
  }
}
