/**
 * Bakes for real, in a muted headless Chrome, and has somebody else (ffmpeg, ffprobe) read the results.
 *
 *   PORT=4670 npx vite &
 *   node test/kiln/bake.ts [step ...]        without steps: everything but `bitrate`
 *
 * What it makes goes to out/kiln and into the trash when it has been checked; --keep leaves it there.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { type Download, type Locator, type Page, chromium } from 'playwright-core'
import type { Bench } from '../../dev/kiln.ts'
import { toPng } from '../../server/png.ts'
import { toWav } from '../../src/audio/wav.ts'
import { hat, kick, put, silence, snare } from './sounds.ts'

declare global {
  interface Window {
    kiln?: Bench
    /** File names the page asked a place for. */
    asked?: string[]
    /** Moments at which the room moved on. */
    beats?: number[]
    /** Something has been put into the room since it was last asked. */
    settled?: boolean
    booth?: Booth
  }
}

/** Somebody to sing, and somebody to listen to the vessels, both inside the page and without a sound. */
interface Booth {
  /** Sings a note. Returns the context time at which it begins. */
  sing(hz: number, seconds: number): number
  /** Loudness of what the vessels play, with its context time. */
  meter: [number, number][]
  /** The microphones that have been handed out. */
  tracks: MediaStreamTrack[]
}

const BASE = `http://127.0.0.1:${process.env.PORT ?? 4670}`
const OUT = 'out/kiln'
mkdirSync(OUT, { recursive: true })
const wishes = process.argv.slice(2)
const keep_ = wishes.includes('--keep')
const steps = wishes.filter((w) => !w.startsWith('--'))
const made: string[] = []

let failed = 0
function check(what: string, ok: boolean, found: unknown = ''): void {
  if (!ok) failed++
  console.log(`  ${ok ? '✓' : '✗'} ${what}${found === '' ? '' : `  (${typeof found === 'string' ? found : JSON.stringify(found)})`}`)
}

const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--mute-audio', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
})

async function openPage(path: string, before?: () => void): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  if (before) await page.addInitScript(before)
  page.on('pageerror', (e) => check(`no error on the page`, false, e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') check('no error in the console', false, m.text())
    if (wishes.includes('--console')) console.log(`    [${m.type()}] ${m.text()}`)
  })
  await page.goto(BASE + path)
  // The development server reloads the page once when something has changed since it was last asked for.
  await page.waitForTimeout(500)
  return page
}

// ---- reading what was made ------------------------------------------------------------------------------------------

interface Stream { codec_type: string; codec_name: string; width: number; height: number; nb_read_frames: string; nb_frames: string; duration: string; start_time: string; r_frame_rate: string }
const streamsOf = (file: string): Stream[] => (JSON.parse(execFileSync('ffprobe', [
  '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', file,
], { maxBuffer: 1 << 28 }).toString()) as { streams: Stream[] }).streams

function soundOf(file: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 })
  return new Float32Array(new Uint8Array(raw).buffer)
}

/** Mean brightness of every picture. */
function lightOf(file: string): number[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-vf', 'scale=16:16:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 })
  return Array.from({ length: raw.length / 256 }, (_, k) => raw.subarray(k * 256, k * 256 + 256).reduce((a, b) => a + b, 0) / 256)
}

/** Seconds at which a short sound begins, looking within a window around where it is expected. */
function strokeNear(x: Float32Array, seconds: number, rate = 48000): number {
  const from = Math.max(0, Math.round((seconds - 0.05) * rate))
  const window = x.subarray(from, from + Math.round(0.15 * rate))
  let peak = 0
  for (const v of window) peak = Math.max(peak, Math.abs(v))
  return (from + window.findIndex((v) => Math.abs(v) > peak * 0.25)) / rate
}

/** Seconds between two strokes of the piece `clock`: never on the border between two pictures. */
const BEAT = 60 / 97

