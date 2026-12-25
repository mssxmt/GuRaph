import { Engine } from './engine.ts'
import type { EngineMessage } from './messages.ts'

/** The parts of AudioWorkletGlobalScope used here; TypeScript's DOM library does not describe them. */
declare const sampleRate: number
declare const currentTime: number
declare function registerProcessor(name: string, processor: new () => WorkletBase): void
declare class WorkletBase {
  readonly port: MessagePort
}
declare const AudioWorkletProcessor: typeof WorkletBase

/** Quanta between two reports to the page: about 90 a second, enough for any screen once interpolated. */
const REPORT = 4
/** Quanta between two full accounts of the performance, from which another processor could carry on. */
const ACCOUNT = 256

class GuraphProcessor extends AudioWorkletProcessor {
  private readonly engine = new Engine(sampleRate)
  private quantum = 0

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<EngineMessage[]>): void => {
      for (const message of data) this.engine.post(message)
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]
    const left = out?.[0]
    if (!left) return true
    this.engine.process(left, out[1] ?? left)
    if (++this.quantum % REPORT === 0) {
      const shot = this.engine.snapshot(currentTime + left.length / sampleRate)
      this.engine.drain()
      this.port.postMessage(shot, [shot.buffer])
      if (this.quantum % ACCOUNT === 0) this.port.postMessage(this.engine.stage.save())
    }
    return true
  }
}
registerProcessor('guraph', GuraphProcessor)
