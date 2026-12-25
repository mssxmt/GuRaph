import type { Engraving } from '../core/contract.ts'
import { TAU, type Vec3, clamp } from '../core/math.ts'
import { Batch, type GL, type Program, instanced } from './gl.ts'
import { GOTHIC, Lettering, MONO } from './lettering.ts'
import { ENGRAVE_FRAG, ENGRAVE_VERT } from './shaders/engrave.ts'

export interface EngravingLayer {
  /** Onto the floor of the open target, with premultiplied blending switched on. */
  draw(lines: readonly Engraving[], eye: Vec3): void
}

/** Pixels of an em on the sheet, and the share of it that a capital takes up. */
const EM = 72
const CAP = 0.72
/** Free texels around every word: its glow is read from the small levels of the sheet, where neighbours run together. */
const ROOM = 26
const SHEET = [2048, 1024] as const

/**
 * How much longer than wide letters are cut, so that they keep their shape for someone who looks at the floor from the
 * side, as the letters painted on a road do. Not all the way: made to look upright they no longer lie on the floor.
 */
export function stretchFor(line: Pick<Engraving, 'x' | 'z' | 'yaw'>, eye: Vec3): number {
  const x = eye[0] - line.x
  const z = eye[2] - line.z
  const flat = Math.hypot(x, z)
  const steep = Math.max(eye[1], 0.05) / Math.hypot(flat, eye[1])
  const yaw = (line.yaw ?? 0) * TAU
  const facing = flat > 1e-6 ? clamp((x * Math.sin(yaw) + z * Math.cos(yaw)) / flat, 0, 1) : 0
  return 1 + (Math.min(1 / steep, 3.2) - 1) * 0.7 * facing * facing
}

export function createEngravings(gl: GL, program: (name: string, vertex: string, fragment: string) => Program, unit: number): EngravingLayer {
  const cut = program('engrave', ENGRAVE_VERT, ENGRAVE_FRAG)
  const words = new Batch(gl, 14, 16)
  const vao = instanced(gl, words, [4, 4, 4, 2])
  /** Made with the first word: many sessions never see one. */
  let letters: Lettering | null = null
  /** How far each line has been there at most. It is cut once, from left to right, and later fades as a whole. */
  const reached = new WeakMap<Engraving, number>()

  return {
    draw(lines, eye) {
      const shown = lines.filter((l) => l.alpha > 0.004 && l.text.trim() !== '')
      if (!shown.length) return
      letters ??= new Lettering(gl, unit, ...SHEET, { mipmaps: true, room: ROOM, tracking: 0.1 })
      words.count = 0
      shown.forEach((line, i) => {
        const most = Math.max(line.alpha, line.alpha < 0.03 ? 0 : (reached.get(line) ?? 0))
        reached.set(line, most)
        const face = (em: number): string => `300 ${em}px ${MONO}, ${GOTHIC}`
        const wide = letters!.widthOf(line.text, face(EM))
        const em = Math.floor(EM * Math.min(1, (SHEET[0] - 2 * ROOM - 4) / wide))
        const word = letters!.word(line.text, face(em))
        const from = line.align === 'left' ? ROOM : line.align === 'right' ? word.w - ROOM : word.w / 2
        words.push(
          line.x, line.z, line.size / (em * CAP), line.yaw ?? 0,
          word.x, word.y, word.w, word.h,
          from, word.rise - em * CAP * 0.5, stretchFor(line, eye), line.alpha / most,
          most * 1.32, i * 0.37 + line.text.length * 0.13,
        )
      })
      letters.upload()
      letters.bind()
      words.upload(gl)
      cut.use()
      gl.bindVertexArray(vao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, words.count)
    },
  }
}
