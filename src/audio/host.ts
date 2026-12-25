import type { ClayId, Runtime, SoundHost, Workshop } from '../core/contract.ts'
import { clamp } from '../core/math.ts'
import { ENGINE_LATENCY } from './engine.ts'
import { type EngineMessage, Scribe } from './messages.ts'
import { blendShots, packShot, stillRuntime } from './snapshot.ts'
import { Stage } from './stage.ts'
import workletUrl from './worklet.ts?worker&url'

/** Reports kept for finding the one that is being heard right now. */
const KEEP = 64

/**
 * The page's side of the sound. Until the first gesture the browser allows no audio, so wheels and fire run here
 * in silence; then the performance is handed to the audio thread in mid-beat.
 */
export function createSoundHost(): SoundHost {
  const stage = new Stage()
  const runtime = stillRuntime()
  const shots: Float64Array[] = []
  let workshop: Workshop | null = null
  let context: AudioContext | null = null
  let node: AudioWorkletNode | null = null
  let starting: Promise<void> | null = null
  let queue: EngineMessage[] = []
  let volume = 1
  let last = performance.now()

  const post = (message: EngineMessage): void => {
    if (node) queue.push(message)
    else mimic(stage, message)
  }
  const scribe = new Scribe(post)

  /** Gestures have to be heard at once; everything else waits for the frame. */
  function flush(): void {
    scribe.flush()
    if (node && queue.length > 0) {
      node.port.postMessage(queue)
      queue = []
    }
  }
  const now = (message: EngineMessage): void => {
    scribe.flush()
    post(message)
    flush()
  }

  async function start(): Promise<void> {
    if (node) {
      if (context!.state !== 'running') await context!.resume()
      return
    }
    starting ??= open()
    try {
      await starting
    } finally {
      starting = null
    }
  }

  async function open(): Promise<void> {
    const audio = new AudioContext({ latencyHint: 'interactive' })
    // Asked for now, while the gesture that allows it is still fresh; loading the module may take longer than that.
    const resumed = audio.resume()
    await audio.audioWorklet.addModule(workletUrl)
    await resumed
    const processor = new AudioWorkletNode(audio, 'guraph', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] })
    processor.port.onmessage = ({ data }: MessageEvent<Float64Array>): void => {
      shots.push(data)
      if (shots.length > KEEP) shots.shift()
    }
    processor.connect(audio.destination)
    context = audio
    node = processor
    if (workshop) scribe.begin(workshop.world)
    post({ kind: 'volume', volume })
    advance()
    post({ kind: 'resume', state: stage.save() })
    flush()
  }

  /** Run the silent clock up to the present. */
  function advance(): void {
    const t = performance.now()
    let dt = clamp((t - last) / 1000, 0, 0.25)
    last = t
    while (dt > 1e-6) {
      const step = Math.min(dt, 1 / 120)
      stage.advance(step)
      dt -= step
    }
    stage.events.length = 0
  }

  /** Context time of the sample that is leaving the loudspeaker at this moment. */
  function heard(audio: AudioContext): number {
    const stamp = audio.getOutputTimestamp()
    const late = ENGINE_LATENCY / audio.sampleRate
    if (stamp.contextTime && stamp.performanceTime)
      return Math.min(audio.currentTime, stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000) - late
    return audio.currentTime - (audio.outputLatency || audio.baseLatency || 0) - late
  }

  function silent(): Runtime {
    advance()
    const shot = packShot(
      stage.time, stage.beat, stage.playing, 0,
      stage.wheels.map((w) => ({
        id: w.id, phase: w.to, rate: w.speed * (stage.bpm / 60) / w.beats, burning: w.burning, glow: w.glow,
        turnsLeft: w.burning && w.ends < Infinity ? (w.ends - stage.beat) / w.beats : NaN, cooling: w.cooling,
        level: 0, low: 0, mid: 0, high: 0, gust: w.gust,
      })),
      stage.sparks.map((s) => ({ link: s.link, t: clamp((stage.beat - s.left) / (stage.links.find((l) => l.id === s.link)?.beats ?? 1), 0, 1) })),
      [],
    )
    return blendShots(shot, shot, 1, runtime)
  }

  return {
    get running() {
      return node !== null && context?.state === 'running'
    },
    get output() {
      return node
    },
    start,
    attach(next) {
      workshop = next
      scribe.begin(next.world)
      next.subscribe((change) => scribe.note(change, next))
      flush()
    },
    runtime() {
      flush()
      if (!context || shots.length === 0) return silent()
      const t = heard(context)
      let i = shots.length - 1
      while (i > 0 && shots[i - 1]![0]! > t) i--
      const b = shots[i]!
      const a = shots[Math.max(0, i - 1)]!
      const span = b[0]! - a[0]!
      // A little past the newest report is a fair guess; far past it means the audio has stalled.
      return blendShots(a, b, span > 0 ? clamp((t - a[0]!) / span, 0, 3) : 1, runtime)
    },
    play: () => now({ kind: 'play' }),
    stop: () => now({ kind: 'stop' }),
    ignite: (id, on) => now({ kind: 'ignite', id, on }),
    hold: (id, held) => now({ kind: 'hold', id, held }),
    scrub: (id, turns) => now({ kind: 'scrub', id, turns }),
    touch: (id, clay: ClayId, v, pressure, finger) => now({ kind: 'touch', id, clay, v, pressure, finger }),
    release: (id, finger) => now({ kind: 'release', id, finger }),
    knock: (id, v, force) => now({ kind: 'knock', id, v, force }),
    ping: (id, force) => now({ kind: 'ping', id, force }),
    setVolume(next) {
      volume = next
      now({ kind: 'volume', volume })
    },
  }
}

/** The few messages that mean something to a stage without sound. */
export function mimic(stage: Stage, m: EngineMessage): void {
  switch (m.kind) {
    case 'reset': return stage.clear()
    case 'world':
      stage.bpm = m.bpm
      stage.seed = m.seed
      return
    case 'pot': return void stage.set(m.id, m.spec.wheel)
    case 'sunk': return stage.remove(m.id)
    case 'link': return stage.link(m.link)
    case 'unlink': return stage.unlink(m.id)
    case 'play': return stage.play()
    case 'stop': return stage.stop()
    case 'ignite': return stage.ignite(m.id, m.on)
    case 'hold': return stage.hold(m.id, m.held)
    case 'scrub': return stage.turn(m.id, m.turns)
  }
}
