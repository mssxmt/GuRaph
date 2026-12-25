import { CLAY_SPECS, MAX_VESSELS, PROFILE_N, type Runtime, type Vessel, type World } from '../core/contract.ts'
import { frac } from '../core/math.ts'
import { scaleSpec, teethOf } from '../core/pitch.ts'
import { noteName } from '../trace/units.ts'
import { barred, gridOf, rangeOf, readWall } from './notation.ts'

const ROOTS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const MOST_LINES = 40

const short = (x: number): string => String(Math.round(x * 100) / 100)

export function roomInWords(world: World, runtime?: Runtime): string {
  const parts = [
    `「${world.title || '無題'}」 ${short(world.bpm)} BPM  ${ROOTS[world.root]} ${scaleSpec(world.scale).name}（${world.scale}）  響き ${short(world.space)}  暗さ ${world.dusk === null ? '火に任せる' : short(world.dusk)}`,
  ]
  if (runtime) parts.push(runtime.playing ? `演奏中  ${runtime.beat.toFixed(1)} 拍目` : '止まっている')
  parts.push(`器 ${world.vessels.length} / ${MAX_VESSELS}`)
  return parts.join('\n')
}

export function vesselInWords(vessel: Vessel, world: World, runtime?: Runtime): string {
  const now = runtime?.vessels.get(vessel.id)
  const fire = now?.burning
    ? `燃えている（${Number.isFinite(now.turnsLeft) ? `あと ${now.turnsLeft.toFixed(1)} 周` : '消されるまで'}、いま ${(frac(now.phase) * vessel.beats).toFixed(1)} 拍目）`
    : vessel.kindled ? '曲の始めに燃える' : '火は無い'
  const lines = [
    `#${vessel.id} ${vessel.name}  x ${short(vessel.x)} z ${short(vessel.z)}  ${short(vessel.beats)} 拍で一周  高さ ${short(vessel.height)}（${rangeOf(vessel)}）  ${fire}${vessel.burn > 0 ? `  ${vessel.burn} 周で燃え尽きる` : ''}`,
  ]
  const traits: string[] = [`濡れ ${short(vessel.wet)}`, `熱 ${short(vessel.heat)}`]
  if (vessel.speed !== 1) traits.push(`回転 ×${short(vessel.speed)}`)
  if (vessel.twist !== 0) traits.push(`ねじれ ${short(vessel.twist)}`)
  if (vessel.lean !== 0) traits.push(`芯のずれ ${short(vessel.lean)}`)
  if (vessel.offset !== 0) traits.push(`始まり +${short(vessel.offset * vessel.beats)} 拍`)
  if (vessel.shift !== 0) traits.push(`移調 ${vessel.shift > 0 ? '+' : ''}${vessel.shift}`)
  const radii = Array.from({ length: 6 }, (_, i) => short(vessel.profile[Math.round((i / 5) * (PROFILE_N - 1))]!))
  lines.push(`   ${traits.join('  ')}  輪郭 [${radii.join(', ')}]`)
  lines.push(...wallInWords(vessel, world))
  return lines.join('\n')
}

export function wallInWords(vessel: Vessel, world: World, only?: number): string[] {
  const steps = gridOf(vessel.beats)
  const wall = readWall(vessel, world, steps).filter((l) => only === undefined || l.clay === only)
  if (wall.length === 0) return ['   （滑らか。まだ何も盛られていない）']
  const group = steps >= vessel.beats * 4 ? steps / Math.max(1, vessel.beats) : 4
  const lines: string[] = []
  let clay = -1
  for (const l of wall.slice(0, MOST_LINES)) {
    if (l.clay !== clay) {
      clay = l.clay
      lines.push(`   ${CLAY_SPECS[clay]!.key} ${CLAY_SPECS[clay]!.name}`)
    }
    lines.push(`     ${noteName(l.hz).padEnd(4)} |${barred(l.text, Math.max(2, Math.round(group)))}|${l.loose > 0 ? `  ほかに刻みの間の打点 ${l.loose}` : ''}`)
  }
  if (wall.length > MOST_LINES) lines.push(`     …ほかに ${wall.length - MOST_LINES} 行`)
  return lines
}

export function teethInWords(vessel: Vessel, world: World): string {
  const teeth = teethOf(vessel, world)
  return `   歯 ${Array.from(teeth.hz, (hz, k) => (k % 5 === 0 ? `${k}:${noteName(hz)}` : noteName(hz))).join(' ')}`
}

export function linksInWords(world: World): string {
  if (world.links.length === 0) return '結び目は無い'
  const who = (id: number): string => `#${id} ${world.vessels.find((v) => v.id === id)?.name ?? '?'}`
  const zones = { mouth: '熱', rim: 'ねじれ', body: 'ふくらみ', foot: '回転' }
  return world.links
    .map((l) => {
      const way = `${who(l.from)} → ${who(l.to)}`
      if (l.kind === 'fire') return `火 ${way}  ${short(l.beats)} 拍で届く${l.amount < 1 ? `  ${Math.round(l.amount * 100)} % で燃え移る` : ''}`
      if (l.kind === 'water') return `水 ${way}  ${Math.round(l.amount * 100)} % を注ぐ`
      return `風 ${way}  ${zones[l.zone]}を ${short(l.amount)} の深さで揺らす`
    })
    .join('\n')
}

export function worldInWords(world: World, runtime?: Runtime): string {
  return [
    roomInWords(world, runtime), '',
    ...world.vessels.flatMap((v) => [vesselInWords(v, world, runtime), '']),
    linksInWords(world),
  ].join('\n')
}
