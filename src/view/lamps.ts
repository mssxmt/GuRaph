import { MAX_VESSELS } from '../core/contract.ts'
import { type GL, type Program, type Target, createTarget, createTexture } from './gl.ts'
import { COPY_FRAG, LAMP_FINE, LAMP_WIDE, LENS_FRAG, SIFT_FRAG, THROW_FRAG, THROW_VERT } from './shaders/bake.ts'
import { LAMP_H, LAMP_LARGE, LAMP_W } from './shaders/common.ts'
import { SCREEN_VERT } from './shaders/ground.ts'

type Strand = readonly [bend: number, r: number, g: number, b: number]
type Size = readonly [around: number, up: number]
type LensStrand = readonly [lens: number, strand: Strand]

const WHITE: readonly Strand[] = [[0, 1, 1, 1]]
/** Bend and colour of each strand of white light. Three strands split into bare red, green and blue; six blend into a rainbow. */
const SPECTRUM: readonly Strand[] = [
  [-1, 0.42, 0.0, 0.03],
  [-0.6, 0.36, 0.1, 0.0],
  [-0.2, 0.18, 0.33, 0.0],
  [0.2, 0.0, 0.36, 0.12],
  [0.6, 0.0, 0.18, 0.35],
  [1, 0.04, 0.03, 0.5],
]
const THREE: readonly Strand[] = [
  [-0.7, 0.8, 0.12, 0.02],
  [0, 0.16, 0.7, 0.1],
  [0.7, 0.04, 0.18, 0.88],
]

/**
 * Three focal lengths: a tight one keeps every mark readable where it is, a longer one unfolds its light into wings, and
 * the last throws faint sheets across half the sky. Real glass does all of it at once with one lens, but then nothing
 * stays where the score says it is.
 */
const LENSES = [
  { sheet: LAMP_FINE, soft: [3, 1], round: 0, bare: 1, margin: 0.03, power: 0.026, gain: 0.6, spread: 0, full: WHITE, draft: WHITE },
  { sheet: LAMP_FINE, soft: [3.6, 1.15], round: 0.5, bare: 0, margin: 0.1, power: 0.066, gain: 0.75, spread: 0.03, full: THREE, draft: THREE },
  { sheet: LAMP_WIDE, soft: [6, 1.9], round: 1, bare: 0, margin: 0.28, power: 0.3, gain: 2.2, spread: 0.011, full: SPECTRUM, draft: THREE },
] as const

/** Vertices of the sheets while a hand is moving. The relief is read in steps hardly finer than that anyway. */
const DRAFT_FINE: Size = [320, 128]
const DRAFT_WIDE: Size = [288, 80]
/** What a draft is thrown onto, however large the map is. Its wide veils are soft, and get a sheet of half that size. */
const DRAFT_W = 2048
const DRAFT_H = 1024
/** Triangles one frame may spend on the slow version. */
const BUDGET = 1.5e6

export interface Lamps {
  /** Makes room for that many layers. Returns true if it had to throw away all that was there. */
  reserve(layers: number): boolean
  /** Files the light behind the wall of a vessel at once, good enough while a hand is moving. clear: some of its clay is glass. */
  draft(index: number, layer: number, clear: boolean): void
  /** The same in full, a slice per call. Returns true once it is filed; a draft in between starts it over. */
  refine(index: number, layer: number, clear: boolean): boolean
}

/** Something to throw light onto: several samples per texel, since folds are thinner than one and would break up into dots. */
interface Sheet {
  width: number
  height: number
  rough: { framebuffer: WebGLFramebuffer; buffer: WebGLRenderbuffer }
  even: Target
  /** The finished sum. */
  sifted: Target
}

interface Maps {
  texture: WebGLTexture
  layers: number
  width: number
  height: number
  levels: number
  sheet: Sheet
}

