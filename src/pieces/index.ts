import type { World } from '../core/contract.ts'
import { calm } from './calm.ts'
import { glow } from './glow.ts'
import { hail } from './hail.ts'
import { tides } from './tides.ts'

export interface Piece {
  id: string
  title: string
  /** What to expect, in a few words. */
  note: string
  make(): World
}

/** From smooth to rough. */
export const PIECES: readonly Piece[] = [
  { id: 'calm', title: '凪', note: '息と硝子', make: calm },
  { id: 'tides', title: '潮汐', note: '遅れてくる和音', make: tides },
  { id: 'hail', title: '電霰', note: '割れた拍', make: hail },
  { id: 'glow', title: '白熱', note: '雑音', make: glow },
]
