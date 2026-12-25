/**
 * Bakes for real, in a muted headless Chrome, and has somebody else (ffmpeg, ffprobe) read the results.
 *
 *   PORT=4670 npx vite &
 *   node test/kiln/bake.ts [step ...]        without steps: everything but `bitrate`
 *
 * What it makes goes to out/kiln and into the trash when it has been checked; --keep leaves it there.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { type Page, chromium } from 'playwright-core'
import type { Bench } from '../../dev/kiln.ts'

declare global {
  interface Window {
    kiln?: Bench
  }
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

async function openPage(path: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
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
  const rest = made.splice(0).filter((f) => existsSync(f))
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
void checkFilm
console.log(failed ? `${failed} failed` : 'all good')
process.exit(failed ? 1 : 0)