export function createLamps(
  gl: GL, program: (name: string, vertex: string, fragment: string) => Program,
  gridOf: (size: Size) => { vao: WebGLVertexArrayObject; count: number; size: Size },
  units: { lamp: number; work: number; bend: number; shine: number },
  clock: { begin(name: string): void },
): Lamps {
  const lens = program('lens', SCREEN_VERT, LENS_FRAG)
  const cast = program('throw', THROW_VERT, THROW_FRAG)
  const sift = program('sift', SCREEN_VERT, SIFT_FRAG)
  const copy = program('copy', SCREEN_VERT, COPY_FRAG)
  const empty = gl.createVertexArray()
  const fullscreen = (): void => {
    gl.bindVertexArray(empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  const bind = (unit: number, texture: WebGLTexture | null): void => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }
  const [fine, wide, fineDraft, wideDraft] = [gridOf(LAMP_FINE), gridOf(LAMP_WIDE), gridOf(DRAFT_FINE), gridOf(DRAFT_WIDE)]
  const grids = { full: [fine, fine, wide], draft: [fineDraft, fineDraft, wideDraft] } as const

  const plates = LENSES.map(({ sheet: [around, up] }) => {
    const size = { width: around + 1, height: up + 1, filter: gl.NEAREST }
    gl.activeTexture(gl.TEXTURE0 + units.work)
    // Half floats would move the vertices by a tenth of the distance between them, and that shows as grain in the light.
    const bend = createTexture(gl, { ...size, format: gl.RGBA32F })
    const shine = createTexture(gl, { ...size, format: gl.RGBA16F })
    const framebuffer = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bend, 0)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, shine, 0)
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
    return { bend, shine, framebuffer }
  })

  function createSheet(width: number, height: number): Sheet {
    gl.activeTexture(gl.TEXTURE0 + units.work)
    const levels = Math.log2(width) + 1
    const even = createTarget(gl, { width, height, format: gl.RGBA16F, levels })
    const sifted = createTarget(gl, { width, height, format: gl.R11F_G11F_B10F, levels })
    const [framebuffer, buffer] = [gl.createFramebuffer(), gl.createRenderbuffer()]
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA16F, width, height)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, buffer)
    return { width, height, rough: { framebuffer, buffer }, even, sifted }
  }
  const small = createSheet(DRAFT_W, DRAFT_H), veil = createSheet(DRAFT_W / 2, DRAFT_H / 2)
  const filing = gl.createFramebuffer()
  let maps: Maps | null = null

  function readLenses(index: number, how: 'draft' | 'full'): void {
    clock.begin('light: lenses')
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    lens.use()
    lens.i('uIndex', index)
    LENSES.forEach((l, k) => {
      const [around, up] = grids[how][k]!.size
      gl.bindFramebuffer(gl.FRAMEBUFFER, plates[k]!.framebuffer)
      gl.viewport(0, 0, around + 1, up + 1)
      gl.uniform2i(gl.getUniformLocation(lens.handle, 'uSheet'), around, up)
      lens.f('uSoft', l.soft[0], l.soft[1])
      lens.f('uRound', l.round)
      lens.f('uBare', l.bare)
      lens.f('uMargin', l.margin)
      fullscreen()
    })
  }

  function wipe(to: Sheet): void {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.rough.framebuffer)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  function throwStrands(how: 'draft' | 'full', to: Sheet, strands: readonly LensStrand[]): void {
    clock.begin('light: strands')
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.rough.framebuffer)
    gl.viewport(0, 0, to.width, to.height)
    cast.use()
    cast.f('uTexels', to.width, to.height)
    let last = -1
    for (const [k, [bend, r, g, b]] of strands) {
      const [l, grid] = [LENSES[k]!, grids[how][k]!]
      if (k !== last) {
        last = k
        bind(units.bend, plates[k]!.bend)
        bind(units.shine, plates[k]!.shine)
        gl.bindVertexArray(grid.vao)
        gl.uniform2i(gl.getUniformLocation(cast.handle, 'uSheet'), grid.size[0], grid.size[1])
        cast.f('uMargin', l.margin)
      }
      cast.f('uGain', l.gain * r, l.gain * g, l.gain * b)
      cast.f('uPower', l.power * (1 + bend * l.spread))
      gl.drawElements(gl.TRIANGLES, grid.count, gl.UNSIGNED_INT, 0)
    }
    gl.disable(gl.BLEND)
  }

  function even(from: Sheet): void {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.rough.framebuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, from.even.framebuffer)
    gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, from.width, from.height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    bind(units.work, from.even.color)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  /** apart: what was thrown onto a sheet of its own and has to be added. */
  function file(from: Sheet, apart: Sheet | null, layer: number, clear: boolean): void {
    clock.begin('light: filing')
    const { width, height, levels, texture } = maps!
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    if (apart) {
      even(apart)
      bind(units.bend, apart.even.color)
    }
    even(from)
    gl.bindFramebuffer(gl.FRAMEBUFFER, from.sifted.framebuffer)
    gl.viewport(0, 0, from.width, from.height)
    sift.use()
    sift.f('uApart', apart ? 1 : 0)
    sift.f('uClear', clear ? 1 : 0)
    fullscreen()
    bind(units.work, from.sifted.color)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.bindFramebuffer(gl.FRAMEBUFFER, filing)
    copy.use()
    for (let level = 0; level < levels; level++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, level, layer)
      gl.viewport(0, 0, Math.max(1, width >> level), Math.max(1, height >> level))
      copy.f('uLevel', Math.max(level - Math.log2(width / from.width), 0))
      fullscreen()
    }
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0)
  }

  const strandsOf = (how: 'draft' | 'full'): LensStrand[] => LENSES.flatMap((l, k) => l[how].map((s) => [k, s] as const))
  const drafts = strandsOf('draft'), [sharp, soft] = [drafts.filter(([k]) => k < 2), drafts.filter(([k]) => k === 2)]
  const slices: LensStrand[][] = [[]]
  let spent = 0
  for (const strand of strandsOf('full')) {
    const triangles = grids.full[strand[0]]!.count / 3
    if (spent > 0 && spent + triangles > BUDGET) {
      slices.push([])
      spent = 0
    }
    slices.at(-1)!.push(strand)
    spent += triangles
  }
  /** What is being refined, and how many slices of it are done. */
  let job: { layer: number; clear: boolean; done: number } | null = null

  return {
    reserve(layers) {
      if (maps && layers <= maps.layers) return false
      job = null
      if (maps) {
        gl.deleteTexture(maps.texture)
        if (maps.sheet !== small) {
          gl.deleteFramebuffer(maps.sheet.rough.framebuffer)
          gl.deleteRenderbuffer(maps.sheet.rough.buffer)
          maps.sheet.even.dispose()
          maps.sheet.sifted.dispose()
        }
      }
      const few = layers <= LAMP_LARGE
      const [width, height] = few ? [LAMP_W, LAMP_H] : [LAMP_W / 2, LAMP_H / 2]
      const levels = Math.log2(width) + 1
      gl.activeTexture(gl.TEXTURE0 + units.lamp)
      const room = few ? LAMP_LARGE : MAX_VESSELS
      const texture = createTexture(gl, {
        width, height, target: gl.TEXTURE_2D_ARRAY, depth: room, levels, format: gl.R11F_G11F_B10F, wrapS: gl.REPEAT, mip: gl.LINEAR_MIPMAP_LINEAR,
      })
      maps = { texture, layers: room, width, height, levels, sheet: width === DRAFT_W ? small : createSheet(width, height) }
      return true
    },
    draft(index, layer, clear) {
      job = null
      readLenses(index, 'draft')
      wipe(small)
      throwStrands('draft', small, sharp)
      wipe(veil)
      throwStrands('draft', veil, soft)
      file(small, veil, layer, clear)
    },
    refine(index, layer, clear) {
      const { sheet } = maps!
      if (!job || job.layer !== layer || job.clear !== clear) {
        job = { layer, clear, done: 0 }
        readLenses(index, 'full')
        wipe(sheet)
      }
      const slice = slices[job.done++]
      if (slice) throwStrands('full', sheet, slice)
      else {
        file(sheet, null, layer, clear)
        job = null
      }
      return job === null
    },
  }
}
