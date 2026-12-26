import { ENGINE_LATENCY, Engine, type EngineEvent } from '../audio/engine.ts'
import { mirror } from '../audio/messages.ts'
import type { World } from '../core/contract.ts'
import { clamp } from '../core/math.ts'
import { noteName } from '../trace/units.ts'
import { partials, spectrumAt } from './ear.ts'

/** Listening for somebody who has no ears: the piece is played silently, and what it sounds like is put into words. */
export interface Take {
  left: Float32Array
  right: Float32Array
  rate: number
  events: EngineEvent[]
  /** What each vessel put into the room as the ear weighs it, before the master. What was poured away counts for the one it was poured into. */
  given: Map<number, number>
}

const RATE = 48000

export function perform(world: World, seconds: number): Take {
  const engine = new Engine(RATE)
  for (const m of mirror(world)) engine.post(m)
  engine.post({ kind: 'play' })
  engine.process(new Float32Array(ENGINE_LATENCY), new Float32Array(ENGINE_LATENCY))
  const n = Math.round(seconds * RATE)
  const [left, right] = [new Float32Array(n), new Float32Array(n)]
  engine.process(left, right)
  return { left, right, rate: RATE, events: engine.drain(), given: engine.given() }
}

/** ITU-R BS.1770 at 48 kHz: a shelf for the head, a high-pass for how little deep notes count. */
function weighted(x: Float32Array): Float32Array {
  const stages = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  ] as const
  let y = x
  for (const [b0, b1, b2, a1, a2] of stages) {
    const out = new Float32Array(y.length)
    let [z1, z2] = [0, 0]
    for (let i = 0; i < y.length; i++) {
      const s = y[i]!
      const o = b0 * s + z1
      z1 = b1 * s - a1 * o + z2
      z2 = b2 * s - a2 * o
      out[i] = o
    }
    y = out
  }
  return y
}

const lufs = (power: number): number => -0.691 + 10 * Math.log10(power + 1e-12)
const db = (power: number): number => 10 * Math.log10(power + 1e-12)

const BANDS = [
  ['地鳴り', 20, 60], ['低', 60, 250], ['中低', 250, 800], ['中高', 800, 3000], ['高', 3000, 8000], ['空気', 8000, 18000],
] as const

export interface Heard {
  /** Integrated loudness. */
  loudness: number
  peakDb: number
  /** Loudness of each bar of four beats. */
  bars: number[]
  /** Share of the power per band, summing to 1. */
  bands: number[]
  centroid: number
  /** 0 a pure tone … 1 white noise. Distortion alone does not raise it: what it adds is harmonics, not noise. */
  roughness: number
  /** 0 a single partial … 1 every twelfth of an octave filled alike. */
  fullness: number
  /** 0 mono … 1 the sides have nothing in common. */
  width: number
  onsetsPerBeat: number
  notes: string[]
}

export function measure(take: Take, bpm: number): Heard {
  const { left, right, rate } = take
  const n = left.length
  const [kl, kr] = [weighted(left), weighted(right)]
  const hop = Math.round(rate * 0.1)
  const steps = Math.floor(n / hop)
  const energy = new Float64Array(steps)
  for (let s = 0; s < steps; s++) for (let i = s * hop; i < (s + 1) * hop; i++) energy[s]! += (kl[i]! ** 2 + kr[i]! ** 2) / hop
  const blocks: number[] = []
  for (let s = 0; s + 4 <= steps; s++) blocks.push((energy[s]! + energy[s + 1]! + energy[s + 2]! + energy[s + 3]!) / 4)
  const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  const loud = blocks.filter((p) => lufs(p) > -70)
  const gate = lufs(mean(loud)) - 10
  const loudness = loud.length ? lufs(mean(loud.filter((p) => lufs(p) > gate))) : -Infinity

  let peak = 0
  let [ll, rr, lr] = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const [l, r] = [left[i]!, right[i]!]
    peak = Math.max(peak, Math.abs(l), Math.abs(r))
    ll += l * l
    rr += r * r
    lr += l * r
  }

  const bar = (4 * 60 * rate) / bpm / hop
  const bars: number[] = []
  for (let b = 0; (b + 0.5) * bar < steps; b++) bars.push(lufs(mean(Array.from(energy.subarray(Math.round(b * bar), Math.min(steps, Math.round((b + 1) * bar)))))))

  const mono = left.map((l, i) => (l + right[i]!) / 2)
  const size = 4096
  const bands = new Float64Array(BANDS.length)
  const steps12 = Math.floor(12 * Math.log2(12000 / 100))
  let [weight, sum, flat, flatWeight, full, fullWeight] = [0, 0, 0, 0, 0, 0]
  const looks = Math.min(160, Math.max(8, Math.floor(n / size)))
  for (let k = 0; k < looks; k++) {
    const s = spectrumAt(mono, ((k + 0.5) / looks) * n, size)
    let [logs, powers, count] = [0, 0, 0]
    const fine = new Float64Array(steps12)
    for (let i = 1; i < s.length; i++) {
      const hz = (i * rate) / size
      const p = s[i]! ** 2
      const step = Math.floor(12 * Math.log2(hz / 100))
      if (step >= 0 && step < steps12) fine[step]! += p
      const band = BANDS.findIndex(([, lo, hi]) => hz >= lo && hz < hi)
      if (band >= 0) bands[band]! += p
      // Ears weigh octaves, not hertz.
      if (hz > 40 && hz < 16000) {
        weight += p
        sum += p * Math.log2(hz)
      }
      if (hz > 200 && hz < 8000) {
        logs += Math.log(p + 1e-14)
        powers += p + 1e-14
        count++
      }
    }
    flat += (Math.exp(logs / count) / (powers / count)) * powers
    flatWeight += powers
    const amplitude = Math.sqrt(fine.reduce((a, b) => a + b, 0))
    full += spread(fine) * amplitude
    fullWeight += amplitude
  }
  const total = bands.reduce((a, b) => a + b, 0) || 1

  return {
    loudness, peakDb: 20 * Math.log10(peak + 1e-9), bars, bands: Array.from(bands, (b) => b / total),
    centroid: weight > 0 ? 2 ** (sum / weight) : 0, roughness: flatWeight > 0 ? Math.sqrt(flat / flatWeight) : 0,
    fullness: fullWeight > 0 ? full / fullWeight : 0,
    width: clamp(1 - lr / Math.sqrt(ll * rr + 1e-12), 0, 1),
    onsetsPerBeat: onsets(mono, rate) / ((n / rate) * (bpm / 60)), notes: heardNotes(mono, rate),
  }
}

