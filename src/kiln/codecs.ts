import { RATE } from './length.ts'
import type { AudioTrack, VideoTrack } from './mp4.ts'

export interface Pictures {
  codec: VideoTrack['codec']
  config: VideoEncoderConfig
}

export interface Sounds {
  codec: AudioTrack['codec']
  config: AudioEncoderConfig
  perPacket: number
}

/** H.264 levels by macroblocks per picture and per second. A stream that claims less than it needs is refused by phones. */
function level(width: number, height: number, fps: number): string {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16)
  if (blocks <= 8704 && blocks * fps <= 522_240) return '2a'
  return blocks * fps <= 983_040 ? '33' : '34'
}

/** What every phone and every editor opens comes first; the rest is for browsers that lack it. */
export async function choosePictures(
  width: number, height: number, fps: number, bitrate: number, only?: VideoTrack['codec'],
): Promise<Pictures | null> {
  const large = width * height > 2_300_000
  const candidates: [VideoTrack['codec'], string, HardwareAcceleration][] = [
    ['avc1', `avc1.6400${level(width, height, fps)}`, 'prefer-hardware'],
    ['avc1', `avc1.6400${level(width, height, fps)}`, 'no-preference'],
    ['vp09', large ? 'vp09.00.51.08' : 'vp09.00.41.08', 'no-preference'],
    ['av01', large ? 'av01.0.13M.08' : 'av01.0.09M.08', 'no-preference'],
  ]
  for (const [codec, name, hardwareAcceleration] of candidates) {
    if (only && codec !== only) continue
    const config: VideoEncoderConfig = {
      codec: name, width, height, framerate: fps, bitrate, bitrateMode: 'variable', latencyMode: 'quality', hardwareAcceleration,
      ...(codec === 'avc1' ? { avc: { format: 'avc' } } : {}),
    }
    if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return { codec, config }
  }
  return null
}

export async function chooseSounds(): Promise<Sounds | null> {
  const candidates: [AudioTrack['codec'], string, number, number][] = [['mp4a', 'mp4a.40.2', 1024, 320_000], ['mp4a', 'mp4a.40.2', 1024, 192_000], ['Opus', 'opus', 960, 256_000]]
  for (const [codec, name, perPacket, bitrate] of candidates) {
    const config: AudioEncoderConfig = { codec: name, sampleRate: RATE, numberOfChannels: 2, bitrate }
    if ((await AudioEncoder.isConfigSupported(config).catch(() => null))?.supported) return { codec, config, perPacket }
  }
  return null
}

/** Names WebCodecs uses for colours, as the numbers a file uses for them. */
const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 }
const TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 }
const MATRIX: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 }

export function colorOf(space: VideoColorSpaceInit | undefined): VideoTrack['color'] {
  return {
    primaries: PRIMARIES[space?.primaries ?? ''] ?? 1, transfer: TRANSFER[space?.transfer ?? ''] ?? 1,
    matrix: MATRIX[space?.matrix ?? ''] ?? 1, full: space?.fullRange ?? false,
  }
}

/** VP9 and AV1 streams describe themselves, so encoders hand out no record; a file has to have one all the same. */
export function recordOf(track: VideoTrack, codec: string, first: Uint8Array): Uint8Array {
  const color = track.color!
  const [, profile = 0, level = 0, depth = 8] = codec.split('.').map((x) => Number.parseInt(x, 10))
  if (track.codec === 'vp09')
    return Uint8Array.of(profile, level, (depth << 4) | (1 << 1) | (color.full ? 1 : 0), color.primaries, color.transfer, color.matrix, 0, 0)
  // 4:2:0 with eight or ten bits, followed by the sequence header the stream begins with.
  return Uint8Array.of(0x81, (profile << 5) | level, (depth > 8 ? 0x40 : 0) | 0x0c, 0, ...sequenceHeader(first))
}

function sequenceHeader(unit: Uint8Array): Uint8Array {
  for (let at = 0; at < unit.length;) {
    const head = unit[at]!
    const extended = (head >> 2) & 1
    if (!(head & 2)) return new Uint8Array(0)
    let size = 0
    let i = at + 1 + extended
    for (let shift = 0; ; shift += 7) {
      const byte = unit[i++]!
      size |= (byte & 127) << shift
      if (byte < 128) break
    }
    if (((head >> 3) & 15) === 1) return unit.subarray(at, i + size)
    at = i + size
  }
  return new Uint8Array(0)
}

export const bytesOf = (source: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice() : new Uint8Array(source).slice()

export const copied = (chunk: EncodedVideoChunk | EncodedAudioChunk): Uint8Array => {
  const bytes = new Uint8Array(chunk.byteLength)
  chunk.copyTo(bytes)
  return bytes
}

/** One stretch of stereo as an encoder wants it. */
export function audioData(left: Float32Array, right: Float32Array, at: number): AudioData {
  const data = new Float32Array(left.length * 2)
  data.set(left)
  data.set(right, left.length)
  return new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: left.length, numberOfChannels: 2, timestamp: Math.round((at / RATE) * 1e6), data })
}

const measured = new Map<string, Promise<number>>()

/**
 * Samples a decoder hands out before the sound begins. Every AAC encoder has its own number (Apple 2112, others 1024
 * or 2048) and none of them says so; a film that took one for granted would be late by up to three pictures.
 */
export function skipOf({ codec, config }: Sounds): Promise<number> {
  const key = JSON.stringify(config)
  let known = measured.get(key)
  if (!known) measured.set(key, (known = measureSkip(codec, config)))
  return known
}

async function measureSkip(codec: AudioTrack['codec'], config: AudioEncoderConfig): Promise<number> {
  const n = RATE / 2
  const at = 9000
  const burst = 1500
  const sound = new Float32Array(n)
  let dice = 1
  for (let i = 0; i < burst; i++) {
    dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0
    sound[at + i] = 0.5 * Math.sin((Math.PI * i) / burst) * (dice / 2 ** 31 - 1)
  }
  const packets: EncodedAudioChunk[] = []
  let heard: AudioDecoderConfig | undefined
  let failure: unknown = null
  const error = (e: unknown): void => void (failure = e)
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      packets.push(chunk)
      heard = meta?.decoderConfig ?? heard
    },
    error,
  })
  encoder.configure(config)
  const data = audioData(sound, sound, 0)
  encoder.encode(data)
  data.close()
  await encoder.flush()
  encoder.close()
  if (failure || !heard) throw failure ?? new Error('音を符号化できませんでした')
  // Opus says it in its head, and its decoders drop it by themselves.
  if (codec === 'Opus') return heard.description ? new DataView(bytesOf(heard.description).buffer).getUint16(10, true) : 312

  const back: Float32Array[] = []
  const decoder = new AudioDecoder({
    output(a) {
      const plane = new Float32Array(a.numberOfFrames)
      a.copyTo(plane, { planeIndex: 0, format: 'f32-planar' })
      back.push(plane)
      a.close()
    },
    error,
  })
  decoder.configure(heard)
  for (const p of packets) decoder.decode(p)
  await decoder.flush()
  decoder.close()
  if (failure) throw failure
  const decoded = new Float32Array(back.reduce((sum, b) => sum + b.length, 0))
  let end = 0
  for (const b of back) {
    decoded.set(b, end)
    end += b.length
  }
  let best = 0
  let most = 0
  for (let lag = -1024; lag < 6000; lag++) {
    let sum = 0
    for (let i = 0; i < burst; i++) sum += sound[at + i]! * (decoded[at + i + lag] ?? 0)
    if (sum > most) {
      most = sum
      best = lag
    }
  }
  return Math.max(0, best)
}
