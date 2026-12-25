/** The parts of AudioWorkletGlobalScope used here; TypeScript's DOM library does not describe them. */
declare const currentTime: number
declare const sampleRate: number
declare function registerProcessor(name: string, processor: new (options: { processorOptions: { chunk: number } }) => WorkletBase): void
declare class WorkletBase {
  readonly port: MessagePort
}
declare const AudioWorkletProcessor: typeof WorkletBase

/** What the page gets: samples, and the context time right after the last of them. */
export interface Tapped {
  samples: Float32Array
  at: number
}

class Tap extends AudioWorkletProcessor {
  private readonly size: number
  private chunk: Float32Array
  private filled = 0
  private over = false

  constructor({ processorOptions }: { processorOptions: { chunk: number } }) {
    super()
    this.size = processorOptions.chunk
    this.chunk = new Float32Array(this.size)
    this.port.onmessage = () => void (this.over = true)
  }

  process([input]: Float32Array[][]): boolean {
    const sound = input?.[0]
    for (let i = 0; sound && i < sound.length; ) {
      const n = Math.min(this.size - this.filled, sound.length - i)
      this.chunk.set(sound.subarray(i, i + n), this.filled)
      this.filled += n
      i += n
      if (this.filled < this.size) continue
      this.port.postMessage({ samples: this.chunk, at: currentTime + i / sampleRate } satisfies Tapped, [this.chunk.buffer])
      this.chunk = new Float32Array(this.size)
      this.filled = 0
    }
    return !this.over
  }
}
registerProcessor('guraph-tap', Tap)
