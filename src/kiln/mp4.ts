import type { Sink } from './sink.ts'

/** What a decoder needs to know about the pictures. `config` is the codec's own record: avcC, hvcC, vpcC or av1C. */
export interface VideoTrack {
  codec: 'avc1' | 'hvc1' | 'vp09' | 'av01'
  config: Uint8Array
  width: number
  height: number
  fps: number
  /** ITU-T H.273 code points. Left out, players guess, and dark tones are what they guess wrong. */
  color?: { primaries: number; transfer: number; matrix: number; full: boolean }
}

export interface AudioTrack {
  codec: 'mp4a' | 'Opus'
  /** AudioSpecificConfig, or an OpusHead. */
  config: Uint8Array
  rate: number
  channels: number
  bitrate: number
  /** Samples in every packet. */
  perPacket: number
  /** Samples the decoder hands out before the first real one. */
  skip: number
}

export interface Movie {
  title?: string
  video: VideoTrack
  audio: AudioTrack | null
  /** Seconds. Sound that is still in the last packet beyond this is not played. */
  seconds: number
  /** Expected number of pictures: decides how much room is kept for the index at the head of the file. */
  frames: number
}

/** Time scale of the film as a whole and of its sound. */
const SCALE = 48000
/** Ticks per picture: enough to express any reordering in whole numbers. */
const TICKS = 256
/** Seconds of one track before the other has its turn. */
const TURN = 0.5

const MATRIX = Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 0, 0, 0)

interface Shelf {
  sizes: number[]
  /** Where each chunk begins in the file, and how many packets it holds. */
  chunks: { at: number; count: number }[]
  waiting: Uint8Array[]
}
const shelf = (): Shelf => ({ sizes: [], chunks: [], waiting: [] })

/**
 * Writes an MP4 while it is being made: packets go straight to the sink, and the index is put into a gap that was left
 * for it at the head, so that the film starts to play before it has been downloaded. Fragments were rejected: editing
 * programs and some players show no length for them.
 */
export class Mp4Writer {
  private readonly sink: Sink
  private readonly movie: Movie
  private readonly video = shelf()
  private readonly audio = shelf()
  /** Position on the screen of every picture, in the order of decoding. */
  private readonly places: number[] = []
  private readonly keys: number[] = []
  private readonly gap: number
  private readonly head: number
  private at = 0

  constructor(sink: Sink, movie: Movie) {
    this.sink = sink
    this.movie = movie
    const packets = movie.audio ? (movie.seconds * movie.audio.rate) / movie.audio.perPacket : 0
    this.gap = 8192 + 12 * movie.frames + 4 * Math.ceil(packets) + 40 * Math.ceil(movie.seconds / TURN)
    this.head = ftyp(movie.video.codec).length + this.gap
  }

  async begin(): Promise<void> {
    await this.append(ftyp(this.movie.video.codec), box('free', new Uint8Array(this.gap - 8)), mdat(0))
  }

  /** In the order of decoding. `place` is the number of the picture on the screen. */
  async picture(bytes: Uint8Array, place: number, key: boolean): Promise<void> {
    this.places.push(place)
    if (key) this.keys.push(this.places.length)
    this.video.waiting.push(bytes)
    await this.settle(false)
  }

  async sound(bytes: Uint8Array): Promise<void> {
    this.audio.waiting.push(bytes)
    await this.settle(false)
  }

  async end(): Promise<void> {
    await this.settle(true)
    const { sink, head } = this
    await sink.patch(head, mdat(this.at - head))
    const moov = this.index()
    if (moov.length + 8 <= this.gap) await sink.patch(head - this.gap, join(moov, box('free', new Uint8Array(this.gap - moov.length - 8))))
    // More packets than anybody expected: the index goes to the end, where it is just as valid.
    else await this.append(moov)
  }

  /** Lays down chunks in turns, so that a player never has to look for sound and picture in different places. */
  private async settle(all: boolean): Promise<void> {
    const { video, audio, movie } = this
    const pictures = Math.max(1, Math.round(movie.video.fps * TURN))
    const packets = movie.audio ? Math.max(1, Math.round((movie.audio.rate * TURN) / movie.audio.perPacket)) : 0
    while (all ? video.waiting.length + audio.waiting.length > 0 : video.waiting.length >= pictures && audio.waiting.length >= packets) {
      await this.lay(video, pictures)
      await this.lay(audio, packets)
    }
  }

