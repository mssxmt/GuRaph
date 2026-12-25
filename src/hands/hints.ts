import type { Element, LinkKind, Zone } from '../core/contract.ts'
import type { Hit } from './pick.ts'
import type { Held } from './tray.ts'

/** Everything a hand can do, by the name under which its use is counted. */
export type Deed =
  | 'knead' | 'fold' | 'knock' | 'shape' | 'twist' | 'stretch' | 'move' | 'throw' | 'merge' | 'copy' | 'lean' | 'transpose' | 'tune' | 'beats' | 'late' | 'look'
  | 'scan' | 'lay' | 'chord' | 'rope' | 'chatter' | 'tear' | 'raise' | 'smooth' | 'pour' | 'space' | 'kindle' | 'heat' | 'trail' | 'burn' | 'dusk'
  | 'spin' | 'blow' | 'tempo' | 'scrape' | 'cut' | 'sink' | 'amount'

export interface Hint {
  deed: Deed
  words: string
}

/** After this many times nobody needs to be told. */
export const LEARNT = 5

const WORDS: Readonly<Record<Deed, string>> = {
  knead: 'こねる　音が伸びる',
  fold: '揺すって揉む　模様が倍になる',
  knock: '叩く',
  shape: 'ふくらます　この高さが響く',
  twist: '捻る　和音がほどける',
  stretch: '伸ばす　音程がひらく',
  move: '動かす',
  throw: '放り投げる　割れて継がれる',
  merge: '重ねる　ひとつになる',
  copy: '⌥ で引く　もう一つ写す',
  lean: '⇧ で引く　芯がずれて拍がよれる',
  transpose: 'ずらす　音の高さが変わる',
  tune: '叩く　音階が替わる',
  beats: '広げる　拍が増える',
  late: '輪に沿って引く　頭がずれる',
  look: '回り込む',
  scan: '長く押す　波で確かめる',
  lay: '盛る　ここが鳴る',
  chord: '並べて盛る　和音になる',
  rope: '転がす　拍を刻む',
  chatter: '刻む　弾んで詰まる',
  tear: '外へ強く引く　ちぎれる',
  raise: 'すくい上げる　新しい器',
  smooth: '撫でる　静まる',
  pour: '隣の器へ引く　音を注ぐ',
  space: '撫でる　世界が響く',
  kindle: '火を入れる',
  heat: '上へ引く　灼ける',
  trail: '隣の器へなぞる　火の道',
  burn: '外へ引く　長く燃える',
  dusk: '上下に　部屋の明るさ',
  spin: '払う　速く回る',
  blow: '隣の器へ引く　動きを送る',
  tempo: '横へ　世界の速さ',
  scrape: '削る',
  cut: '縁を切る',
  sink: '押し続ける　床に還る',
  amount: '上下に　流れの太さ',
}
export const PUT_OUT = '火を消す'
export const wordsFor = (deed: Deed): string => WORDS[deed]
const DEED_BY_WORDS = new Map(Object.entries(WORDS).map(([deed, words]) => [words, deed as Deed]))
DEED_BY_WORDS.set(PUT_OUT, 'kindle')
/** Null for words that report something instead of teaching it. */
export const deedOf = (words: string): Deed | null => DEED_BY_WORDS.get(words) ?? null

/** What the wind shakes, by where it arrives. */
export const WIND_MOVES: Readonly<Record<Zone, string>> = { mouth: '熱が揺れる', rim: '捻りが揺れる', body: '胴が揺れる', foot: '速さが揺れる' }
export const LINK_WORDS: Readonly<Record<LinkKind, string>> = { fire: '火の道', water: '注ぐ', wind: '送る' }

const LAYING: Readonly<Record<Held['mark'], Deed>> = { line: 'lay', comb: 'chord', rope: 'rope', chatter: 'chatter' }
export const layingDeed = (mark: Held['mark']): Deed => LAYING[mark]

const ON_BODY: Readonly<Record<Element, readonly Deed[]>> = {
  hand: ['knead', 'fold', 'knock'],
  earth: [],
  water: ['smooth', 'pour'],
  fire: ['kindle', 'heat', 'trail'],
  wind: ['spin', 'blow'],
  void: ['scrape'],
}
const ON_FLOOR: Readonly<Record<Element, readonly Deed[]>> = {
  hand: ['look', 'scan'], earth: ['raise'], water: ['space'], fire: ['dusk'], wind: ['tempo'], void: ['scan'],
}

/** Keys that turn one deed into another. */
export type Keys = Readonly<{ shift: boolean; alt: boolean }>

/** What this hand can do right here, most important first. */
export function deedsAt(held: Held, hit: Hit, keys?: Keys): readonly Deed[] {
  const { element } = held
  switch (hit.kind) {
    case 'comb':
      return ['transpose', 'tune']
    case 'wheel':
      return element === 'wind' ? ['spin'] : element === 'fire' ? ['burn'] : ['beats', 'late']
    case 'link':
      return element === 'void' ? ['cut'] : ['amount']
    case 'ground':
      return ON_FLOOR[element]
    case 'sky':
      return ['look']
    case 'vessel':
      break
  }
  if (hit.zone === 'mouth') return element === 'water' ? ['pour', 'kindle'] : element === 'wind' ? ['blow', 'kindle'] : ['kindle']
  const onWheel = hit.zone === 'foot' && hit.point[1] <= 0
  if (hit.zone === 'foot') {
    if (element === 'void') return ['sink']
    if (element === 'hand' || (onWheel && element !== 'fire' && element !== 'wind')) {
      if (element === 'hand' && keys?.shift) return ['lean']
      return keys?.alt ? ['copy'] : ['move', 'throw', 'copy', 'lean']
    }
    if (element === 'fire') return ['trail', 'kindle']
  }
  if (element === 'hand' && hit.zone === 'rim') return ['twist', 'stretch']
  if (element === 'hand' && hit.edge !== 0) return ['shape']
  return element === 'earth' ? [LAYING[held.mark], 'tear'] : ON_BODY[element]
}

/** The first thing on offer here that has not become second nature yet. */
export function hintAt(
  held: Held, hit: Hit, burning: boolean, uses: Readonly<Partial<Record<Deed, number>>>, always = false, keys?: Keys,
): Hint | null {
  const deeds = deedsAt(held, hit, keys)
  const deed = deeds.find((d) => (uses[d] ?? 0) < LEARNT) ?? (always ? deeds[0] : undefined)
  if (!deed) return null
  return { deed, words: deed === 'kindle' && burning ? PUT_OUT : WORDS[deed] }
}