/** Brightness of one picture of a film, and of the same picture before it was compressed. */
function compare(film: string, kept: string, k: number, i: number, width: number, height: number): { tone: number; grain: number; flat: number; dark: number } {
  const n = width * height
  const drawn = readFileSync(kept).subarray(i * n * 4, (i + 1) * n * 4)
  const seen = execFileSync('ffmpeg', ['-v', 'error', '-i', film, '-vf', `select=eq(n\\,${k}),scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 })
  const luma = (b: Uint8Array, o: number): number => 0.2126 * b[o]! + 0.7152 * b[o + 1]! + 0.0722 * b[o + 2]!
  const [size, stats] = [8, { tone: 0, grain: 0, was: 0, flat: 0, dark: 0 }]
  for (let y = 0; y + size <= height; y += size)
    for (let x = 0; x + size <= width; x += size) {
      const read = (b: Uint8Array, stride: number): [number, number] => {
        let [sum, squares] = [0, 0]
        for (let j = 0; j < size; j++) for (let l = 0; l < size; l++) {
          const v = luma(b, ((y + j) * width + x + l) * stride)
          sum += v
          squares += v * v
        }
        const mean = sum / 64
        return [mean, Math.sqrt(Math.max(0, squares / 64 - mean * mean))]
      }
      const [mean, spread] = read(drawn, 4)
      // Dark, and nothing in it but a gradient and grain.
      if (mean > 60 || mean < 2 || spread > 3) continue
      const [mean2, spread2] = read(seen, 3)
      stats.dark++
      stats.tone += (mean2 - mean) ** 2
      stats.was += spread
      stats.grain += spread2
      if (spread2 < 0.25 && spread > 0.6) stats.flat++
    }
  return { tone: Math.sqrt(stats.tone / stats.dark), grain: stats.grain / stats.was, flat: stats.flat / stats.dark, dark: (stats.dark * 64) / n }
}

interface Baked { ms: number; bytes: number; film: { frames: number; seconds: number; pictures: string; sounds: string | null } }

/** Runs one of the bench's films and brings the file here. */
async function film(page: Page, name: string, order: Record<string, unknown>): Promise<Baked & { file: string }> {
  const coming = page.waitForEvent('download', { timeout: 900_000 })
  // If the baking fails, that is the error to be told about, not that no file ever came.
  coming.catch(() => {})
  const baked = await page.evaluate(async (order) => {
    const { blob, ms, film, kept } = await window.kiln!.film(order as unknown as Parameters<Bench['film']>[0])
    const give = (name: string, what: Blob): void => {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(what)
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
    }
    give('film.mp4', blob)
    // Whole pictures are too large for the way back of evaluate().
    if (kept.length) setTimeout(() => give('kept.rgba', new Blob(kept as Uint8ClampedArray<ArrayBuffer>[])), 500)
    return { ms: Math.round(ms), bytes: blob.size, film }
  }, order)
  const file = `${OUT}/${name}.mp4`
  await (await coming).saveAs(file)
  made.push(file)
  if (order.keep) {
    await (await page.waitForEvent('download')).saveAs(`${OUT}/${name}.rgba`)
    made.push(`${OUT}/${name}.rgba`)
  }
  const speed = (baked.film.frames / (baked.ms / 1000)).toFixed(0)
  console.log(`  ${file}  ${baked.film.frames} frames in ${(baked.ms / 1000).toFixed(1)} s (${speed} fps)  ${((baked.bytes * 8) / baked.film.seconds / 1e6).toFixed(1)} Mbps  ${baked.film.pictures} + ${baked.film.sounds}`)
  return { ...baked, file }
}

function checkFilm(file: string, wanted: { frames: number; width: number; height: number; video?: string; audio?: string }): void {
  const streams = streamsOf(file)
  const video = streams.find((s) => s.codec_type === 'video')!
  const audio = streams.find((s) => s.codec_type === 'audio')!
  check(`${wanted.frames} pictures`, Number(video.nb_read_frames) === wanted.frames, video.nb_read_frames)
  check(`${wanted.width}×${wanted.height}, 60 per second`, video.width === wanted.width && video.height === wanted.height && video.r_frame_rate === '60/1', `${video.width}×${video.height} ${video.r_frame_rate}`)
  check('compression', video.codec_name === (wanted.video ?? 'h264') && audio.codec_name === (wanted.audio ?? 'aac'), `${video.codec_name} + ${audio.codec_name}`)
  check('both begin at zero', Number(video.start_time) === 0 && Number(audio.start_time) === 0, `${video.start_time} ${audio.start_time}`)
  const apart = Math.abs(Number(video.duration) - Number(audio.duration))
  check('and are equally long, to less than one picture', apart < 1 / 60, `${video.duration} ${audio.duration}`)
  const samples = soundOf(file).length
  check('the decoded sound is as long as the pictures', Math.abs(samples / 48000 - wanted.frames / 60) < 1 / 60, `${(samples / 48000).toFixed(4)} s`)
}

// ---- the app ----------------------------------------------------------------------------------------------------------

/** The app with the kiln in it. Files go to the browser's private store instead of a dialog, which nobody could answer here. */
async function openApp(world: string): Promise<Page> {
  const page = await openPage(`/dev/kiln.html?fresh&world=${world}`, () => {
    window.asked = []
    Object.assign(window, {
      async showSaveFilePicker({ suggestedName }: { suggestedName: string }) {
        window.asked!.push(suggestedName)
        return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true })
      },
    })
  })
  await page.waitForFunction(() => window.guraph)
  // The camera is still on its way to where everything can be seen, and the menu waits for the piece to rest.
  await page.waitForTimeout(2500)
  await page.locator('.menu .title').click()
  return page
}
const lineOf = (page: Page, label: string): Locator => page.locator('.menu li button').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) })
const noteOf = async (page: Page, label: string): Promise<string> => (await lineOf(page, label).locator('small').textContent()) ?? ''
const isBusy = async (page: Page, label: string): Promise<boolean> => (await lineOf(page, label).getAttribute('aria-busy')) !== null

/** Everything a film must leave alone. */
const roomOf = (page: Page): Promise<string> => page.evaluate(() => {
  const { workshop: { world }, camera, canvas, trace } = window.guraph!
  const marks = world.vessels.map((v) => v.field.reduce((sum, x, i) => (sum * 31 + Math.round(x * 1e4) * (i + 1)) % 1e9, 7))
  const rest = { ...world, vessels: world.vessels.map((v) => ({ ...v, field: null, profile: [...v.profile] })) }
  return JSON.stringify({ rest, marks, camera, size: [canvas.width, canvas.height], quiet: trace.density })
})

/** Brings a file out of the browser's private store, or says that there is none. */
async function fetchStored(page: Page, name: string, file: string): Promise<boolean> {
  const coming = page.waitForEvent('download', { timeout: 60_000 })
  coming.catch(() => {})
  const is = await page.evaluate(async (name) => {
    try {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(name)
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await handle.getFile())
      link.download = 'stored'
      link.click()
      return true
    } catch {
      return false
    }
  }, name)
  if (is) await keepDownload(await coming, file)
  return is
}
async function keepDownload(download: Download, file: string): Promise<string> {
  await download.saveAs(file)
  made.push(file)
  return file
}

const probe = (file: string, ...entries: string[]): Record<string, string> => Object.fromEntries(execFileSync('ffprobe', [
  '-v', 'error', '-show_entries', `stream=${entries.join(',')}`, '-of', 'default=nw=1', file,
]).toString().trim().split('\n').map((l) => l.split('=') as [string, string]))

/** Pictures of a film side by side, for somebody with eyes. */
function contactSheet(file: string, times: readonly number[], width: number, name: string): void {
  const out = `${OUT}/${name}.png`
  const parts = times.flatMap((t) => ['-ss', String(t), '-i', file])
  const scaled = times.map((_, i) => `[${i}:v]trim=end_frame=1,scale=${width}:-2[p${i}]`).join(';')
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...parts, '-filter_complex', `${scaled};${times.map((_, i) => `[p${i}]`).join('')}hstack=inputs=${times.length}`, '-frames:v', '1', out])
  console.log(`    ${out}`)
}

/** Lets go of a file above a point of the page, as if it had been dragged there, and waits until something has come of it. */
async function drop(page: Page, file: string, x: number, y: number, type = ''): Promise<{ ms: number; remark: string }> {
  const began = Date.now()
  await page.evaluate(({ b64, name, type, x, y }) => {
    const said = document.querySelector('.menu .remark')!
    said.textContent = ''
    said.classList.remove('on')
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }))
    const { workshop } = window.guraph!
    window.settled = false
    const forget = workshop.subscribe(({ kind }) => {
      if (kind !== 'field' && kind !== 'vessel-added') return
      forget()
      setTimeout(() => (window.settled = true))
    })
    dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: x, clientY: y, cancelable: true }))
  }, { b64: readFileSync(file).toString('base64'), name: file.split('/').at(-1)!, type, x, y })
  await page.waitForFunction((busy) => {
    const said = document.querySelector('.menu .remark')!
    return window.settled || (said.classList.contains('on') && !busy.includes(said.textContent!))
  }, ['聴いています', '見ています'], { timeout: 20_000 })
  return { ms: Date.now() - began, remark: (await page.locator('.menu .remark.on').textContent({ timeout: 100 }).catch(() => '')) ?? '' }
}

/** Puts a singer in the place of the microphone. A real one would hear the room, and it is night there. */
const openBooth = (page: Page): Promise<void> => page.evaluate(async () => {
  const { sound } = window.guraph!
  await sound.start()
  const audio = sound.output!.context as AudioContext
  const air = new GainNode(audio)
  // No room is perfectly quiet.
  const noise = new AudioBuffer({ length: audio.sampleRate, sampleRate: audio.sampleRate })
  noise.getChannelData(0).forEach((_, i, x) => (x[i] = 0.0008 * (Math.random() - 0.5)))
  const room = new AudioBufferSourceNode(audio, { buffer: noise, loop: true })
  room.connect(air)
  room.start()
  const meter = `registerProcessor('meter', class extends AudioWorkletProcessor {
    process([[x]]) { if (x) this.port.postMessage([currentTime, Math.hypot(...x) / Math.sqrt(x.length)]); return true }
  })`
  await audio.audioWorklet.addModule(URL.createObjectURL(new Blob([meter], { type: 'text/javascript' })))
  const listening = new AudioWorkletNode(audio, 'meter')
  sound.output!.connect(listening)
  const booth: Booth = (window.booth = {
    meter: [], tracks: [],
    sing(hz, seconds) {
      const at = audio.currentTime + 0.3
      const throat = new OscillatorNode(audio, { type: 'sawtooth', frequency: hz })
      const mouth = new BiquadFilterNode(audio, { type: 'lowpass', frequency: 900 })
      const loud = new GainNode(audio, { gain: 0 })
      loud.gain.setValueAtTime(0, at)
      loud.gain.linearRampToValueAtTime(0.2, at + 0.01)
      loud.gain.setValueAtTime(0.2, at + seconds - 0.02)
      loud.gain.linearRampToValueAtTime(0, at + seconds)
      throat.connect(mouth).connect(loud).connect(air)
      throat.start(at)
      throat.stop(at + seconds)
      return at
    },
  })
  listening.port.onmessage = ({ data }) => void booth.meter.push(data)
  navigator.mediaDevices.getUserMedia = async () => {
    const microphone = audio.createMediaStreamDestination()
    air.connect(microphone)
    booth.tracks.push(...microphone.stream.getAudioTracks())
    return microphone.stream
  }
})

/** What stands on the floor, in a form that can be compared. Fronts are the columns at which a clay rises out of nothing. */
const potsOf = (page: Page): Promise<{ id: number; name: string; beats: number; kindled: boolean; x: number; z: number; fronts: number[][] }[]> => page.evaluate(() => {
  const [layers, rows, cols] = [6, 128, 1024]
  return window.guraph!.workshop.world.vessels.map((v) => ({
    id: v.id, name: v.name, beats: v.beats, kindled: v.kindled, x: v.x, z: v.z,
    fronts: Array.from({ length: layers }, (_, clay) => {
      const top = new Float32Array(cols)
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) top[c] = Math.max(top[c]!, v.field[(clay * rows + r) * cols + c]!)
      return [...top.keys()].filter((c) => top[c]! > 0.15 && top[(c + cols - 3) % cols]! < 0.3 * top[c]! && top[(c + cols - 1) % cols]! < 0.6 * top[c]!)
    }),
  }))
})
const near = (columns: number[], wanted: number): boolean => columns.some((c) => Math.abs(((c - wanted + 512 + 1024) % 1024) - 512) <= 5)

/** Two bars that anybody would recognize, at the tempo of the room. */
function writeBeat(file: string, bpm: number): string {
  const beat = 60 / bpm
  const x = silence(8 * beat)
  for (let b = 0; b < 8; b++) {
    put(x, b % 2 ? snare() : kick(), b * beat)
    put(x, hat(), (b + 0.5) * beat)
  }
  writeFileSync(`${OUT}/beat.wav`, toWav(x, x, 48000))
  made.push(`${OUT}/beat.wav`, file)
  if (!file.endsWith('beat.wav')) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${OUT}/beat.wav`, file])
  return file
}