  private async lay(track: Shelf, most: number): Promise<void> {
    const parts = track.waiting.splice(0, most)
    if (parts.length === 0) return
    track.chunks.push({ at: this.at, count: parts.length })
    for (const p of parts) track.sizes.push(p.length)
    await this.append(...parts)
  }

  private async append(...parts: Uint8Array[]): Promise<void> {
    const bytes = join(...parts)
    this.at += bytes.length
    await this.sink.append(bytes)
  }

  private index(): Uint8Array {
    const { movie } = this
    const whole = Math.round(movie.seconds * SCALE)
    const tracks = [this.pictures(whole)]
    if (movie.audio) tracks.push(this.sounds(movie.audio, whole))
    return box('moov',
      full('mvhd', 0, 0, u32(0, 0, SCALE, whole, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, tracks.length + 1)),
      ...tracks,
      about(movie.title ?? ''),
    )
  }

  private pictures(whole: number): Uint8Array {
    const { places, keys, video } = this
    const track = this.movie.video
    const { width, height, fps } = track
    // Pictures that are decoded after others that follow them on the screen: everything is shown that much later, and
    // the edit list takes the delay out again.
    let late = 0
    places.forEach((place, i) => (late = Math.max(late, i - place)))
    const offsets = places.map((place, i) => (place - i + late) * TICKS)
    return trak({
      id: 1, whole, handler: 'vide', scale: fps * TICKS, length: places.length * TICKS, skip: late * TICKS,
      size: [width, height], sound: false,
      header: full('vmhd', 0, 1, u16(0, 0, 0, 0)),
      entry: box(track.codec, new Uint8Array(6), u16(1), new Uint8Array(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1),
        new Uint8Array(32), u16(0x18, 0xffff),
        configOf(track),
        ...(track.color ? [box('colr', ascii('nclx'), u16(track.color.primaries, track.color.transfer, track.color.matrix), Uint8Array.of(track.color.full ? 128 : 0))] : []),
        box('pasp', u32(1, 1)),
      ),
      tables: [
        full('stts', 0, 0, u32(1, places.length, TICKS)),
        ...(offsets.some((o) => o !== 0) ? [full('ctts', 0, 0, runs(offsets))] : []),
        ...(keys.length < places.length ? [full('stss', 0, 0, u32(keys.length), table(keys))] : []),
      ],
      shelf: video,
    })
  }

  private sounds(track: AudioTrack, whole: number): Uint8Array {
    const n = this.audio.sizes.length
    return trak({
      id: 2, whole, handler: 'soun', scale: track.rate, length: n * track.perPacket, skip: track.skip, size: [0, 0], sound: true,
      header: full('smhd', 0, 0, u32(0)),
      entry: box(track.codec, new Uint8Array(6), u16(1), u32(0, 0), u16(track.channels, 16, 0, 0), u32(track.rate * 65536),
        track.codec === 'mp4a' ? esds(track) : dOps(track.config)),
      tables: [
        full('stts', 0, 0, u32(1, n, track.perPacket)),
        // A decoder that starts in the middle has to begin this many packets earlier to get the sound right.
        full('sgpd', 1, 0, ascii('roll'), u32(2, 1), u16(track.codec === 'mp4a' ? 0xffff : 0x10000 - Math.ceil(3840 / track.perPacket))),
        full('sbgp', 0, 0, ascii('roll'), u32(1, n, 1)),
      ],
      shelf: this.audio,
    })
  }
}

interface Trak {
  id: number
  whole: number
  handler: 'vide' | 'soun'
  scale: number
  length: number
  skip: number
  size: [number, number]
  sound: boolean
  header: Uint8Array
  entry: Uint8Array
  tables: Uint8Array[]
  shelf: Shelf
}

