/** Play a world into a WAV file and say what it sounds like in numbers. Nothing reaches the speakers. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { renderWorld } from '../src/audio/offline.ts'
import { toWav } from '../src/audio/wav.ts'
import { unpackWorld } from '../src/core/pack.ts'
import { bandPower, spectrogram, toPng } from './ear.ts'
import { STUDIES } from './studies.ts'

const { values } = parseArgs({
  options: {
    world: { type: 'string' }, study: { type: 'string', default: 'fixture' }, seconds: { type: 'string', default: '20' },
    out: { type: 'string' }, spectrogram: { type: 'boolean', default: false },
  },
})
const world = values.world ? await unpackWorld(readFileSync(values.world, 'utf8')) : STUDIES[values.study]?.()
if (!world) throw new Error(`unknown study: ${values.study} (${Object.keys(STUDIES).join(', ')})`)
const seconds = Number(values.seconds)
const out = values.out ?? `out/${values.world ? 'world' : values.study}.wav`

renderWorld(world, 1)
const started = performance.now()
const { left, right, sampleRate, events } = renderWorld(world, seconds)
const took = (performance.now() - started) / 1000
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, toWav(left, right, sampleRate))

let peak = 0
let lr = 0
let ll = 0
let rr = 0
let bad = 0
for (let i = 0; i < left.length; i++) {
  const l = left[i]!
  const r = right[i]!
  if (!Number.isFinite(l + r)) bad++
  peak = Math.max(peak, Math.abs(l), Math.abs(r))
  lr += l * r
  ll += l * l
  rr += r * r
}
const loud = execFileSync('sh', ['-c', 'ffmpeg -hide_banner -nostats -i "$0" -af ebur128=peak=true -f null - 2>&1 | tail -20', out], { encoding: 'utf8' })
const pickNumber = (label: RegExp): string => loud.match(label)?.[1] ?? '?'
const bands: [string, number, number][] = [['sub', 20, 80], ['low', 80, 250], ['mid', 250, 1000], ['high', 1000, 4000], ['air', 4000, 16000]]
const db = (x: number): string => (10 * Math.log10(x + 1e-12)).toFixed(1)
console.log(JSON.stringify({
  out, seconds, realtime: `${(took / seconds).toFixed(3)} of real time`, bad, peakDb: (20 * Math.log10(peak + 1e-9)).toFixed(2),
  lufs: pickNumber(/I:\s+(-?[\d.]+|-inf) LUFS/), truePeak: pickNumber(/Peak:\s+(-?[\d.]+|-inf) dBFS/),
  range: pickNumber(/LRA:\s+(-?[\d.]+) LU/), correlation: (lr / Math.sqrt(ll * rr + 1e-12)).toFixed(2),
  bandsDb: Object.fromEntries(bands.map(([name, lo, hi]) => [name, db(bandPower(left, sampleRate, lo, hi))])),
  events: events.map((e) => `${e.kind}${'id' in e ? e.id : 'link' in e ? e.link : ''}@${e.beat.toFixed(1)}`).join(' ').slice(0, 400),
}, null, 1))
if (values.spectrogram) {
  const png = out.replace(/\.wav$/, '.png')
  writeFileSync(png, toPng(spectrogram(left, sampleRate), 1400, 560))
  console.log(png)
}
