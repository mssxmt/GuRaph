import workletUrl from './microphone-worklet.ts?worker&url'
import type { Tapped } from './microphone-worklet.ts'

/** `at` is when the last of the samples was in the air, in seconds on the clock of `performance.now()`. */
export type Listener = (samples: Float32Array, at: number, rate: number) => void

/** Not in TypeScript's library: only Chrome has it for sound. */
declare global {
  var MediaStreamTrackProcessor: (new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => { readable: ReadableStream<AudioData> }) | undefined
}

/** Seconds a microphone is late by when the browser does not say. */
const USUALLY = 0.02

/** What the vessels sound is taken out again; breath is not, although it is exactly what a telephone would want to be rid of. */
export async function askForMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } })
}

/** Hands over what it hears, `chunk` samples at a time. Returns how to stop that; the microphone itself stays open. */
export async function listenTo(stream: MediaStream, audio: AudioContext, chunk: number, hear: Listener): Promise<() => void> {
  const track = stream.getAudioTracks()[0]!
  // Every piece of sound comes with the moment it was captured, the way through the hardware already taken off.
  const Processor = globalThis.MediaStreamTrackProcessor
  if (Processor) return read(track, new Processor({ track, maxBufferSize: 100 }).readable, chunk, hear)
  return tap(track, stream, audio, chunk, hear)
}

const now = (): number => performance.now() / 1000
const lateness = (track: MediaStreamTrack): number => (track.getSettings() as { latency?: number }).latency || USUALLY

function read(track: MediaStreamTrack, sounds: ReadableStream<AudioData>, size: number, hear: Listener): () => void {
  const reader = sounds.getReader()
  const chunk = new Float32Array(size)
  let filled = 0
  const work = async (): Promise<void> => {
    for (;;) {
      const { value: sound } = await reader.read()
      if (!sound) return
      const { sampleRate: rate, numberOfFrames: n, timestamp } = sound
      const block = new Float32Array(n)
      sound.copyTo(block, { planeIndex: 0, format: 'f32-planar' })
      sound.close()
      // Older versions counted from when the machine was switched on.
      const late = now() - timestamp / 1e6
      const from = late >= 0 && late < 1 ? timestamp / 1e6 : now() - n / rate - lateness(track)
      for (let i = 0; i < n; ) {
        const part = Math.min(size - filled, n - i)
        chunk.set(block.subarray(i, i + part), filled)
        filled += part
        i += part
        if (filled < size) continue
        hear(chunk, from + i / rate, rate)
        filled = 0
      }
    }
  }
  work().catch(console.warn)
  return () => void reader.cancel().catch(() => {})
}

async function tap(track: MediaStreamTrack, stream: MediaStream, audio: AudioContext, size: number, hear: Listener): Promise<() => void> {
  await audio.audioWorklet.addModule(workletUrl)
  const source = audio.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(audio, 'guraph-tap', { processorOptions: { chunk: size } })
  // The clock of the context moves on in leaps. It is furthest ahead right after one, and that is when the sound came in.
  let between = Infinity
  node.port.onmessage = ({ data: { samples, at } }: MessageEvent<Tapped>): void => {
    between = Math.min(between + 1e-5, now() - audio.currentTime)
    hear(samples, at + between - lateness(track), audio.sampleRate)
  }
  source.connect(node)
  // It stays silent, but what leads nowhere is not computed everywhere.
  node.connect(audio.destination)
  return () => {
    node.port.postMessage('over')
    source.disconnect()
    node.disconnect()
  }
}