/** A ring of orange with a green bar through it, on black: two colours, one of them round. */
function writeRing(file: string): string {
  const n = 300
  const rgb = new Uint8Array(n * n * 3)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const ring = Math.abs(Math.hypot(x - n / 2, y - n / 2) - 110) < 4
      const bar = Math.abs(y - n / 2) < 4 && Math.abs(x - n / 2) < 70
      rgb.set(bar ? [60, 220, 150] : ring ? [255, 110, 30] : [0, 0, 0], (y * n + x) * 3)
    }
  writeFileSync(file, toPng(rgb, n, n))
  made.push(file)
  return file
}

// ---- steps ------------------------------------------------------------------------------------------------------------

const STEPS: Record<string, () => Promise<void>> = {
  /** A view that is white while a mark is at the comb and black otherwise, against the sound of the same marks. */
  async sync() {
    const page = await openPage('/dev/kiln.html?bench')
    await page.waitForFunction(() => window.kiln)
    for (const only of [undefined, 'vp09'] as const) {
      const { file, film: f } = await film(page, `sync-${only ?? 'avc1'}`, { world: 'clock', view: 'signal', density: 0, ...(only ? { only } : {}) })
      const light = lightOf(file)
      const sound = soundOf(file)
      const lit = light.flatMap((v, k) => (v > 100 && (k === 0 || light[k - 1]! <= 100) ? [k / 60] : []))
      const wanted = Array.from({ length: Math.round(f.seconds / BEAT) }, (_, i) => i * BEAT).filter((t) => light.some((v, k) => v > 100 && Math.abs(k / 60 - t) < 0.3))
      check('one flash per stroke', lit.length === wanted.length && lit.length >= 8, `${lit.length} flashes`)
      const strokes = lit.map((t) => strokeNear(sound, t))
      const off = lit.map((t, i) => t - strokes[i]!)
      check('every flash is within half a picture of its stroke', off.every((d) => Math.abs(d) <= 0.5 / 60 + 0.002), off.map((d) => `${(d * 1000).toFixed(1)}`).join(' ') + ' ms')
      const true_ = strokes.map((s, i) => s - i * BEAT)
      check('and every stroke is where it was written', true_.every((d) => Math.abs(d) < 0.003), true_.map((d) => (d * 1000).toFixed(1)).join(' ') + ' ms')
    }
    await page.close()
  },

  /** Every size, and a drawing that is not WebGL. */
  async film() {
    const page = await openPage('/dev/kiln.html?bench')
    await page.waitForFunction(() => window.kiln)
    for (const [name, order, width, height, times] of [
      ['wide', { world: 'hail', only_first: 8 }, 1920, 1080, [0.2, 4, 7.9]],
      ['tall', { world: 'tides', only_first: 8 }, 1080, 1920, [0.2, 4, 7.9]],
      ['large', { world: 'glow', only_first: 4 }, 3840, 2160, [0.2, 3.9]],
      ['sketch', { world: 'opening', only_first: 3, view: 'sketch' }, 1920, 1080, [0.2, 2.9]],
    ] as const) {
      const { file } = await film(page, name, { ...order, width, height })
      checkFilm(file, { frames: order.only_first * 60, width, height })
      contactSheet(file, times, width > height ? 960 : 540, name)
      if (!keep_) discard()
    }
    await page.close()
  },

  /** A browser that lacks the usual compressions still gets a film. */
  async poor() {
    for (const [video, audio, missing] of [['vp9', 'opus', /^(avc1|mp4a)/], ['av1', 'opus', /^(avc1|vp09|mp4a)/]] as const) {
      const page = await openPage('/dev/kiln.html?bench')
      await page.waitForFunction(() => window.kiln)
      await page.evaluate((missing) => {
        for (const encoder of [VideoEncoder, AudioEncoder] as { isConfigSupported(c: { codec: string }): Promise<unknown> }[]) {
          const real = encoder.isConfigSupported.bind(encoder)
          encoder.isConfigSupported = async (c) => (new RegExp(missing).test(c.codec) ? { supported: false, config: c } : real(c))
        }
      }, missing.source)
      const { file, film: f } = await film(page, `poor-${video}`, { world: 'clock', view: 'signal', density: 0 })
      checkFilm(file, { frames: f.frames, width: 1920, height: 1080, video, audio })
      const light = lightOf(file)
      const sound = soundOf(file)
      const off = light.flatMap((v, k) => (v > 100 && (k === 0 || light[k - 1]! <= 100) ? [k / 60 - strokeNear(sound, k / 60)] : []))
      check('and sound and picture still meet', off.length >= 8 && off.every((d) => Math.abs(d) <= 0.5 / 60 + 0.002), off.map((d) => (d * 1000).toFixed(1)).join(' ') + ' ms')
      await page.close()
    }
  },

  /** From the menu, as a player would do it. */
  async app() {
    const page = await openApp('clock')
    const { seconds } = await page.evaluate(() => window.kiln!.lengthOf(window.guraph!.workshop.world, 24))
    const length = `0:${Math.floor(seconds)}`
    const notes: string[] = []
    for (const label of ['映像', '縦の映像', '大きな映像', '演奏を録る', '音', '器ごとの音', '立体']) notes.push(`${label} ${await noteOf(page, label)}`)
    check('the menu says how long and how large', notes[0] === `映像 ${length} · 1080p` && notes[4] === `音 ${length} · WAV 24bit`, notes.join(' / '))
    await page.screenshot({ path: `${OUT}/menu.png` })

    // A film, while the room goes on.
    await page.evaluate(async () => {
      await window.guraph!.sound.start()
      window.guraph!.sound.play()
      window.beats = []
      window.guraph!.onFrame(() => window.beats!.push(performance.now()))
    })
    const before = await roomOf(page)
    const seen: string[] = []
    const began = Date.now()
    await lineOf(page, '映像').click()
    await page.waitForTimeout(3000)
    await page.screenshot({ path: `${OUT}/baking.png` })
    await lineOf(page, '音').click()
    const refused = await page.locator('.menu .remark').textContent()
    while (await isBusy(page, '映像')) {
      seen.push(await noteOf(page, '映像'))
      await page.waitForTimeout(400)
    }
    const spent = (Date.now() - began) / 1000
    const shares = seen.filter((s) => s.endsWith(' %')).map((s) => parseInt(s))
    check('it says how far it has got', shares.length > 5 && shares.every((s, i) => i === 0 || s >= shares[i - 1]!), `${shares.slice(0, 8).join(' ')} … ${shares.at(-1)} %, ${spent.toFixed(0)} s for ${seconds.toFixed(1)} s`)
    check('one load at a time', refused === '先のものが焼き上がってからにしてください', refused)
    // A second room has to be built first, and while the graphics card translates its shaders everybody waits. Once.
    const [frames, longest, first] = await page.evaluate(() => {
      const beats = window.beats!
      const settled = beats.findIndex((t) => t > beats[0]! + 1500)
      const pauses = beats.slice(1).map((t, i) => t - beats[i]!)
      return [beats.length / ((beats.at(-1)! - beats[0]!) / 1000), Math.max(...pauses.slice(settled)), Math.max(...pauses.slice(0, settled))]
    })
    check('meanwhile the room keeps moving', frames > 20 && longest < 400 && first < 1000, `${frames.toFixed(0)} pictures per second, longest pause ${longest.toFixed(0)} ms, ${first.toFixed(0)} ms at the beginning`)
    check('and is left as it was', (await roomOf(page)) === before)
    check('the line says the length again', (await noteOf(page, '映像')) === `${length} · 1080p`)
    const name = (await page.evaluate(() => window.asked!))[0]!
    check('the file has the name of the piece', name === '時計.mp4', name)
    if (await fetchStored(page, name, `${OUT}/app.mp4`)) checkFilm(`${OUT}/app.mp4`, { frames: Math.round(seconds * 60), width: 1920, height: 1080 })
    else check('the film is where it was meant to go', false)

    // A change of mind.
    await lineOf(page, '大きな映像').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.menu [aria-busy] small')].some((n) => /^[1-9]\d* %$/.test(n.textContent!)), null, { timeout: 60_000 })
    const stopped = Date.now()
    await lineOf(page, 'やめる').click()
    await page.waitForFunction(() => !document.querySelector('.menu [aria-busy]'), null, { timeout: 10_000 })
    check('can be stopped at once', Date.now() - stopped < 1500, `${Date.now() - stopped} ms`)
    check('nothing is left of it', !(await fetchStored(page, '時計 4K.mp4', `${OUT}/left.mp4`)))
    check('nor of the way out', (await lineOf(page, 'やめる').count()) === 0)
    check('and the room is still as it was', (await roomOf(page)) === before)

    // Sound, parts, solids.
    const bake = async (label: string, file: string): Promise<string> => {
      const coming = page.waitForEvent('download', { timeout: 120_000 })
      await lineOf(page, label).click()
      const download = await coming
      console.log(`    ${label} → ${download.suggestedFilename()}`)
      return keepDownload(download, `${OUT}/${file}`)
    }
    const wav = probe(await bake('音', 'app.wav'), 'codec_name', 'sample_rate', 'channels', 'duration')
    check('a WAV of 24 bits, as long as the film', wav.codec_name === 'pcm_s24le' && wav.channels === '2' && Math.abs(Number(wav.duration) - seconds) < 0.001, wav)
    for (const [label, file, endings] of [['器ごとの音', 'app-stems.zip', ['.wav']], ['立体', 'app-forms.zip', ['.stl', '.obj']]] as const) {
      const list = execFileSync('unzip', ['-t', await bake(label, file)]).toString()
      check(`${label}: a whole archive with ${endings.join(' and ')}`, /No errors/.test(list) && endings.every((e) => list.includes(e)), list.trim().split('\n').at(-1)!)
    }

    // Playing, as it is played.
    await lineOf(page, '演奏を録る').click()
    await page.waitForTimeout(400)
    for (let i = 0; i < 40; i++) {
      await page.mouse.move(500 + i * 10, 450 + 60 * Math.sin(i / 4))
      await page.waitForTimeout(80)
    }
    await page.locator('.menu .title').click()
    const running = await noteOf(page, '演奏を録る')
    const coming = page.waitForEvent('download')
    await lineOf(page, '演奏を録る').click()
    const download = await coming
    const tape = await keepDownload(download, `${OUT}/tape.mp4`)
    const streams = streamsOf(tape)
    const light = lightOf(tape)
    const loud = soundOf(tape).reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    check('the line shows that it is running', /^0:0\d · もう一度で終わる$/.test(running), running)
    check('a recording of the performance', download.suggestedFilename() === '時計 演奏.mp4' && streams.length === 2 && light.length > 100, `${download.suggestedFilename()} ${streams.map((s) => s.codec_name).join(' + ')} ${light.length} pictures`)
    check('with something to see and to hear', Math.max(...light) > 5 && loud > 0.01, `brightness ${Math.max(...light).toFixed(0)}, peak ${loud.toFixed(2)}`)
    contactSheet(tape, [0.5, 2.5], 960, 'tape')
    await page.close()
  },

  /** Files that are dropped into the room. */
  async engrave() {
    const page = await openPage('/dev/kiln.html?fresh')
    await page.waitForFunction(() => window.guraph)
    await page.evaluate(() => {
      window.beats = []
      window.guraph!.onFrame(() => window.beats!.push(performance.now()))
    })
    const undo = (): Promise<void> => page.evaluate(() => void window.guraph!.workshop.undo())
    for (const [ending, times] of [['wav', 1], ['m4a', 1], ['mp3', 1], ['ogg', 1]] as const) {
      const { ms } = await drop(page, writeBeat(`${OUT}/雨だれ.${ending}`, 96), 720, 560)
      const pots = await potsOf(page)
      const pot = pots[0]!
      const found = Array.from({ length: 8 }, (_, i) => near(pot.fronts[3]!, i * 128)).filter(Boolean).length
      check(`${ending} on the floor: a vessel with its beats and its strokes`, pots.length === times && pot.beats === 8 && found === 8, `${pot.name}, ${pot.beats} beats, ${found} of 8 strokes, ${ms} ms`)
      check('it waits for the fire', !pot.kindled && pot.name === '雨だれ')
      await undo()
      check('one step back and it is gone', (await potsOf(page)).length === 0)
    }

    // With a fire burning, and a vessel to hit.
    await drop(page, writeBeat(`${OUT}/雨だれ.wav`, 96), 720, 560)
    await page.evaluate(async () => {
      const { sound, workshop } = window.guraph!
      await sound.start()
      workshop.kindle(workshop.world.vessels[0]!.id, true)
      sound.play()
    })
    await page.waitForTimeout(1500)
    const [first] = await potsOf(page)
    await drop(page, writeBeat(`${OUT}/beat.m4a`, 96 * 2), 720, 400)
    const [second, ...rest] = await potsOf(page)
    check('dropped on a vessel, it goes into that one', rest.length === 0 && second!.beats === 8 && second!.fronts[3]!.length > first!.fronts[3]!.length, `${first!.fronts[3]!.length} fronts, then ${second!.fronts[3]!.length}`)
    await undo()
    check('one step back and the vessel is as it was', JSON.stringify(await potsOf(page)) === JSON.stringify([first]))
    await drop(page, `${OUT}/beat.m4a`, 1250, 600)
    await page.waitForTimeout(600)
    const joined = await page.evaluate(() => [...window.guraph!.frame.runtime.vessels.values()].map((v) => v.burning))
    check('where something burns, a new one joins in', joined.length === 2 && joined.every(Boolean), joined)

    // Pictures: on the floor, and where they are let go on a wall.
    const ring = writeRing(`${OUT}/輪.png`)
    const count = (await potsOf(page)).length
    const { ms } = await drop(page, ring, 250, 640, 'image/png')
    const drawn = (await potsOf(page)).at(-1)!
    check('a picture on the floor becomes a vessel of its own, in the clays of its colours', (await potsOf(page)).length === count + 1 && drawn.name === '輪'
      && drawn.fronts[1]!.length > 0 && drawn.fronts[2]!.length > 0 && [0, 3, 4, 5].every((c) => drawn.fronts[c]!.length === 0), `${drawn.beats} beats, ${ms} ms`)
    await undo()
    check('and is gone again in one step', (await potsOf(page)).length === count)
    const [x, y] = [770, 420]
    const under = await page.evaluate(([x, y]) => window.guraph!.hands.at(x!, y!), [x, y])
    await drop(page, ring, x, y, 'image/png')
    const span = await page.evaluate(() => {
      const { field } = window.guraph!.workshop.world.vessels[0]!
      const columns = Array.from({ length: 1024 }, (_, c) => c).filter((c) => Array.from({ length: 128 }, (_, r) => field[(2 * 128 + r) * 1024 + c]!).some((v) => v > 0.05))
      const [re, im] = columns.reduce(([re, im], c) => [re! + Math.cos((c / 1024) * 2 * Math.PI), im! + Math.sin((c / 1024) * 2 * Math.PI)], [0, 0])
      return ((Math.atan2(im!, re!) / (2 * Math.PI)) % 1 + 1) % 1
    })
    const off = under.kind === 'vessel' ? Math.abs(((span - under.u + 1.5) % 1) - 0.5) : 1
    check('dropped on a vessel it goes where the pointer was', off < 0.03, `${(off * 360).toFixed(0)}° beside it`)
    await undo()

    const [silent, broken, letter] = [`${OUT}/silence.wav`, `${OUT}/broken.mp3`, `${OUT}/letter.txt`]
    writeFileSync(silent, toWav(silence(1), silence(1), 48000))
    writeFileSync(broken, 'not a sound')
    writeFileSync(letter, 'dear')
    made.push(silent, broken, letter)
    const before = await roomOf(page)
    const said = [await drop(page, silent, 720, 560), await drop(page, broken, 720, 560), await drop(page, letter, 720, 560)].map((d) => d.remark)
    check('what cannot be used is turned away in a few words', said.join() === '音が見つかりませんでした,この音は開けませんでした,このファイルはまだ器にできません', said)
    check('and changes nothing', (await roomOf(page)) === before)
    const [frames, longest] = await page.evaluate(() => {
      const gaps = window.beats!.slice(1).map((t, i) => t - window.beats![i]!).sort((a, b) => a - b)
      return [gaps.length / (gaps.reduce((a, b) => a + b, 0) / 1000), gaps.at(-1)!]
    })
    check('all the while the room keeps moving', frames > 30 && longest < 400, `${frames.toFixed(0)} pictures per second, longest pause ${longest.toFixed(0)} ms`)
    await page.waitForTimeout(2500)
    await page.screenshot({ path: `${OUT}/engraved.png` })
    await page.close()
  },

  /** A voice, on both ways a microphone can be listened to. */
  async voice() {
    const said = (page: Page): Promise<string> => page.locator('.menu .remark').textContent().then((t) => t ?? '')
    const press = async (page: Page): Promise<void> => {
      if (!(await page.evaluate(() => window.guraph!.menu.isOpen))) await page.locator('.menu .title').click()
      await lineOf(page, '声を刻む').click()
      await page.waitForFunction(() => !document.querySelector('.menu [aria-busy]'))
    }
    for (const way of ['stamped by the browser', 'tapped on the audio thread']) {
      console.log(`  ${way}`)
      const page = await openPage('/dev/kiln.html?fresh', way.startsWith('tapped') ? () => void Reflect.deleteProperty(window, 'MediaStreamTrackProcessor') : undefined)
      await page.waitForFunction(() => window.guraph)
      await page.evaluate(() => {
        const { workshop } = window.guraph!
        workshop.setTempo(120)
        workshop.setBeats(workshop.raise(0, 0, 1)!.id, 4)
      })
      await openBooth(page)
      const before = await potsOf(page)
      await press(page)
      check('says how it goes on', (await said(page)) === '歌ってください。もう一度で終わります', await said(page))
      await page.waitForTimeout(1200)
      const at = await page.evaluate(() => window.booth!.sing(220, 0.6))
      await page.waitForTimeout(700)
      const finger = await page.evaluate(() => window.guraph!.contacts.map(({ by, v, pressure }) => ({ by, hz: 32.7 * 2 ** (3.5 * window.guraph!.workshop.world.vessels[0]!.height * v), pressure })))
      check('its height shows at the comb while it is sung', finger.length === 1 && Math.abs(finger[0]!.hz / 220 - 1) < 0.02 && finger[0]!.pressure > 0.4, finger)
      await page.waitForTimeout(2600)
      const heard = await page.evaluate((at) => {
        const { meter } = window.booth!
        const { context } = window.guraph!.sound.output!
        const top = Math.max(...meter.map(([, loud]) => loud))
        return { returned: meter.find(([t, loud]) => t > at && loud > 0.1 * top)![0], top, late: (context as AudioContext).outputLatency }
      }, at)
      // What the singer heard while singing had left the engine that much earlier.
      const off = heard.returned - (at - heard.late + 2)
      check('it comes back one turn after it was sung', Math.abs(off) < 0.02 && heard.top > 0.003, `${(off * 1000).toFixed(0)} ms beside it, loudness ${heard.top.toFixed(3)}, the loudspeaker is ${(heard.late * 1000).toFixed(0)} ms late`)
      await page.locator('.menu .title').click()
      const running = await noteOf(page, '声を刻む')
      check('the line shows that it is running', /^0:0\d · もう一度で終わる$/.test(running), running)
      await press(page)
      const [pot, ...others] = await potsOf(page)
      const clays = pot!.fronts.map((f) => f.filter((c, i) => c - (f[i - 1] ?? -9) > 3).length)
      check('the second time ends it', (await said(page)) === '声を刻みました' && others.length === 0, await said(page))
      check('the microphone is let go of', await page.evaluate(() => window.booth!.tracks.length === 1 && window.booth!.tracks[0]!.readyState === 'ended' && window.guraph!.contacts.length === 0))
      check('one line of jade with a splinter of glass', clays[1] === 1 && clays[0]! <= 1 && clays.slice(2).every((n) => n === 0) && pot!.kindled, clays)
      await page.evaluate(() => void window.guraph!.workshop.undo())
      check('one step back and it was never sung', JSON.stringify(await potsOf(page)) === JSON.stringify(before))

      // Nobody sings, nobody is allowed to, nothing to sing into.
      const room = await roomOf(page)
      await press(page)
      await page.waitForTimeout(1000)
      await press(page)
      check('silence leaves nothing', (await said(page)) === '声が聞こえませんでした' && (await roomOf(page)) === room, await said(page))
      await page.evaluate(() => void window.guraph!.workshop.sink(window.guraph!.workshop.world.vessels[0]!.id))
      await press(page)
      await page.waitForTimeout(600)
      const raised = await potsOf(page)
      check('an empty floor grows a vessel to be sung into', raised.length === 1 && raised[0]!.name === '声' && raised[0]!.beats === 8, raised.map((p) => p.name))
      await page.keyboard.press('KeyU')
      check('which goes when nobody has', (await potsOf(page)).length === 0)
      await page.evaluate(() => (navigator.mediaDevices.getUserMedia = async () => Promise.reject(new DOMException('no', 'NotAllowedError'))))
      await page.keyboard.press('KeyU')
      await page.waitForTimeout(100)
      check('without a microphone it says so and nothing else happens', (await said(page)) === 'マイクが使えないので、声は刻めません' && (await page.evaluate(() => window.guraph!.contacts.length === 0)) && (await potsOf(page)).length === 0, await said(page))
      await page.close()
    }
  },

  /** How many bits the night needs. Prints a table instead of judging. */
  async bitrate() {
    const page = await openPage('/dev/kiln.html?bench')
    await page.waitForFunction(() => window.kiln)
    const keep = [100, 175]
    for (const [width, height, rates] of [[1920, 1080, [8, 16, 24, 40, 60, 90]], [3840, 2160, [40, 80, 120, 160, 240]]] as const)
      for (const world of ['night', 'fixture'])
        for (const mbps of rates) {
          const name = `rate-${height}-${world}-${mbps}`
          await film(page, name, { world, width, height, density: 0, bitrate: mbps * 1e6, only_first: 3, keep })
          for (const [i, k] of keep.entries()) {
            const c = compare(`${OUT}/${name}.mp4`, `${OUT}/${name}.rgba`, k, i, width, height)
            console.log(`    #${k}  dark ${(c.dark * 100).toFixed(0)} % of the picture  tone off by ${c.tone.toFixed(2)}/255  grain kept ${(c.grain * 100).toFixed(0)} %  flattened ${(c.flat * 100).toFixed(1)} %`)
          }
          if (!keep_) discard()
        }
    await page.close()
  },
}

function discard(): void {
  const rest = [...new Set(made.splice(0))].filter((f) => existsSync(f))
  if (rest.length) execFileSync('trash', rest)
}

try {
  for (const name of steps.length ? steps : Object.keys(STEPS).filter((s) => s !== 'bitrate')) {
    console.log(name)
    const step = STEPS[name]
    if (!step) throw new Error(`no such step: ${name}`)
    await step()
  }
} finally {
  await browser.close()
  if (!keep_) discard()
}
console.log(failed ? `${failed} failed` : 'all good')
process.exit(failed ? 1 : 0)