/** Entropy of the amplitudes, as a share of the most there could be. */
function spread(powers: Float64Array): number {
  const sum = powers.reduce((a, p) => a + Math.sqrt(p), 0)
  if (sum <= 0) return 0
  let entropy = 0
  for (const p of powers) {
    const share = Math.sqrt(p) / sum
    if (share > 0) entropy -= share * Math.log(share)
  }
  return entropy / Math.log(powers.length)
}

/** Moments at which the spectrum suddenly gains energy. */
function onsets(x: Float32Array, rate: number): number {
  const [size, hop] = [1024, 256]
  const frames = Math.floor((x.length - size) / hop)
  const flux = new Float32Array(Math.max(0, frames))
  let before = new Float64Array(24)
  for (let f = 0; f < frames; f++) {
    const s = spectrumAt(x, f * hop + size / 2, size)
    const now = new Float64Array(24)
    for (let i = 1; i < s.length; i++) now[Math.min(23, Math.floor(2.7 * Math.log2(i)))]! += s[i]! ** 2
    for (let b = 0; b < 24; b++) {
      now[b] = Math.log10(now[b]! + 1e-8)
      flux[f]! += Math.max(0, now[b]! - before[b]!)
    }
    before = now
  }
  let count = 0
  let last = -Infinity
  for (let f = 2; f < frames - 2; f++) {
    let around = 0
    let m = 0
    for (let k = Math.max(0, f - 14); k < Math.min(frames, f + 15); k++, m++) around += flux[k]!
    const isPeak = flux[f]! >= flux[f - 1]! && flux[f]! > flux[f + 1]! && flux[f]! >= flux[f - 2]! && flux[f]! >= flux[f + 2]!
    if (isPeak && flux[f]! > 1.6 * (around / m) + 0.7 && (f - last) * hop > 0.045 * rate) {
      count++
      last = f
    }
  }
  return count
}

function heardNotes(x: Float32Array, rate: number): string[] {
  const weights = new Map<string, number>()
  const seconds = x.length / rate
  const looks = Math.min(24, Math.max(4, Math.floor(seconds)))
  for (let k = 0; k < looks; k++) {
    const found = partials(x, rate, ((k + 0.5) / looks) * seconds, 6)
    const top = found[0]?.db ?? -120
    for (const p of found) {
      if (p.db < -58 || p.db < top - 24 || p.hz > 5000) continue
      const name = noteName(p.hz).replace(/[+−]\d+$/, '')
      weights.set(name, (weights.get(name) ?? 0) + 10 ** (p.db / 40))
    }
  }
  return [...weights].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name]) => name)
}

const BLOCKS = '▁▂▃▄▅▆▇█'
const sparkline = (levels: readonly number[]): string => {
  const top = Math.max(...levels.filter(Number.isFinite), -60)
  return levels.map((l) => BLOCKS[clamp(Math.round(7 + (l - top) / 4), 0, 7)]).join('')
}
const signed = (x: number, digits = 1): string => {
  if (!Number.isFinite(x)) return '−∞'
  const text = Math.abs(x).toFixed(digits)
  return x < 0 && Number(text) !== 0 ? `−${text}` : text
}

