/**
 * What the generator makes, by the dozen, for those who cannot turn the speakers on.
 *
 *   node tools/grow.ts [--moods 0.05,0.4,0.7,0.95] [--seeds 6] [--from 1] [--seconds 40] [--png]
 *
 * One line per piece, then how loud each kind of part came out, so that the parts can be weighed against each other.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { toPng } from '../server/png.ts'
import { CLAY_SPECS } from '../src/core/contract.ts'
import { grow } from '../src/grow/grow.ts'
import { spectrogram } from '../src/link/ear.ts'
import { measure, perform } from '../src/link/hear.ts'

interface Job { seed: number; mood: number }
interface Row extends Job { line: string; parts: [string, number][] }

const flag = (key: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${key}`)
  return i < 0 ? fallback : (process.argv[i + 1] ?? fallback)
}

function hear({ seed, mood }: Job, seconds: number, png: boolean): Row {
  const world = grow(seed, mood)
  const take = perform(world, seconds)
  const h = measure(take, world.bpm)
  const real = h.bars.filter((b) => b > -70)
  const dB = (x: number): string => (10 * Math.log10(x + 1e-9)).toFixed(0).padStart(4)
  const loudest = Math.max(...take.given.values())
  const parts = world.vessels.map((v): [string, number] => {
    const poured = world.links.some((l) => l.kind === 'water' && l.from === v.id && l.amount > 0.7)
    const kind = `${CLAY_SPECS[v.body]!.key}${v.speed > 8 ? '*' : ''}/${v.beats}${v.kindled ? '' : world.links.some((l) => l.kind === 'water' && l.to === v.id) ? '~' : '…'}`
    return [kind + (poured ? '→' : ''), 10 * Math.log10(take.given.get(v.id)! / loudest + 1e-9)]
  })
  if (png) {
    mkdirSync('out/grow', { recursive: true })
    writeFileSync(`out/grow/${mood}-${seed}.png`, toPng(spectrogram(take.left.map((l, i) => (l + take.right[i]!) / 2), take.rate, 1200, 360), 1200, 360))
  }
  const line =
    `${mood.toFixed(2)} ${String(seed).padStart(4)} ${world.title.padEnd(4, '　')} ${String(world.bpm).padStart(3)} ${world.scale.padEnd(9)} ` +
    `${h.loudness.toFixed(1).padStart(6)} ${h.peakDb.toFixed(1).padStart(5)} 幅${(Math.max(...real) - Math.min(...real)).toFixed(0).padStart(3)} 底${Math.min(...h.bars).toFixed(0).padStart(4)}  ${h.bands.map(dB).join('')}  ` +
    `${h.roughness.toFixed(2)} ${h.fullness.toFixed(2)} ${h.onsetsPerBeat.toFixed(1).padStart(4)}  ${parts.map(([k, p]) => `${k} ${p.toFixed(0)}`).join('  ')}`
  return { seed, mood, line, parts }
}

if (!isMainThread) {
  const { jobs, seconds, png } = workerData as { jobs: Job[]; seconds: number; png: boolean }
  for (const job of jobs) parentPort!.postMessage(hear(job, seconds, png))
} else {
  const moods = flag('moods', '0.05,0.4,0.7,0.95').split(',').map(Number)
  const [from, seeds, seconds] = [Number(flag('from', '1')), Number(flag('seeds', '6')), Number(flag('seconds', '40'))]
  const jobs = moods.flatMap((mood) => Array.from({ length: seeds }, (_, i) => ({ mood, seed: from + i })))
  const hands = 6
  const rows: Row[] = []
  await Promise.all(Array.from({ length: hands }, (_, h) => new Promise<void>((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { jobs: jobs.filter((_, i) => i % hands === h), seconds, png: process.argv.includes('--png') } })
    worker.on('message', (row: Row) => rows.push(row))
    worker.on('error', fail)
    worker.on('exit', () => done())
  })))
  rows.sort((a, b) => a.mood - b.mood || a.seed - b.seed)
  console.log('荒さ  種  名        拍  音階         LUFS  最大  幅   底    地鳴 低 中低 中高 高 空気  ざら 詰まり 打点  器（いちばん大きい器を 0 dB として）')
  for (const row of rows) console.log(row.line)
}
