import type { ClayId, Element, Mark, Tile } from '../core/contract.ts'
import { Batch, type GL, type Program, instanced } from './gl.ts'
import { GOTHIC, Lettering, MONO } from './lettering.ts'
import { LABEL_FRAG, LABEL_VERT, SPECIMEN, TILE_FRAG, TILE_VERT } from './shaders/tiles.ts'

export interface TileLayer {
  /** Over the finished picture, with premultiplied blending already switched on. */
  draw(tiles: readonly Tile[], css: readonly [number, number, number], paper: readonly [number, number], bloomGain: number): void
}

const ELEMENTS: readonly Element[] = ['hand', 'earth', 'water', 'fire', 'wind', 'void']
const MARKS: readonly Mark[] = ['line', 'comb', 'rope', 'chatter']
const CLAY_KEYS = 'QWERTY'
const MARK_KEYS = 'ASDF'

/** The letter or figure on the keyboard that takes this tile in hand. */
export function keyOf(face: Tile['face']): string {
  if (face.kind === 'element') return String(ELEMENTS.indexOf(face.element) + 1)
  if (face.kind === 'clay') return CLAY_KEYS[face.clay]!
  return face.kind === 'mark' ? MARK_KEYS[MARKS.indexOf(face.mark)]! : ''
}

/** Which specimen stands for a tile and what it is made of. The lump of earth is always the clay that is held. */
export function specimenOf(face: Tile['face'], held: ClayId): readonly [specimen: number, clay: number] {
  if (face.kind === 'element') return [SPECIMEN[face.element], held]
  if (face.kind === 'clay') return [SPECIMEN.clay, face.clay]
  return face.kind === 'mark' ? [SPECIMEN[face.mark], face.clay] : [SPECIMEN.seal, held]
}

export function heldClay(tiles: readonly Tile[]): ClayId {
  let held: ClayId = 0
  let most = 0
  for (const { face, selected } of tiles)
    if (face.kind === 'clay' && selected > most) {
      most = selected
      held = face.clay
    }
  return held
}

export function createTiles(gl: GL, program: (name: string, vertex: string, fragment: string) => Program, unit: number): TileLayer {
  const piece = program('tile', TILE_VERT, TILE_FRAG)
  const label = program('label', LABEL_VERT, LABEL_FRAG)
  const pieces = new Batch(gl, 10, 24)
  const labels = new Batch(gl, 9, 48)
  const pieceVao = instanced(gl, pieces, [4, 4, 2])
  const labelVao = instanced(gl, labels, [4, 4, 1])
  const letters = new Lettering(gl, unit, 1024, 256)
  let scale = 0

  return {
    draw(tiles, css, paper, bloomGain) {
      const shown = tiles.filter((t) => t.alpha > 0.004)
      if (!shown.length) return
      const k = paper[0] / css[0]
      if (k !== scale) {
        scale = k
        letters.clear()
      }
      const held = heldClay(tiles)
      pieces.count = labels.count = 0
      let widest = 1
      for (const t of shown) {
        const seed = tiles.indexOf(t) * 0.377
        pieces.push(t.x, t.y, t.w, t.h, ...specimenOf(t.face, held), t.selected, t.hover, t.alpha, seed)
        widest = Math.max(widest, t.w)
        const small = t.w < t.h * 0.78 && t.glyph.length > 1
        const size = t.w * (t.face.kind === 'clay' ? 0.205 : small ? 0.262 : 0.30)
        const alpha = t.alpha * Math.min(1, 0.66 + 0.34 * t.selected + 0.24 * t.hover)
        const key = letters.word(keyOf(t.face), `500 ${(Math.max(9, t.w * 0.175) * k).toFixed(1)}px ${MONO}`)
        const gap = t.w * 0.085 * k
        // A name in the alphabet can be longer than its tile, and next to each other they ran into one another.
        const room = t.w * 1.1 * k - gap - key.w
        const fits = Math.min(1, room / letters.widthOf(t.glyph, `300 ${(size * k).toFixed(1)}px ${GOTHIC}`))
        const name = letters.word(t.glyph, `300 ${(size * fits * k).toFixed(1)}px ${GOTHIC}`)
        const base = (t.y + t.h - t.w * 0.045) * k
        const x = (t.x + t.w / 2) * k - (name.w + gap + key.w) / 2
        labels.push(Math.round(x), Math.round(base - name.rise), name.w, name.h, name.x, name.y, name.w, name.h, alpha)
        labels.push(Math.round(x + name.w + gap), Math.round(base - key.rise), key.w, key.h, key.x, key.y, key.w, key.h, alpha * 0.72)
      }
      letters.upload()
      pieces.upload(gl)
      labels.upload(gl)
      piece.use()
      piece.f('uCss', css[0], css[1])
      piece.f('uCanvas', paper[0], paper[1], 1 / paper[0], 1 / paper[1])
      piece.f('uPixel', 2 / (widest * k))
      piece.f('uBloomGain', bloomGain)
      gl.bindVertexArray(pieceVao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pieces.count)
      label.use()
      label.f('uCanvas', paper[0], paper[1], 1 / paper[0], 1 / paper[1])
      label.f('uSheet', ...letters.size)
      gl.bindVertexArray(labelVao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, labels.count)
    },
  }
}