export function inWords(world: World, take: Take, heard: Heard): string {
  const seconds = take.left.length / take.rate
  const beats = seconds * (world.bpm / 60)
  const who = (id: number): string => `#${id} ${world.vessels.find((v) => v.id === id)?.name ?? '?'}`
  const lines = [`${Math.round(beats)} 拍（${seconds.toFixed(1)} 秒）を、頭から聴きました。`]
  if (!(heard.loudness > -60)) return [...lines, ...silence(world)].join('\n')

  const real = heard.bars.filter((b) => b > -70)
  lines.push(
    `音量  ${signed(heard.loudness)} LUFS  最大 ${signed(heard.peakDb)} dB  小節ごとの幅 ${(Math.max(...real) - Math.min(...real)).toFixed(1)} dB`,
    `流れ  ${sparkline(heard.bars)}（一文字が 4 拍）`,
    `帯域  ${BANDS.map(([name, lo], i) => `${name}(${lo < 1000 ? lo : `${lo / 1000}k`}〜) ${signed(db(heard.bands[i]!), 0)}`).join('  ')}  dB`,
    `質感  ${heard.centroid < 150 ? '暗い' : heard.centroid < 420 ? '落ち着いた明るさ' : heard.centroid < 1200 ? '明るい' : 'とても明るい'}（重心 ${Math.round(heard.centroid)} Hz）  ${heard.fullness < 0.6 ? '隙間が多い' : heard.fullness < 0.8 ? '倍音が厚い' : '隙間なく詰まっている'}（${heard.fullness.toFixed(2)}）  ${heard.roughness < 0.08 ? '澄んでいる' : heard.roughness < 0.25 ? '少しざらつく' : 'ざらざらしている'}（${heard.roughness.toFixed(2)}）  左右の広がり ${heard.width.toFixed(2)}  打点 ${heard.onsetsPerBeat.toFixed(1)} 回/拍`,
    `音名  ${heard.notes.join(' ') || '—'}`,
  )
  const strongest = Math.max(...take.given.values(), 1e-12)
  const shares = [...take.given].sort((a, b) => b[1] - a[1])
  const share = ([id, p]: [number, number]): string => {
    if (p > strongest * 1e-7) return `${who(id)} ${signed(db(p / strongest), 0)} dB`
    const into = world.links.find((l) => l.kind === 'water' && l.from === id)
    return into ? `${who(id)} は #${into.to} を通して鳴る` : `${who(id)} 無音`
  }
  if (shares.length > 1) lines.push(`器    ${shares.map(share).join('  ')}（いちばん大きい器を 0 として）`)
  const fire = take.events.flatMap((e) => {
    const at = `${e.beat.toFixed(0)} 拍`
    if (e.kind === 'ignite') return [`${at} ${who(e.id)} が燃える`]
    if (e.kind === 'out') return [`${at} ${who(e.id)} が燃え尽きる`]
    return e.kind === 'end' ? [`${at} 曲が終わる`] : []
  })
  if (fire.length > 0) lines.push(`火    ${fire.slice(0, 16).join('、')}${fire.length > 16 ? ` …ほか ${fire.length - 16} 件` : ''}`)
  const advice = advise(world, take, heard)
  if (advice.length > 0) lines.push('気になる所', ...advice.map((a) => `- ${a}`))
  return lines.join('\n')
}

function silence(world: World): string[] {
  if (world.vessels.length === 0) return ['何も鳴っていません。器がまだ一つもありません。raise ですくい上げてください']
  if (!world.vessels.some((v) => v.kindled)) return ['何も鳴っていません。始めに燃える器がありません。fire で灯してください']
  return ['何も鳴っていません。燃えている器の壁が滑らかなままです。lay で音を盛ってください']
}

function advise(world: World, take: Take, h: Heard): string[] {
  const [rumble, low, , , high, air] = h.bands as [number, number, number, number, number, number]
  const said: string[] = []
  if (rumble > 0.45) said.push('60 Hz より下に力が集まっています。小さなスピーカーでは聞こえず、ほかの音を押しのけます。低い音を減らすか、1 オクターブ上げるか、輪郭の足元を細くしてください')
  else if (rumble + low > 0.86) said.push('低音に偏っています。中ほどから上の音を足すか、低い器の輪郭の足元を細くしてください')
  if (rumble + low < 0.02) said.push('低い支えがありません。意図でなければ、COPPER か ONYX を低い所に少し置くと落ち着きます')
  if (high + air > 0.4) said.push('高い音が強く、耳に刺さります。高い所の盛りを薄くするか、輪郭の口元を細くしてください')
  if (h.onsetsPerBeat > 9) said.push('打点が詰まりすぎて、一つ一つが聞こえません。間を空けると、残した音が際立ちます')
  const shares = [...take.given].sort((a, b) => b[1] - a[1])
  const [first, second] = shares
  if (first && second && first[1] > second[1] * 16 && second[1] > 0) said.push(`#${first[0]} だけが飛び抜けて大きく、ほかの器が隠れています`)
  const real = h.bars.filter((b) => b > -70)
  const same = world.vessels.filter((v) => v.kindled).every((v, _, all) => v.beats === all[0]!.beats)
  if (real.length >= 6 && Math.max(...real) - Math.min(...real) < 1.5)
    said.push(`最初から最後まで同じ厚みです。${same && world.vessels.length > 1 ? '器の拍数を変えて重なりをずらすか、' : ''}burn と火の道で、出入りを作れます`)
  if (h.width < 0.03 && world.vessels.length > 1) said.push('ほとんど真ん中に集まっています。器を左右に離すと広がります')
  return said
}