function trak(t: Trak): Uint8Array {
  const { sizes, chunks } = t.shelf
  const far = chunks.some((c) => c.at > 0xffffffff)
  const starts = far ? chunks.flatMap((c) => [Math.floor(c.at / 2 ** 32), c.at % 2 ** 32]) : chunks.map((c) => c.at)
  const counts: number[] = []
  chunks.forEach((c, i) => {
    if (i === 0 || c.count !== chunks[i - 1]!.count) counts.push(i + 1, c.count, 1)
  })
  return box('trak',
    full('tkhd', 0, 3, u32(0, 0, t.id, 0, t.whole, 0, 0), u16(0, 0, t.sound ? 0x100 : 0, 0), MATRIX, u32(t.size[0] * 65536, t.size[1] * 65536)),
    box('edts', full('elst', 0, 0, u32(1, t.whole, t.skip, 0x10000))),
    box('mdia',
      full('mdhd', 0, 0, u32(0, 0, t.scale, t.length), u16(0x55c4, 0)),
      full('hdlr', 0, 0, u32(0), ascii(t.handler), u32(0, 0, 0), ascii('GuRaph\0')),
      box('minf', t.header, box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box('stbl', full('stsd', 0, 0, u32(1), t.entry), ...t.tables,
          full('stsc', 0, 0, u32(counts.length / 3), table(counts)),
          full('stsz', 0, 0, u32(0, sizes.length), table(sizes)),
          full(far ? 'co64' : 'stco', 0, 0, u32(chunks.length), table(starts))))),
  )
}

/** The tag iTunes, QuickTime and everybody after them read. */
function about(title: string): Uint8Array {
  const tag = (name: string, text: string): Uint8Array =>
    box(name, box('data', u32(1, 0), new TextEncoder().encode(text)))
  return box('udta', full('meta', 0, 0, full('hdlr', 0, 0, u32(0), ascii('mdirappl'), u32(0, 0), Uint8Array.of(0)),
    box('ilst', ...(title ? [tag('\u00a9nam', title)] : []), tag('\u00a9too', 'GuRaph'))))
}

const configOf = (track: VideoTrack): Uint8Array => {
  if (track.codec === 'avc1') return box('avcC', track.config)
  if (track.codec === 'hvc1') return box('hvcC', track.config)
  return track.codec === 'av01' ? box('av1C', track.config) : full('vpcC', 1, 0, track.config)
}

function esds(track: AudioTrack): Uint8Array {
  const part = (tag: number, ...content: Uint8Array[]): Uint8Array => {
    const body = join(...content)
    return join(Uint8Array.of(tag, body.length), body)
  }
  return full('esds', 0, 0, part(3, u16(2), Uint8Array.of(0),
    part(4, Uint8Array.of(0x40, 0x15, 0, 0, 0), u32(track.bitrate, track.bitrate), part(5, track.config)),
    part(6, Uint8Array.of(2))))
}

/** The same facts as in an OpusHead, but big-endian, without the magic word and with version 0. */
function dOps(head: Uint8Array): Uint8Array {
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength)
  return box('dOps', Uint8Array.of(0, head[9]!), u16(v.getUint16(10, true)), u32(v.getUint32(12, true)), u16(v.getUint16(16, true)), Uint8Array.of(0))
}

const ftyp = (codec: string): Uint8Array =>
  box('ftyp', ascii('isom'), u32(0x200), ascii('isomiso2'), ascii(codec === 'av01' ? 'av01' : codec === 'avc1' ? 'avc1' : 'iso6'), ascii('mp41'))

/** Always the long form: whether four gigabytes are enough is not known when it is written. */
const mdat = (length: number): Uint8Array => join(u32(1), ascii('mdat'), u32(Math.floor(length / 2 ** 32), length % 2 ** 32))

/** Entry count, then pairs of how often and what. */
function runs(values: readonly number[]): Uint8Array {
  const out: number[] = []
  for (const v of values) {
    if (out.length > 0 && out[out.length - 1] === v) out[out.length - 2]!++
    else out.push(1, v)
  }
  return join(u32(out.length / 2), table(out))
}

function u16(...values: number[]): Uint8Array {
  const v = new DataView(new ArrayBuffer(values.length * 2))
  values.forEach((x, i) => v.setUint16(i * 2, x))
  return new Uint8Array(v.buffer)
}

const u32 = (...values: number[]): Uint8Array => table(values)

/** A long film has more entries than a function may have arguments. */
function table(values: readonly number[]): Uint8Array {
  const v = new DataView(new ArrayBuffer(values.length * 4))
  values.forEach((x, i) => v.setUint32(i * 4, x))
  return new Uint8Array(v.buffer)
}

/** One byte per character: the © in the names of tags is a single byte there. */
function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0))
}

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function box(name: string, ...content: Uint8Array[]): Uint8Array {
  const length = 8 + content.reduce((sum, c) => sum + c.length, 0)
  return join(u32(length), ascii(name), ...content)
}

const full = (name: string, version: number, flags: number, ...content: Uint8Array[]): Uint8Array =>
  box(name, u32(version * 2 ** 24 + flags), ...content)
