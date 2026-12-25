import type { World } from '../core/contract.ts'
import { ENGINE_LATENCY, Engine, type EngineEvent } from './engine.ts'
import { mirror } from './messages.ts'

export interface Recording {
  left: Float32Array
  right: Float32Array
  events: EngineEvent[]
  sampleRate: number
}

/** Play a world from its beginning without a sound card. The same world always gives the same samples. */
export function renderWorld(world: World, seconds: number, sampleRate = 48000): Recording {
  const engine = new Engine(sampleRate)
  for (const m of mirror(world)) engine.post(m)
  engine.post({ kind: 'play' })
  const ahead = new Float32Array(ENGINE_LATENCY)
  engine.process(ahead, new Float32Array(ENGINE_LATENCY))
  const n = Math.round(seconds * sampleRate)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  engine.process(left, right)
  return { left, right, events: engine.drain(), sampleRate }
}
