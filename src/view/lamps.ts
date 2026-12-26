import { MAX_VESSELS } from '../core/contract.ts'
import { type GL, type Program, type Target, createTarget, createTexture } from './gl.ts'
import { HALVE_FRAG, LAMP_FINE, LAMP_WIDE, LENS_FRAG, SIFT_FRAG, THROW_FRAG, THROW_VERT } from './shaders/bake.ts'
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
/** What a draft is thrown onto, however large the map is. Its wide veils are soft, and get a part of half that size above it. */
const DRAFT_W = 2048
const DRAFT_H = 1024
/** Coarser averages than sixteen texels around the vessel tell nothing that a mirror or the gas could show. */
const COARSEST = 16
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
  rough: Target
  even: Target
}

interface Maps {
  texture: WebGLTexture
  layers: number
  width: number
  height: number
  sheet: Sheet
  /** Every level once more by itself: the next one is made from it, and a texture cannot be read while it is written to. */
  levels: { texture: WebGLTexture; framebuffer: WebGLFramebuffer }[]
}

/**
 * On a GPU that is not kept busy every change of target costs a tenth of a millisecond or two, however little is drawn. So
 * all lenses are read onto one plate, all strands of a draft thrown onto one sheet, and each level is written only once.
 */
export function createLamps(
  gl: GL, program: (name: string, vertex: string, fragment: string) => Program,
  gridOf: (size: Size) => { vao: WebGLVertexArrayObject; count: number; size: Size },
  units: { lamp: number; work: number; bend: number; shine: number },
  clock: { begin(name: string): void },
): Lamps {
  const lens = program('lens', SCREEN_VERT, LENS_FRAG)
  const cast = program('throw', THROW_VERT, THROW_FRAG)
  const sift = program('sift', SCREEN_VERT, SIFT_FRAG)
  const halve = program('halve', SCREEN_VERT, HALVE_FRAG)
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

  // ---- the plate: one shelf for each lens
  let room = 0
  const shelves = LENSES.map(({ sheet: [, up] }) => (room += up + 1) - up - 1)
  const plate = { width: Math.max(...LENSES.map((l) => l.sheet[0])) + 1, height: room, filter: gl.NEAREST }
  gl.activeTexture(gl.TEXTURE0 + units.work)
  // Half floats would move the vertices by a tenth of the distance between them, and that shows as grain in the light.
  const bend = createTexture(gl, { ...plate, format: gl.RGBA32F })
  const shine = createTexture(gl, { ...plate, format: gl.RGBA16F })
  const reading = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, reading)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bend, 0)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, shine, 0)
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])

  const createSheet = (width: number, height: number): Sheet => {
    gl.activeTexture(gl.TEXTURE0 + units.work)
    return {
      width, height,
      rough: createTarget(gl, { width, height, format: gl.RGBA16F, samples: 4 }),
      even: createTarget(gl, { width, height, format: gl.RGBA16F }),
    }
  }
  const small = createSheet(DRAFT_W, DRAFT_H * 1.5)
  const filing = gl.createFramebuffer()
  let maps: Maps | null = null

  function readLenses(index: number, how: 'draft' | 'full'): void {
    clock.begin('light: lenses')
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, reading)
    lens.use()
    lens.i('uIndex', index)
    LENSES.forEach((l, k) => {
      const [around, up] = grids[how][k]!.size
      gl.viewport(0, shelves[k]!, around + 1, up + 1)
      gl.uniform2i(gl.getUniformLocation(lens.handle, 'uSheet'), around, up)
      lens.f('uShelf', shelves[k]!)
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

  /** apart: the size of the part above the map that the widest lens is thrown onto. */
  function throwStrands(how: 'draft' | 'full', to: Sheet, size: Size, strands: readonly LensStrand[], apart?: Size): void {
    clock.begin('light: strands')
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.rough.framebuffer)
    cast.use()
    bind(units.bend, bend)
    bind(units.shine, shine)
    let last = -1
    for (const [k, [turn, r, g, b]] of strands) {
      const [l, grid] = [LENSES[k]!, grids[how][k]!]
      if (k !== last) {
        last = k
        const [w, h] = k === 2 && apart ? apart : size
        gl.viewport(0, k === 2 && apart ? size[1] : 0, w, h)
        cast.f('uTexels', w, h)
        gl.bindVertexArray(grid.vao)
        gl.uniform2i(gl.getUniformLocation(cast.handle, 'uSheet'), grid.size[0], grid.size[1])
        cast.i('uShelf', shelves[k]!)
        cast.f('uMargin', l.margin)
      }
      cast.f('uGain', l.gain * r, l.gain * g, l.gain * b)
      cast.f('uPower', l.power * (1 + turn * l.spread))
      gl.drawElements(gl.TRIANGLES, grid.count, gl.UNSIGNED_INT, 0)
    }
    gl.disable(gl.BLEND)
  }

  function file(from: Sheet, size: Size, layer: number, clear: boolean, apart?: Size): void {
    clock.begin('light: filing')
    const { width, height, levels, texture } = maps!
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    const [w, h] = [size[0], size[1] + (apart?.[1] ?? 0)]
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.rough.framebuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, from.even.framebuffer)
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)

    const first = Math.log2(width / size[0])
    levels.forEach((level, k) => {
      if (k < first) return
      gl.bindFramebuffer(gl.FRAMEBUFFER, level.framebuffer)
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, k, layer)
      gl.viewport(0, 0, width >> k, height >> k)
      if (k === first) {
        bind(units.work, from.even.color)
        sift.use()
        sift.f('uPart', size[0] / from.width, size[1] / from.height, (apart?.[0] ?? 0) / from.width, (apart?.[1] ?? 0) / from.height)
        sift.f('uClear', clear ? 1 : 0)
        sift.f('uJoin', apart ? 0 : 1)
      } else {
        bind(units.work, levels[k - 1]!.texture)
        if (k === first + 1) halve.use()
      }
      fullscreen()
    })
    if (first === 0) return
    // A draft for a map that is larger than itself is only blown up.
    bind(units.work, levels[first]!.texture)
    halve.use()
    gl.bindFramebuffer(gl.FRAMEBUFFER, filing)
    for (let k = 0; k < first; k++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, k, layer)
      gl.viewport(0, 0, width >> k, height >> k)
      fullscreen()
    }
  }

  const strandsOf = (how: 'draft' | 'full'): LensStrand[] => LENSES.flatMap((l, k) => l[how].map((s) => [k, s] as const))
  const drafts = strandsOf('draft')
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
        for (const l of maps.levels) {
          gl.deleteTexture(l.texture)
          gl.deleteFramebuffer(l.framebuffer)
        }
        if (maps.sheet !== small) {
          maps.sheet.rough.dispose()
          maps.sheet.even.dispose()
        }
      }
      const few = layers <= LAMP_LARGE
      const [width, height] = few ? [LAMP_W, LAMP_H] : [LAMP_W / 2, LAMP_H / 2]
      const count = Math.log2(width / COARSEST) + 1
      gl.activeTexture(gl.TEXTURE0 + units.lamp)
      const depth = few ? LAMP_LARGE : MAX_VESSELS
      const format = gl.R11F_G11F_B10F
      const texture = createTexture(gl, {
        width, height, target: gl.TEXTURE_2D_ARRAY, depth, levels: count, format, wrapS: gl.REPEAT, mip: gl.LINEAR_MIPMAP_LINEAR,
      })
      gl.activeTexture(gl.TEXTURE0 + units.work)
      const levels = Array.from({ length: count }, (_, k) => {
        const own = createTexture(gl, { width: width >> k, height: height >> k, format })
        const framebuffer = gl.createFramebuffer()
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, own, 0)
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
        return { texture: own, framebuffer }
      })
      maps = { texture, layers: depth, width, height, levels, sheet: width === DRAFT_W ? small : createSheet(width, height) }
      return true
    },
    draft(index, layer, clear) {
      job = null
      const [size, apart] = [[DRAFT_W, DRAFT_H], [DRAFT_W / 2, DRAFT_H / 2]] as const
      readLenses(index, 'draft')
      wipe(small)
      throwStrands('draft', small, size, drafts, apart)
      file(small, size, layer, clear, apart)
    },
    refine(index, layer, clear) {
      const { sheet, width, height } = maps!
      if (!job || job.layer !== layer || job.clear !== clear) {
        job = { layer, clear, done: 0 }
        readLenses(index, 'full')
        wipe(sheet)
      }
      const slice = slices[job.done++]
      if (slice) throwStrands('full', sheet, [width, height], slice)
      else {
        file(sheet, [width, height], layer, clear)
        job = null
      }
      return job === null
    },
  }
}
