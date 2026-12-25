/**
 * What a piece sounds like, for those who cannot turn the speakers on.
 *
 *   node tools/piece.ts <name> [--beats 128] [--section 16] [--score] [--out dir] [--wav]
 *
 * Prints what the AI's ear hears, section by section, and draws the whole take: time across, pitch up.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { toPng } from '../server/png.ts'
import { toWav } from '../src/audio/wav.ts'
import { spectrogram } from '../src/link/ear.ts'
import { type Take, inWords, measure, perform } from '../src/link/hear.ts'
import { worldInWords } from '../src/link/words.ts'
import { PIECES } from '../src/pieces/index.ts'

const [name, ...rest] = process.argv.slice(2)
const flag = (key: string): string | undefined => {
  const i = rest.indexOf(`--${key}`)
  return i < 0 ? undefined : (rest[i + 1] ?? '')
}
const piece = PIECES.find((p) => p.id === name)
if (!piece) {
  console.error(`usage: node tools/piece.ts <${PIECES.map((p) => p.id).join('|')}> [--beats n] [--section n] [--score] [--out dir] [--wav]`)
  process.exit(2)
}
const out = flag('out') ?? 'out/pieces'
const world = piece.make()
const seconds = (Number(flag('beats') ?? 128) * 60) / world.bpm
if (rest.includes('--score')) console.log(worldInWords(world))
const started = performance.now()
const take = perform(world, seconds)
const spent = (performance.now() - started) / 1000
console.log(inWords(world, take, measure(take, world.bpm)))

const section = Number(flag('section') ?? 16)
const size = Math.round((section * 60 * take.rate) / world.bpm)
console.log(`\n${section} 拍ごと    LUFS   最大   帯域（地鳴り 低 中低 中高 高 空気, dB）      重心  詰まり ざらつき 打点/拍  音名`)
for (let at = 0, i = 0; at + size / 2 < take.left.length; at += size, i++) {
  const part: Take = { ...take, left: take.left.slice(at, at + size), right: take.right.slice(at, at + size) }
  const h = measure(part, world.bpm)
  const dB = (x: number): string => (10 * Math.log10(x + 1e-9)).toFixed(0).padStart(4)
  console.log(
    `${String(i * section).padStart(5)}–${String((i + 1) * section).padEnd(5)} ${h.loudness.toFixed(1).padStart(6)} ${h.peakDb.toFixed(1).padStart(6)}   ${h.bands.map(dB).join('')}   ${String(Math.round(h.centroid)).padStart(6)}  ${h.fullness.toFixed(2)}   ${h.roughness.toFixed(2)}   ${h.onsetsPerBeat.toFixed(1).padStart(5)}   ${h.notes.slice(0, 6).join(' ')}`,
  )
}
console.log(`\n書き出し ${seconds.toFixed(0)} 秒ぶんに ${spent.toFixed(1)} 秒`)
mkdirSync(out, { recursive: true })
const [w, h] = [1800, 600]
const rgb = spectrogram(take.left.map((l, i) => (l + take.right[i]!) / 2), take.rate, w, h)
writeFileSync(join(out, `${name}.png`), toPng(rgb, w, h))
if (rest.includes('--wav')) writeFileSync(join(out, `${name}.wav`), new Uint8Array(toWav(take.left, take.right, take.rate)))
