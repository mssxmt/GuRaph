import { BLOCK, ENGINE_LATENCY, Engine, type EngineEvent } from '../audio/engine.ts'
import { mirror } from '../audio/messages.ts'
import { blendShots, packShot, stillRuntime } from '../audio/snapshot.ts'
import type { World } from '../core/contract.ts'
import { type Length, RATE } from './length.ts'

/** Seconds over which whatever still rings at the very end is let go. */
const FADE = 1.2
/**
 * Seconds the engine runs before the first beat. Everything in it starts at zero and first has to find its level;
 * heard, that is a thud at the head of every file and a first stroke that has lost its edge.
 */
const WARM_UP = 0.4

export interface Passage {
  left: Float32Array<ArrayBuffer>
  right: Float32Array<ArrayBuffer>
  /** One per film frame that begins in this passage. */
  shots: Float64Array<ArrayBuffer>[]
}

/**
 * Plays a piece from beginning to end as fast as it can be computed. Sound and pictures come out of the same steps of the
 * same engine, so there is nothing that could drift apart.
 */
export class Performer {
  readonly samples: number
  readonly events: EngineEvent[] = []
  private readonly engine = new Engine(RATE)
  /** Beat before which the fire has to be put out by hand. */
  private readonly curfew: number
  private readonly fps: number
  private readonly bufferL = new Float32Array(BLOCK)
  private readonly bufferR = new Float32Array(BLOCK)
  private readonly runtime = stillRuntime()
  private readonly shots: Float64Array<ArrayBuffer>[] = []
  private readAt = BLOCK
  private steps = 0
  private frames = 0
  private before: Float64Array | null = null
  private made = 0

  /** Without a frame rate there is only sound. `arrange` may change the engine before the first beat. */
  constructor(world: World, length: Length, fps = 0, arrange?: (engine: Engine) => void) {
    this.samples = Math.round(length.seconds * RATE)
    this.curfew = length.ending === 'out' ? Infinity : length.beats
    this.fps = fps
    for (const m of mirror(world)) this.engine.post(m)
    arrange?.(this.engine)
    const { bufferL, bufferR } = this
    for (let t = 0; t < WARM_UP; t += BLOCK / RATE) this.engine.process(bufferL, bufferR)
    this.engine.drain()
    this.engine.post({ kind: 'play' })
    for (let skipped = 0; skipped < ENGINE_LATENCY; skipped++) this.next()
  }

  /** The next so many samples, fewer at the end. */
  play(samples: number): Passage {
    const n = Math.min(samples, this.samples - this.made)
    const left = new Float32Array(n)
    const right = new Float32Array(n)
    const fade = FADE * RATE
    for (let i = 0; i < n; i++) {
      const at = this.next()
      const rest = this.samples - this.made - i
      const gain = rest < fade ? 0.5 - 0.5 * Math.cos((Math.PI * (rest - 1)) / fade) : 1
      left[i] = this.bufferL[at]! * gain
      right[i] = this.bufferR[at]! * gain
    }
    this.made += n
    this.events.push(...this.engine.drain())
    const due = this.fps ? Math.ceil((this.made * this.fps) / RATE - 1e-6) - (this.frames - this.shots.length) : 0
    return { left, right, shots: this.shots.splice(0, Math.max(0, due)) }
  }

  private next(): number {
    if (this.readAt === BLOCK) {
      this.step()
      this.readAt = 0
    }
    return this.readAt++
  }

  private step(): void {
    const { engine, fps } = this
    const { stage } = engine
    // One block early rather than one sample late: the downbeat that follows does not belong to the piece any more.
    if (stage.beat + ((stage.bpm / 60) * BLOCK) / RATE >= this.curfew - 1e-6 && stage.playing) engine.post({ kind: 'stop' })
    engine.process(this.bufferL, this.bufferR)
    this.steps++
    if (!fps) return
    // Position of the next picture, in steps. Half a frame in, so that it is never off by more than half a frame.
    const wanted = (): number => (((this.frames + 0.5) / fps) * RATE) / BLOCK
    const now = (): Float64Array => engine.snapshot((this.steps * BLOCK) / RATE)
    while (wanted() <= this.steps && this.frames < Math.round((this.samples / RATE) * fps)) {
      const after = now()
      const t = this.before ? wanted() - (this.steps - 1) : 1
      this.shots.push(this.freeze(this.before ?? after, after, t))
      this.frames++
    }
    this.before = wanted() <= this.steps + 1 ? now() : null
  }

  private freeze(a: Float64Array, b: Float64Array, t: number): Float64Array<ArrayBuffer> {
    const r = blendShots(a, b, t, this.runtime)
    const pots = [...r.vessels].map(([id, v]) => ({ id, ...v }))
    const streams = [...r.streams].map(([link, level]) => ({ link, level }))
    return packShot(r.time, r.beat, r.playing, r.level, pots, r.embers, streams) as Float64Array<ArrayBuffer>
  }
}
