import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Mp4Writer, type VideoTrack } from '../../src/kiln/mp4.ts'
import { BlobSink } from '../../src/kiln/sink.ts'

const hasFfmpeg = spawnSync('ffprobe', ['-version']).status === 0

interface Packet { stream_index: number; pts: string; dts: string; size: string; pos: string; flags: string }

/** Takes the streams out of a file that somebody else has packed, and packs them again. */
async function repack(source: string, target: string, over: { room?: number; title?: string } = {}): Promise<Uint8Array> {
  const bytes = readFileSync(source)
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_packets', '-show_streams', '-of', 'json', source], { maxBuffer: 1 << 28 }).toString()) as {
    packets: Packet[]; streams: { width: number; height: number; time_base: string; codec_name: string; bit_rate: string }[]
  }
  const record = (name: string): Uint8Array => {
    const at = bytes.indexOf(name, 0, 'latin1')
    return bytes.subarray(at + 4, at - 4 + bytes.readUInt32BE(at - 4))
  }
  const [video] = probe.streams
  const of = (stream: number): Packet[] => probe.packets.filter((p) => p.stream_index === stream).sort((a, b) => Number(a.dts) - Number(b.dts))
  const pictures = of(0)
  const step = Number(pictures[1]!.dts) - Number(pictures[0]!.dts)
  const first = Math.min(...pictures.map((p) => Number(p.pts)))
  const data = (p: Packet): Uint8Array => bytes.subarray(Number(p.pos), Number(p.pos) + Number(p.size))
  const track: VideoTrack = {
    codec: 'avc1', config: record('avcC'), width: video!.width, height: video!.height, fps: 60, color: { primaries: 1, transfer: 13, matrix: 1, full: false },
  }
  const sink = new BlobSink()
  const writer = new Mp4Writer(sink, {
    title: over.title, video: track, seconds: pictures.length / 60, frames: over.room ?? pictures.length,
    audio: { codec: 'mp4a', config: Uint8Array.of(0x11, 0x90), rate: 48000, channels: 2, bitrate: 128000, perPacket: 1024, skip: 1024 },
  })
  await writer.begin()
  const sounds = of(1)
  // The encoders of a browser hand out their packets in no particular order between the two tracks.
  for (let i = 0; i < Math.max(pictures.length, sounds.length); i++) {
    if (sounds[i]) await writer.sound(data(sounds[i]!))
    const p = pictures[i]
    if (p) await writer.picture(data(p), (Number(p.pts) - first) / step, p.flags.startsWith('K'))
  }
  await writer.end()
  const file = new Uint8Array(await sink.blob('video/mp4').arrayBuffer())
  writeFileSync(target, file)
  return file
}

const probe = (file: string): { streams: Record<string, string>[]; format: { duration: string; tags?: Record<string, string> } } =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_streams', '-show_format', '-of', 'json', file]).toString())
const frames = (file: string, stream: string): string =>
  execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', `0:${stream}`, '-f', 'framemd5', '-'], { maxBuffer: 1 << 28 }).toString()
    .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').slice(1).join(',').replace(/\s+/g, ' ')).join('\n')

/** Names and sizes of the boxes at the top level. */
function outline(file: Uint8Array): { name: string; at: number; length: number }[] {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const out: { name: string; at: number; length: number }[] = []
  for (let at = 0; at < file.length;) {
    const short = v.getUint32(at)
    const length = short === 1 ? Number(v.getBigUint64(at + 8)) : short
    out.push({ name: String.fromCharCode(...file.subarray(at + 4, at + 8)), at, length })
    at += length
  }
  return out
}

describe.runIf(hasFfmpeg)('a film packed by hand', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'kiln-'))
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60:d=3.2', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=3.2',
      '-c:v', 'libx264', '-bf', '3', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-shortest', join(dir, 'theirs.mp4')])
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('is read back picture by picture and sample by sample, though the pictures are not decoded in the order they are shown', async () => {
    await repack(join(dir, 'theirs.mp4'), join(dir, 'ours.mp4'))
    expect(frames(join(dir, 'ours.mp4'), 'v')).toBe(frames(join(dir, 'theirs.mp4'), 'v'))
    const sound = (f: string): Int16Array => new Int16Array(new Uint8Array(
      execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, f), '-map', '0:a', '-f', 's16le', '-'], { maxBuffer: 1 << 28 })).buffer)
    const ours = sound('ours.mp4')
    const theirs = sound('theirs.mp4')
    const n = Math.min(ours.length, theirs.length)
    expect(n).toBeGreaterThan(3 * 48000 * 2)
    expect(ours.subarray(0, n)).toEqual(theirs.subarray(0, n))
  })

  test('has both tracks begin at zero and end together', async () => {
    await repack(join(dir, 'theirs.mp4'), join(dir, 'ours.mp4'), { title: '薄氷' })
    const { streams, format } = probe(join(dir, 'ours.mp4'))
    const [video, audio] = streams as [Record<string, string>, Record<string, string>]
    expect(video).toMatchObject({ codec_name: 'h264', width: 320, height: 180, r_frame_rate: '60/1', nb_read_packets: '192', color_transfer: 'iec61966-2-1', color_range: 'tv' })
    expect(audio).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 })
    expect(Number(video.start_time)).toBe(0)
    expect(Number(audio.start_time)).toBe(0)
    expect(Math.abs(Number(video.duration) - Number(audio.duration))).toBeLessThan(1 / 60)
    expect(Number(format.duration)).toBeCloseTo(3.2, 3)
    expect(format.tags).toMatchObject({ title: '薄氷' })
  })

  test('has its index in front of the pictures, so that it plays while it is still being fetched', async () => {
    const file = await repack(join(dir, 'theirs.mp4'), join(dir, 'ours.mp4'))
    const boxes = outline(file)
    expect(boxes.map((b) => b.name)).toEqual(['ftyp', 'moov', 'free', 'mdat'])
    expect(boxes.at(-1)!.at + boxes.at(-1)!.length).toBe(file.length)
  })

  test('is still valid when it got far longer than was planned', async () => {
    // A negative number eats up the reserve that is always there.
    const file = await repack(join(dir, 'theirs.mp4'), join(dir, 'ours.mp4'), { room: -600 })
    expect(outline(file).map((b) => b.name)).toEqual(['ftyp', 'free', 'mdat', 'moov'])
    expect(frames(join(dir, 'ours.mp4'), 'v')).toBe(frames(join(dir, 'theirs.mp4'), 'v'))
  })

  test('is accepted without a complaint', async () => {
    await repack(join(dir, 'theirs.mp4'), join(dir, 'ours.mp4'))
    const { stderr } = spawnSync('ffmpeg', ['-v', 'warning', '-i', join(dir, 'ours.mp4'), '-f', 'null', '-'])
    expect(stderr.toString()).toBe('')
  })
})

test('a file without a disk under it comes back as it was written, corrections included', async () => {
  const sink = new BlobSink()
  const big = new Uint8Array(9 * 2 ** 20).map((_, i) => i * 7)
  await sink.append(big.subarray(0, 5))
  await sink.append(big.subarray(5))
  await sink.patch(3, Uint8Array.of(1, 2, 3))
  const back = new Uint8Array(await sink.blob('video/mp4').arrayBuffer())
  expect(back.length).toBe(big.length)
  expect([...back.subarray(0, 8)]).toEqual([0, 7, 14, 1, 2, 3, 42, 49])
  expect(back.subarray(6)).toEqual(big.subarray(6))
})
