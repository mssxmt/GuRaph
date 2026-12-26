import {
  COLS, type Change, type Dirty, type FrameState, LAYERS, MAX_VESSELS, PROFILE_N, ROWS, SCAN_SPEED, type Vessel, type VesselRuntime, type View, type Workshop,
} from '../core/contract.ts'
import { HOVER, eyeOf, wheelRadius } from '../core/geometry.ts'
import { TAU, type Vec3, clamp, cross, frac, lookAt, multiply, normalize, perspective, scale, smoothstep, sub } from '../core/math.ts'
import { FOOT_HZ, octaves, teethOf } from '../core/pitch.ts'
import { type Stance, combPoint, combReach, stanceOf } from '../hands/stance.ts'
import { Fingers, MAX_TOUCHES } from './fingers.ts'
import { createEngravings } from './engravings.ts'
import { type End, createWeave } from './links.ts'
import { type Fracture, createFractures } from './fracture.ts'
import { WHOLE, holdsAny, packLayers, smear, smearOf, splitDirty, unionDirty } from './field.ts'
import { Batch, GpuTimer, type Program, type Target, createProgram, createTarget, createTexture, instanced, post } from './gl.ts'
import { createLamps } from './lamps.ts'
import { coreOf, flatness, insideOf, isUnderLip, outlineOf, peepsOver, platesOf, unfolded, wallAtComb } from './layout.ts'
import { type Grid, sweepGrid } from './mesh.ts'
import { Needles } from './needles.ts'
import { CORE_V, LUT_N, elevationTable } from './rays.ts'
import { GAS_FRAG } from './shaders/bake.ts'
import { MEND, SEAMS_GLOW } from './shards.ts'
import { GLOW_FRAG, GLOW_VERT, LINE_FRAG, LINE_VERT, POST_FRAG, POST_VERT } from './shaders/comb.ts'
import {
  EMBER_START, FAR, HEAD_FLOATS, HISTORY, HISTORY_RATE, MAX_SCANS, NEAR, SCAN_START, SCENE_FLOATS, TEETH_W, TOUCH_START,
} from './shaders/common.ts'
import { FILM_FRAG, FILM_VERT } from './shaders/film.ts'
import { CORONA, STAR_R } from './shaders/matter.ts'
import { GROUND_FRAG, SCREEN_VERT, SWELL_FRAG, SWELL_SIZE } from './shaders/ground.ts'
import { MOUND_FRAG, MOUND_SHEET, MOUND_VERT } from './shaders/mound.ts'
import { SCAN_SHOWS } from './shaders/probe.ts'
import { TONGUES_FRAG } from './shaders/sky.ts'
import { AIR_FRAG, DEVELOP_FRAG, DOWN_FRAG, ENLARGE_FRAG, FINISH_FRAG, UP_FRAG } from './shaders/post.ts'
import { BREAK_FRAG, BREAK_VERT, SHARDS_FRAG, SHARDS_VERT } from './shaders/shards.ts'
import { VESSEL_FRAG, VESSEL_VERT, WITHIN_FRAG } from './shaders/vessel.ts'
import { createTiles, heldClay } from './tiles.ts'

/** Longest side of the picture the light is worked out in, and of the canvas it is printed on together with the letters. */
const LONG_SIDE = 2560
const CANVAS_SIDE = 5120
const BLOOM_LEVELS = 6
const GAS_SIZE = 128

/** Bodies one can look through, and those in which lightning is seen as it is instead of by the light it throws on the wall. */
const SEE_THROUGH = [true, false, false, false, true, true] as const
/** Milliseconds a vessel has to be left alone before its light is worked out in full. */
const REST_BEFORE_FULL = 160
/** Vessels whose light is worked out anew in one frame, when a whole piece of them arrives or an AI rearranges it. */
const DRAFTS = 2
/** Clays that throw their light as lines and rings instead of as an image of the mark. */
const CLEAR_CLAYS = [0, 3] as const

/** Fixed texture units, so that no pass has to re-bind what another one needs. */
const UNIT = {
  fieldA: 0, fieldB: 1, profile: 2, rays: 3, lamp: 4, gas: 5, history: 6, mirror: 7, depth: 8, scene: 9, air: 10, image: 11, bloom: 12, work: 13, letters: 14, teeth: 15,
} as const

interface Slot {
  layer: number
  field: Dirty | null
  /** How far its marks run together because it turns so fast (field.ts). */
  smear: number
  /** Clay one can see through has been put on it. */
  clear: boolean
  shape: boolean
  /** Its map of light: not there yet, out of date, roughly right, or final; and from when on it may be worked out in full. */
  lamp: 'none' | 'stale' | 'rough' | 'done'
  due: number
  tuning: string
  needles: Needles
  /** When it left the floor, on the clock of the view, and how much of it is there. */
  born: number
  presence: number
  /** How far it had turned in the last picture. */
  turned: number
  /** Seconds since a scan reached its foot, and how strong it was. */
  probed: number
  echo: number
  /** The last blow it took, as long as something of that can be seen. */
  broken: Fracture | null
  /** The outline last sent to the GPU, and what it was derived from. */
  outline: Float32Array
  stood: readonly [spread: number, wind: number, height: number, open: number]
}

interface Arc {
  vessel: number
  tooth: number
  color: [number, number, number]
  born: number
  seed: number
  strength: number
}

interface Actor {
  vessel: Vessel
  slot: Slot
  run: VesselRuntime | undefined
  at: Stance
  heat: number
  glow: number
  /** How near a hand is to each of its parts: fingers.ts PARTS. */
  eager: Float32Array
}

export interface GuraphView extends View {
  /** GPU milliseconds of each pass since `measure` was last switched on. */
  readonly timing: Readonly<Record<string, number>>
  measure: boolean
  /** False for the first moments, while the programs that a first picture can do without are still being compiled. */
  readonly complete: boolean
}

/** film: the long side of the picture. A film has time enough to work out every pixel of it; while somebody is playing nobody has. */
export function createView(canvas: HTMLCanvasElement, workshop: Workshop, film?: number): GuraphView {
  const longSide = film ?? LONG_SIDE
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  })!
  if (!gl) throw new Error('WebGL2 が使えません')
  for (const name of ['EXT_color_buffer_float', 'OES_texture_float_linear'])
    if (!gl.getExtension(name)) throw new Error(`${name} が使えません`)
  gl.getExtension('KHR_parallel_shader_compile')
  const timer = new GpuTimer(gl)

  const samplers: Record<string, number> = {
    uFieldA: UNIT.fieldA, uFieldB: UNIT.fieldB, uProfile: UNIT.profile, uRays: UNIT.rays, uLamp: UNIT.lamp, uGas: UNIT.gas,
    uHistory: UNIT.history, uMirrorImage: UNIT.mirror, uDepth: UNIT.depth, uScene: UNIT.scene, uAir: UNIT.air, uImage: UNIT.image,
    uBloom: UNIT.bloom, uSource: UNIT.work, uLetters: UNIT.letters, uTeeth: UNIT.teeth, uBehind: UNIT.scene,
    uSwell: UNIT.depth, uBend: UNIT.scene, uShine: UNIT.image, uFire: UNIT.air,
  }
  const program = (name: string, vertex: string, fragment: string): Program => createProgram(gl, name, vertex, fragment, samplers)

  const programs = {
    vessel: program('vessel', VESSEL_VERT, VESSEL_FRAG),
    swell: program('swell', SCREEN_VERT, SWELL_FRAG),
    ground: program('ground', SCREEN_VERT, GROUND_FRAG),
    sky: program('sky', SCREEN_VERT, `#define MIRROR\n${GROUND_FRAG}`),
    tongues: program('tongues', SCREEN_VERT, TONGUES_FRAG),
    gas: program('gas', SCREEN_VERT, GAS_FRAG),
    post: program('post', POST_VERT, POST_FRAG),
    line: program('line', LINE_VERT, LINE_FRAG),
    glow: program('glow', GLOW_VERT, GLOW_FRAG),
    film: program('film', FILM_VERT, FILM_FRAG),
    mound: program('mound', MOUND_VERT, MOUND_FRAG),
    air: program('air', SCREEN_VERT, AIR_FRAG),
    develop: program('develop', SCREEN_VERT, DEVELOP_FRAG),
    down: program('down', SCREEN_VERT, DOWN_FRAG),
    up: program('up', SCREEN_VERT, UP_FRAG),
    finish: program('finish', SCREEN_VERT, FINISH_FRAG),
    enlarge: program('enlarge', SCREEN_VERT, ENLARGE_FRAG),
  }

  const bind = (unit: number, target: number, texture: WebGLTexture | null): void => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(target, texture)
  }

  // ---- persistent textures ------------------------------------------------------------------------------------------
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
  const fieldTexture = (unit: number): WebGLTexture => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    return createTexture(gl, {
      target: gl.TEXTURE_2D_ARRAY, width: COLS, height: ROWS, depth: MAX_VESSELS, format: gl.RGBA16F, wrapS: gl.REPEAT,
    })
  }
  const fields = [fieldTexture(UNIT.fieldA), fieldTexture(UNIT.fieldB)] as const
  gl.activeTexture(gl.TEXTURE0 + UNIT.profile)
  const profiles = createTexture(gl, { width: PROFILE_N, height: MAX_VESSELS, format: gl.RGBA32F })
  gl.activeTexture(gl.TEXTURE0 + UNIT.rays)
  const rays = createTexture(gl, { width: LUT_N, height: MAX_VESSELS, format: gl.RGBA32F })
  gl.activeTexture(gl.TEXTURE0 + UNIT.teeth)
  const combs = createTexture(gl, { width: TEETH_W, height: MAX_VESSELS, format: gl.RGBA32F, filter: gl.NEAREST })
  gl.activeTexture(gl.TEXTURE0 + UNIT.history)
  const history = createTexture(gl, { width: HISTORY, height: MAX_VESSELS, format: gl.RGBA16F, wrapS: gl.REPEAT })
  gl.activeTexture(gl.TEXTURE0 + UNIT.gas)
  const gas = createTexture(gl, {
    target: gl.TEXTURE_3D, width: GAS_SIZE, height: GAS_SIZE, depth: GAS_SIZE, levels: Math.log2(GAS_SIZE) + 1, format: gl.RGBA8,
    wrapS: gl.REPEAT, wrapT: gl.REPEAT, wrapR: gl.REPEAT, mip: gl.LINEAR_MIPMAP_LINEAR,
  })

  // ---- geometry -------------------------------------------------------------------------------------------------------
  const empty = gl.createVertexArray()
  interface Mesh { vao: WebGLVertexArrayObject; count: number; inner: number; rows: number }
  const upload = (grid: Grid, rows = 0): Mesh => {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, grid.vertices, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, grid.indices, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    return { vao, count: grid.indices.length, inner: grid.inner, rows }
  }
  /** By how many pixels the vessel is wide, measured from its axis. */
  const meshes = [
    { upTo: 110, mesh: upload(sweepGrid(112, 64), 64) },
    { upTo: 330, mesh: upload(sweepGrid(168, 128), 128) },
    { upTo: Infinity, mesh: upload(sweepGrid(320, 256), 256) },
  ] as const
  const mirrorMesh = upload(sweepGrid(64, 32))
  const sheetOf = ([around, up]: readonly [number, number]): { vao: WebGLVertexArrayObject; count: number; size: readonly [number, number] } => {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    const indices = new Uint32Array(around * up * 6)
    let o = 0
    for (let j = 0; j < up; j++)
      for (let i = 0; i < around; i++) {
        const a = j * (around + 1) + i
        const b = a + around + 1
        indices[o++] = a; indices[o++] = a + 1; indices[o++] = b
        indices[o++] = b; indices[o++] = a + 1; indices[o++] = b + 1
      }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    return { vao, count: indices.length, size: [around, up] }
  }
  const hill = sheetOf(MOUND_SHEET)
  const fractures = createFractures(gl)
  const weave = createWeave(gl, program, sheetOf, UNIT.work)
  const lamps = createLamps(gl, program, sheetOf, { lamp: UNIT.lamp, work: UNIT.work, bend: UNIT.scene, shine: UNIT.image }, timer)

  const SIDES = 20
  const posts = new Batch(gl, 9, 1400)
  const postVao = gl.createVertexArray()
  gl.bindVertexArray(postVao)
  {
    const strip = new Float32Array((SIDES + 1) * 2 * 3)
    for (let i = 0; i <= SIDES; i++)
      for (let k = 0; k < 2; k++) strip.set([Math.sin((i / SIDES) * TAU), Math.cos((i / SIDES) * TAU), k], (i * 2 + k) * 3)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, strip, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    instanced(gl, posts, [4, 4, 1], 1, postVao)
  }
  const lines = new Batch(gl, 14, 2048)
  const lineVao = instanced(gl, lines, [4, 4, 4, 2])
  const glows = new Batch(gl, 12, 512)
  const glowVao = instanced(gl, glows, [4, 4, 4])
  const tiles = createTiles(gl, program, UNIT.letters)
  const engravings = createEngravings(gl, program, UNIT.work)

  const fullscreen = (): void => {
    gl.bindVertexArray(empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  // ---- baked once -------------------------------------------------------------------------------------------------------
  const bakeTarget = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, bakeTarget)
  gl.viewport(0, 0, GAS_SIZE, GAS_SIZE)
  programs.gas.use()
  for (let z = 0; z < GAS_SIZE; z++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gas, 0, z)
    programs.gas.f('uSlice', (z + 0.5) / GAS_SIZE)
    fullscreen()
  }
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0)
  bind(UNIT.gas, gl.TEXTURE_3D, gas)
  gl.generateMipmap(gl.TEXTURE_3D)

  gl.activeTexture(gl.TEXTURE0 + UNIT.work)
  const swell = createTarget(gl, { width: SWELL_SIZE, height: SWELL_SIZE, format: gl.RGBA16F })

  // ---- targets that follow the size of the window --------------------------------------------------------------------
  let width = 0
  let height = 0
  /** The canvas may be finer than the picture. */
  let paper: readonly [width: number, height: number] = [0, 0]
  let css: [number, number, number] = [canvas.clientWidth || 1, canvas.clientHeight || 1, 1]
  let quality = 1
  let targets: { main: Target; behind: Target; resolved: Target; mirror: Target; air: Target; image: Target; proof: Target; bloom: Target[] } | null = null

  function allocate(): void {
    const [w, h, dpr] = css
    const long = Math.max(w, h) * dpr
    const k = Math.min(1, (longSide * quality) / long) * dpr
    const nw = Math.max(16, Math.round(w * k))
    const nh = Math.max(16, Math.round(h * k))
    const finer = Math.max(k, Math.min(1, CANVAS_SIDE / long) * dpr)
    paper = [Math.max(16, Math.round(w * finer)), Math.max(16, Math.round(h * finer))]
    // Setting the size clears the canvas even when nothing changes.
    if (canvas.width !== paper[0]) canvas.width = paper[0]
    if (canvas.height !== paper[1]) canvas.height = paper[1]
    if (targets && nw === width && nh === height) return
    width = nw
    height = nh
    if (targets) for (const t of [targets.main, targets.behind, targets.resolved, targets.mirror, targets.air, targets.image, targets.proof, ...targets.bloom]) t.dispose()
    gl.activeTexture(gl.TEXTURE0 + UNIT.work)
    const hw = Math.max(1, nw >> 1)
    const hh = Math.max(1, nh >> 1)
    const bloom: Target[] = []
    for (let i = 1; i <= BLOOM_LEVELS; i++)
      bloom.push(createTarget(gl, { width: Math.max(2, nw >> i), height: Math.max(2, nh >> i), format: gl.R11F_G11F_B10F }))
    targets = {
      main: createTarget(gl, { width: nw, height: nh, format: gl.RGBA16F, samples: 4, depth: 'buffer' }),
      behind: createTarget(gl, { width: nw, height: nh, format: gl.RGBA16F }),
      resolved: createTarget(gl, { width: nw, height: nh, format: gl.RGBA16F, depth: 'texture', filter: gl.NEAREST }),
      mirror: createTarget(gl, { width: hw, height: hh, format: gl.RGBA16F, levels: 7, depth: 'buffer' }),
      air: createTarget(gl, { width: Math.max(1, nw >> 2), height: Math.max(1, nh >> 2), format: gl.R11F_G11F_B10F }),
      image: createTarget(gl, { width: nw, height: nh, format: gl.RGBA16F }),
      proof: createTarget(gl, { width: nw, height: nh, format: gl.RGB10_A2, filter: gl.NEAREST }),
      bloom,
    }
  }

  let clock = 0

  // ---- what the workshop changed since the last frame ---------------------------------------------------------------
  const slots = new Map<number, Slot>()
  const fingers = new Fingers()
  const free = Array.from({ length: MAX_VESSELS }, (_, i) => i)

  /** Vessels that came in this same frame: a piece that is opened grows out of the floor one after the other. */
  let births = 0

  function slotFor(vessel: Vessel): Slot | null {
    const known = slots.get(vessel.id)
    if (known) return known
    const layer = free.shift()
    if (layer === undefined) return null
    const slot: Slot = {
      layer, field: WHOLE, smear: 0, clear: false, shape: true, lamp: 'none', due: 0, tuning: '', needles: new Needles(teethOf(vessel, workshop.world)),
      born: clock + 0.09 * births++, presence: 0, turned: 0, probed: Infinity, echo: 0, broken: null, outline: new Float32Array(PROFILE_N), stood: [0, 0, 0, 0],
    }
    slots.set(vessel.id, slot)
    return slot
  }
  function drop(id: number): void {
    const slot = slots.get(id)
    if (!slot) return
    slots.delete(id)
    if (slot.broken) fractures.end(slot.broken)
    fingers.forget(id)
    free.unshift(slot.layer)
  }
  const unsubscribe = workshop.subscribe((change: Change) => {
    if (change.kind === 'reset') {
      const alive = new Set(workshop.world.vessels.map((v) => v.id))
      for (const id of [...slots.keys()]) if (!alive.has(id)) drop(id)
      for (const s of slots.values()) { s.field = WHOLE; s.shape = true }
    } else if (change.kind === 'vessel-removed') drop(change.id)
    else if (change.kind === 'vessel') {
      const s = slots.get(change.id)
      if (s) s.shape = true
    } else if (change.kind === 'field') {
      const s = slots.get(change.id)
      if (s) s.field = s.field ? unionDirty(s.field, change.dirty) : change.dirty
    } else if (change.kind === 'shatter') {
      const s = slots.get(change.info.id)
      const vessel = workshop.world.vessels.find((v) => v.id === change.info.id)
      if (s && vessel) {
        s.field = WHOLE
        if (s.broken) fractures.end(s.broken)
        s.broken = fractures.begin(change.info, vessel, s.turned)
      }
    }
  })

  const profileRow = new Float32Array(PROFILE_N * 4)
  const teethRow = new Float32Array(TEETH_W * 4)
  const rayRow = new Float32Array(LUT_N * 4)

  function uploadShape(slot: Slot, at: Stance, open: number): void {
    const profile = outlineOf(at, open, slot.outline)
    slot.stood = [at.spread, at.wind, at.height, open]
    for (let i = 0; i < PROFILE_N; i++) {
      // The stored profile is piecewise linear; its raw slope would light the pot in 63 flat bands.
      const at = (k: number): number => profile[clamp(k, 0, PROFILE_N - 1)]!
      const wide = (at(i + 2) - at(i - 2)) / (clamp(i + 2, 0, PROFILE_N - 1) - clamp(i - 2, 0, PROFILE_N - 1))
      const tight = (at(i + 1) - at(i - 1)) / (clamp(i + 1, 0, PROFILE_N - 1) - clamp(i - 1, 0, PROFILE_N - 1))
      profileRow[i * 4] = profile[i]!
      profileRow[i * 4 + 1] = (wide * 0.6 + tight * 0.4) * (PROFILE_N - 1)
    }
    bind(UNIT.profile, gl.TEXTURE_2D, profiles)
    post(gl, profileRow, (at) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot.layer, PROFILE_N, 1, gl.RGBA, gl.FLOAT, at))
    elevationTable(profile, at.height, rayRow)
    bind(UNIT.rays, gl.TEXTURE_2D, rays)
    post(gl, rayRow, (at) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot.layer, LUT_N, 1, gl.RGBA, gl.FLOAT, at))
  }

  /** v of the nearest tooth · 1 on the root of the scale · room between it and its neighbours. */
  function uploadTeeth(slot: Slot): void {
    const { n, v, hz } = slot.needles.teeth
    const root = FOOT_HZ * 2 ** (workshop.world.root / 12)
    let k = 0
    for (let i = 0; i < TEETH_W; i++) {
      const at = (i + 0.5) / TEETH_W
      while (k + 1 < n && Math.abs(v[k + 1]! - at) < Math.abs(v[k]! - at)) k++
      const octave = Math.log2((hz[k] ?? 1) / root)
      const room = Math.min(k > 0 ? v[k]! - v[k - 1]! : 1, k + 1 < n ? v[k + 1]! - v[k]! : 1)
      teethRow.set([n ? v[k]! : -9, Math.abs(octave - Math.round(octave)) < 0.004 ? 1 : 0, room, 0], i * 4)
    }
    bind(UNIT.teeth, gl.TEXTURE_2D, combs)
    post(gl, teethRow, (at) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot.layer, TEETH_W, 1, gl.RGBA, gl.FLOAT, at))
  }

  function uploadField(slot: Slot, vessel: Vessel, dirty: Dirty): void {
    slot.clear = (slot.clear && dirty !== WHOLE) || holdsAny(vessel.field, CLEAR_CLAYS, dirty)
    for (const r of splitDirty(slot.smear ? { ...dirty, col0: 0, cols: COLS } : dirty)) {
      bind(r.set === 0 ? UNIT.fieldA : UNIT.fieldB, gl.TEXTURE_2D_ARRAY, fields[r.set])
      post(gl, smear(packLayers(vessel.field, r), slot.smear), (at) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, r.col0, r.row0, slot.layer, r.cols, r.rows, 1, gl.RGBA, gl.FLOAT, at))
    }
  }

  // ---- the block of constants every shader reads ----------------------------------------------------------------------
  const scene = new Float32Array(SCENE_FLOATS)
  const mirrored = new Float32Array(SCENE_FLOATS)
  const sceneBuffer = gl.createBuffer()
  const mirrorBuffer = gl.createBuffer()
  for (const b of [sceneBuffer, mirrorBuffer]) {
    gl.bindBuffer(gl.UNIFORM_BUFFER, b)
    gl.bufferData(gl.UNIFORM_BUFFER, SCENE_FLOATS * 4, gl.DYNAMIC_DRAW)
  }

  let written = -1
  const arcs: Arc[] = []
  const meters = new Float32Array(MAX_VESSELS * 4)

  function remember(actors: Actor[], dt: number): void {
    clock += dt
    const tick = Math.floor(clock * HISTORY_RATE)
    meters.fill(0)
    for (const { slot, run } of actors) if (run) meters.set([run.level, run.low, run.mid, run.high], slot.layer * 4)
    bind(UNIT.history, gl.TEXTURE_2D, history)
    for (let t = Math.max(written + 1, tick - HISTORY + 1); t <= tick; t++)
      post(gl, meters, (at) => gl.texSubImage2D(gl.TEXTURE_2D, 0, t % HISTORY, 0, 1, MAX_VESSELS, gl.RGBA, gl.FLOAT, at))
    written = tick
  }

  function touch(slot: Slot): void {
    if (slot.lamp === 'none') return
    slot.lamp = 'stale'
    slot.due = performance.now() + REST_BEFORE_FULL
  }

  function throwLight(actors: readonly Actor[]): void {
    if (lamps.reserve(Math.max(1, ...actors.map((a) => a.slot.layer + 1)))) for (const s of slots.values()) s.lamp = 'none'
    let drafts = 0
    actors.forEach(({ slot }, i) => {
      if (slot.lamp !== 'none' && slot.lamp !== 'stale') return
      // One that has stood there for a while and has nothing to show cannot wait: its light would blink.
      if (drafts >= DRAFTS && (slot.lamp === 'stale' || slot.presence < 0.2)) return
      lamps.draft(i, slot.layer, slot.clear)
      slot.lamp = 'rough'
      drafts++
    })
    if (drafts) return
    const now = performance.now()
    const i = actors.findIndex(({ slot }) => slot.lamp === 'rough' && now >= slot.due && slot.stood[3] === 1)
    const slot = actors[i]?.slot
    if (slot && lamps.refine(i, slot.layer, slot.clear)) slot.lamp = 'done'
  }

  /** A wave leaves the list once it is spent, but what it has woken in a wall still has to climb and to fade. */
  function probe(slot: Slot, vessel: Vessel, frame: FrameState): void {
    slot.probed += frame.dt
    for (const s of frame.scans) {
      const since = (s.radius - Math.hypot(vessel.x - s.x, vessel.z - s.z)) / SCAN_SPEED
      if (s.radius <= 0 || since < 0 || since > slot.probed) continue
      if (slot.probed - since > 0.1) slot.echo = s.strength
      slot.probed = since
    }
  }

  function gather(frame: FrameState): Actor[] {
    const actors: Actor[] = []
    births = 0
    fingers.step(frame.contacts, frame.runtime, heldClay(frame.tiles), frame.dt)
    const { world } = workshop
    for (const vessel of world.vessels) {
      const slot = slotFor(vessel)
      if (!slot) continue
      const run = frame.runtime.vessels.get(vessel.id)
      const at = stanceOf(vessel, run, frame.poses.get(vessel.id))
      const tuning = `${world.scale}/${world.root}/${vessel.height}/${vessel.shift}`
      if (slot.tuning !== tuning) {
        slot.tuning = tuning
        slot.needles = new Needles(teethOf(vessel, world))
        uploadTeeth(slot)
      }
      const age = clock - slot.born
      const open = unfolded(age)
      probe(slot, vessel, frame)
      slot.presence = smoothstep(0, 0.45, age)
      slot.turned = at.phase
      if (slot.broken && (slot.broken.since += frame.dt) > SEAMS_GLOW) {
        fractures.end(slot.broken)
        slot.broken = null
      }
      if (slot.shape || slot.stood[0] !== at.spread || slot.stood[1] !== at.wind || slot.stood[2] !== at.height || slot.stood[3] !== open) {
        uploadShape(slot, at, open)
        // A swaying or swelling vessel keeps its map of light: the marks move with the wall, only the stored shape bends them anew.
        if (slot.shape) touch(slot)
        slot.shape = false
      }
      const smeared = smearOf(run?.rate ?? 0)
      if (Math.abs(smeared - slot.smear) > 0.15 * smeared || (smeared === 0 && slot.smear > 0)) {
        slot.smear = smeared
        slot.field = WHOLE
      }
      if (slot.field) {
        uploadField(slot, vessel, slot.field)
        slot.field = null
        touch(slot)
      }
      actors.push({
        vessel, slot, run, at,
        heat: clamp(vessel.heat + (run?.gust.heat ?? 0), 0, 1),
        glow: run?.glow ?? 0,
        eager: fingers.eagerness(vessel.id, frame.hover, frame.dt),
      })
    }
    return actors
  }

  function describe(frame: FrameState, actors: Actor[]): void {
    const { camera, dusk } = frame
    const { touches } = fingers
    const eye = eyeOf(camera)
    const aspect = width / height
    const forward = normalize(sub(camera.target, eye))
    const right = normalize(cross(forward, [0, 1, 0]))
    const up = cross(right, forward)
    const tan = Math.tan((camera.fov * TAU) / 2)
    const vp = multiply(perspective(camera.fov, aspect, NEAR, FAR), lookAt(eye, camera.target))
    const x = scale(right, tan * aspect)
    const y = scale(up, tan)
    const head = (o: Float32Array, m: Float32Array, flip: number): void => {
      o.set(m, 0)
      const row = (k: number, v: Vec3, w: number): void => o.set([v[0], v[1] * flip, v[2], w], 16 + k * 4)
      row(0, eye, frame.time)
      row(1, x, touches.length)
      row(2, y, weave.burning)
      row(3, forward, Math.min(frame.scans.length, MAX_SCANS))
      const noon = 1 - clamp(dusk, 0, 1)
      o.set([dusk, noon ** 2.1, smoothstep(0.22, 0.95, dusk), clamp(dusk, 0, 1)], 32)
      o.set([workshop.world.space, actors.length, 1.32 + 0.35 * dusk, frame.runtime.beat], 36)
      o.set([width, height, 1 / width, 1 / height], 40)
      o.set([(2 * tan) / height, (clock * HISTORY_RATE - 1) % HISTORY, frame.runtime.level, flip < 0 ? 1 : 0], 44)
      const { mound } = frame
      o.set(mound ? [mound.x, mound.z, mound.height, mound.clay] : [0, 0, 0, 0], 48)
    }
    head(scene, vp, 1)
    const flip = new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    head(mirrored, multiply(vp, flip), -1)
    actors.forEach(({ vessel, slot, run, at, heat, glow, eager }, i) => {
      const put = (k: number, a: number, b: number, c: number, d: number): void => {
        const o = HEAD_FLOATS + (k * MAX_VESSELS + i) * 4
        scene[o] = a; scene[o + 1] = b; scene[o + 2] = c; scene[o + 3] = d
      }
      put(0, at.x, at.z, at.height, at.twist)
      put(1, frac(at.phase), run?.rate ?? 0, slot.lamp === 'none' ? 0 : glow, heat)
      put(2, wheelRadius(vessel.beats), vessel.beats, vessel.wet, run?.level ?? 0)
      put(3, vessel.body, slot.layer, at.y, at.y + CORE_V * at.height)
      put(4, at.bendX, at.bendZ, 0, slot.stood[3] === 1 ? at.girth : Math.max(...slot.outline))
      put(5, vessel.x, vessel.z, slot.presence, combReach(vessel))
      put(6, run?.low ?? 0, run?.mid ?? 0, run?.high ?? 0, run?.cooling ?? 0)
      put(7, eager[0]!, eager[1]!, eager[2]!, eager[3]!)
      put(8, eager[4]!, eager[5]!, Math.min(slot.probed, 99), slot.echo)
      put(9, platesOf(vessel.beats), octaves(vessel.height), (workshop.world.root - vessel.shift) / 12, flatness(run?.rate ?? 0))
    })
    touches.forEach((t, i) => {
      const o = TOUCH_START + i * 4
      const row = MAX_TOUCHES * 4
      scene.set([actors.findIndex((a) => a.vessel.id === t.vessel), t.angle, t.v, t.radius], o)
      scene.set([...t.color, t.gleam], o + row)
      scene.set([t.press, t.glow, t.age, 0], o + 2 * row)
    })
    scene.set(weave.embers, EMBER_START)
    frame.scans.slice(0, MAX_SCANS).forEach((s, k) => {
      // One that is still being wound up under a vessel has to show around its foot.
      const over = s.radius > 0 ? undefined : actors.find(({ vessel }) => vessel.x === s.x && vessel.z === s.z)
      scene.set([s.x, s.z, over ? -(over.slot.outline[0]! + 0.09) : s.radius, s.strength], SCAN_START + k * 4)
    })
    mirrored.set(scene.subarray(HEAD_FLOATS), HEAD_FLOATS)
    gl.bindBuffer(gl.UNIFORM_BUFFER, sceneBuffer)
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, scene)
    gl.bindBuffer(gl.UNIFORM_BUFFER, mirrorBuffer)
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, mirrored)
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, sceneBuffer)
  }

  const hash = (n: number): number => frac(Math.sin(n * 127.1) * 43758.5453)

  /** Posts, needles, sparks, arcs and stars of this frame. */
  function furnish(frame: FrameState, actors: Actor[], eye: Vec3): void {
    const { time, dt, dusk } = frame
    posts.count = lines.count = glows.count = 0
    const day = (1 - clamp(dusk, 0, 1)) ** 2.1
    const night = smoothstep(0.1, 0.8, dusk)
    for (const actor of actors) {
      const { vessel, slot, at, run, glow, heat, eager } = actor
      const reached = eager[4]!
      const { needles } = slot
      const { teeth } = needles
      needles.step(vessel, at.twist, at.phase, dt)
      const [px, , pz] = combPoint(vessel, 0)
      const sink = 0.03
      const here = slot.presence
      if (here < 0.01) continue
      const top = (HOVER + vessel.height + 0.12) * here
      posts.push(px, -sink, pz, 0.0125 + 0.0045 * reached, reached, 0, 0, top + sink, 0)
      posts.push(px, -sink, pz, 0.05, 0, 0, 0, 0.022, 0)
      const core = coreOf(at)
      const live = Math.max(glow, 0.25 * day)
      const within = insideOf(at, eye)
      const far = Math.hypot(px - eye[0], HOVER + vessel.height / 2 - eye[1], pz - eye[2])
      for (let i = 0; i < teeth.n; i++) {
        const v = teeth.v[i]!
        const y = HOVER + v * vessel.height
        if (y > top) break
        const e = needles.energy[i]! * live * here
        const [r, g, b] = [needles.color[i * 3]!, needles.color[i * 3 + 1]!, needles.color[i * 3 + 2]!]
        // Noise strikes every tooth of an octave at once. At full strength those beams close up into a lit board, so they
        // share the light of a few and flutter one by one, as the bands of a noise do.
        const room = Math.min(i > 0 ? v - teeth.v[i - 1]! : 1, i + 1 < teeth.n ? teeth.v[i + 1]! - v : 1) * vessel.height
        const company = clamp(Math.max(i > 0 ? needles.energy[i - 1]! : 0, i + 1 < teeth.n ? needles.energy[i + 1]! : 0) / Math.max(needles.energy[i]!, 0.02), 0, 1) ** 2
        const thinned = company * (1 - clamp(room / (0.004 * far), 0, 1) ** 1.8)
        const crowd = 1 - thinned * (1 - 0.4 * hash(i * 7.31 + Math.floor(time * 24) * 3.77) ** 8)
        const shine = e * e * (3 + 9 * night) * crowd
        const rest = night * (0.07 * glow + 0.55 * reached)
        posts.push(px, y - 0.0028, pz, 0.0165 + 0.004 * reached, r * shine + 0.7 * rest, g * shine + 0.85 * rest, b * shine + rest, 0.0056, 1)
        const tip = wallAtComb(at, v, needles.relief[i]!, flatness(run?.rate ?? 0))
        const idle = night * (0.05 * (0.25 + glow) + 0.34 * reached)
        // In daylight a beam cannot outshine the room, so it is drawn as ink: a hair of grey that takes on colour when struck.
        // Teeth closer together than a few pixels would add up to a grey board with a hard upper edge.
        const apart = clamp(room / (0.009 * far), 0, 1) ** 1.5
        const ink = Math.min(1, 0.34 * apart + 0.6 * Math.min(1, e * 1.6) + 0.4 * reached) * day
        const beam = shine * (1 - 0.85 * day)
        const tone = (c: number): number => (0.16 + 0.10 * c + 0.30 * c * e) * ink
        lines.push(
          px + 0.016, y, pz, 0.0011 + 0.0034 * e * crowd + 0.0012 * reached,
          tip[0], tip[1], tip[2], 0,
          r * beam * 1.6 + 0.55 * idle + tone(r), g * beam * 1.6 + 0.75 * idle + tone(g), b * beam * 1.6 + idle + tone(b), ink,
          0.55, 1,
        )
        if (e > 0.03) {
          const k = e * e * (0.9 + 1.6 * night) * crowd ** 0.8
          glows.push(tip[0], tip[1], tip[2], (0.09 + 0.09 * e) * (1 - 0.6 * within), (0.35 + 0.65 * r) * k, (0.35 + 0.65 * g) * k, (0.35 + 0.65 * b) * k, 0, 0, i, 0, 0)
        }
        if (needles.strike[i]! > 0.42 && glow > 0.2 && night > 0.05 && arcs.length < 32)
          arcs.push({ vessel: vessel.id, tooth: i, color: [r, g, b], born: time, seed: Math.floor(time * 977) + i * 13, strength: needles.strike[i]! * glow })
      }
      if (glow > 0.003 || night > 0)
        // Seen from an arm's length away it fills half the picture: at full strength its face was a white plate. And there it
        // stands before the open sky, whose clouds must not be seen through it; from outside there is a wall between them.
        glows.push(core[0], core[1], core[2], STAR_R * CORONA, glow, here * Math.max(glow, night) * (1 - 0.5 * within * glow), here * within, 1, heat, slot.layer * 0.173 + 0.1, run?.level ?? 0, 0)
      if (slot.broken) {
        // The star shines out through the wall that is no longer there, and the gold flies.
        const { since, force, sparks } = slot.broken
        const flash = Math.exp(-since * 8) * (0.4 + 0.6 * force) * here
        if (flash > 0.01) glows.push(core[0], core[1], core[2], 1.9, 1.5 * flash, 0.86 * flash, 0.42 * flash, 0, 0, 0, 0, 1)
        for (let k = 0; k < sparks.length; k += 7) {
          const left = 1 - since / sparks[k + 6]!
          if (left <= 0) continue
          const run = (1 - Math.exp(-3 * since)) / 3
          const bright = left * left * (0.5 + 0.5 * night) * (0.6 + 0.4 * Math.sin(k + since * 60))
          glows.push(sparks[k]! + sparks[k + 3]! * run, sparks[k + 1]! + sparks[k + 4]! * run, sparks[k + 2]! + sparks[k + 5]! * run, 0.045 + 0.05 * left, bright, 0.52 * bright, 0.13 * bright, 0, 0, 0, 0, 0)
        }
      }
    }
    for (let k = arcs.length - 1; k >= 0; k--) {
      const arc = arcs[k]!
      const age = (time - arc.born) / 0.17
      const actor = actors.find((a) => a.vessel.id === arc.vessel)
      if (age > 1 || age < 0 || !actor || arc.tooth >= actor.slot.needles.teeth.n) {
        arcs.splice(k, 1)
        continue
      }
      const v = actor.slot.needles.teeth.v[arc.tooth]!
      const from = coreOf(actor.at)
      const to = wallAtComb(actor.at, v, 0, flatness(actor.run?.rate ?? 0))
      const flicker = Math.floor(time * 48)
      const n = 44
      const gain = arc.strength * night * (1 - age) ** 1.4 * (0.7 + 0.6 * hash(flicker + arc.seed))
      const point = (t: number): Vec3 => {
        const swing = Math.sin(Math.PI * t) * 0.09
        const wander = (axis: number): number => {
          let s = 0
          for (const [f, a] of [[3, 1], [7, 0.5], [17, 0.26], [38, 0.13]] as const) {
            const x = t * f
            const i0 = Math.floor(x)
            const w = x - i0
            const h = (q: number): number => hash(arc.seed + flicker * 7 + axis * 31 + f * 101 + q) * 2 - 1
            s += a * (h(i0) * (1 - w) + h(i0 + 1) * w)
          }
          return s * swing
        }
        return [from[0] + (to[0] - from[0]) * t + wander(0), from[1] + (to[1] - from[1]) * t + wander(1), from[2] + (to[2] - from[2]) * t + wander(2)]
      }
      const tone = (c: number, cool: number): number => (cool * 0.72 + c * 0.28) * gain * 7
      const [r, g, b] = [tone(arc.color[0], 0.86), tone(arc.color[1], 0.92), tone(arc.color[2], 1)]
      let last = point(0)
      for (let j = 1; j <= n; j++) {
        const next = point(j / n)
        lines.push(...last, 0.0015, ...next, 0, r, g, b, 0, 1, 1)
        last = next
      }
      // Seen from outside it is only the light it throws on the wall in between: a haze near the star, a point where it lands.
      const radius = Math.hypot(to[0] - from[0], to[2] - from[2])
      // `|| 1`: straight above the star there is no horizontal line of sight, and one NaN would spread through the bloom.
      const facing = ((to[0] - from[0]) * (eye[0] - from[0]) + (to[2] - from[2]) * (eye[2] - from[2])) / (radius * Math.hypot(eye[0] - from[0], eye[2] - from[2]) || 1)
      const murky = SEE_THROUGH[actor.vessel.body] ? 0.06 : 1
      const depth = (t: number): number => murky * radius * (Math.sqrt(1 - t * t * (1 - facing * facing)) - t * facing)
      const steps = 9
      last = point(0)
      for (let j = 1; j <= steps; j++) {
        const t = 1 - (1 - j / steps) ** 2
        const next = point(t)
        const away = 0.003 + 0.15 * depth(1 - (1 - (j - 0.5) / steps) ** 2)
        const k = 0.0026 / away
        lines.push(...last, 0.0015, ...next, away, r * k, g * k, b * k, 0, 1, 1)
        last = next
      }
    }
  }

  const away = (a: Actor, eye: Vec3): number => Math.hypot(a.at.x - eye[0], a.at.z - eye[2])
  const seeThrough = (a: Actor): boolean => SEE_THROUGH[a.vessel.body]! || a.slot.probed < SCAN_SHOWS
  const inPieces = ({ slot: { broken } }: Actor): boolean => broken !== null && broken.since < MEND && late !== null && late.shards.ready && late.breaks.ready

  /** pixel: angle of one, or 0 for the reflection. */
  function drawVessels(actors: readonly Actor[], which: readonly Actor[], eye: Vec3, pixel: number): void {
    for (const a of which) {
      if (a.slot.presence < 0.002) continue
      const size = a.at.girth / (pixel * Math.max(away(a, eye), 0.1))
      const mesh = pixel ? meshes.find((m) => size < m.upTo)!.mesh : mirrorMesh
      const within = pixel && late?.within.ready ? insideOf(a.at, eye) : 0
      const { broken } = a.slot
      const take = (p: Program): void => {
        p.use()
        p.i('uPlain', pixel ? 0 : 1)
        p.i('uRows', mesh.rows)
        p.i('uIndex', actors.indexOf(a))
        p.f('uWithin', within)
        p.f('uBroken', broken?.u ?? 0, broken?.v ?? 0, broken?.since ?? 0, broken?.force ?? 0)
      }
      if (broken && inPieces(a)) {
        const { shards, breaks } = late!
        gl.bindVertexArray(broken.vao)
        take(shards.program)
        gl.cullFace(gl.FRONT)
        shards.program.i('uFace', 1)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, broken.count)
        gl.cullFace(gl.BACK)
        shards.program.i('uFace', 0)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, broken.count)
        gl.disable(gl.CULL_FACE)
        take(breaks.program)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, broken.seams)
        gl.enable(gl.CULL_FACE)
        continue
      }
      gl.bindVertexArray(mesh.vao)
      const part = (p: Program, from: number, to: number): void => {
        take(p)
        gl.drawElements(gl.TRIANGLES, to - from, gl.UNSIGNED_INT, from * 4)
      }
      if (within < 1 || !isUnderLip(a.at, eye)) part(programs.vessel, 0, within ? mesh.inner : mesh.count)
      if (within) part(late!.within.program, mesh.inner, mesh.count)
    }
  }

  /**
   * What nobody needs before climbing into a vessel. Compiled with the rest it held the first picture back by half a second
   * on the first day, so it follows once that picture stands. Until it is there the program for the outside draws the inner
   * side too, as it does for those who only look in.
   */
  interface Late { program: Program; practise: (() => void)[]; ready: boolean }
  let late: { within: Late; shards: Late; breaks: Late } | null = null
  let pictures = 0
  function fetch(): void {
    if (!late) {
      if (!film && ++pictures < 3) return
      late = {
        within: lately(program('within', VESSEL_VERT, WITHIN_FRAG), () => gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_INT, 0), mirrorMesh.vao, false),
        shards: lately(program('shards', SHARDS_VERT, SHARDS_FRAG), () => gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1), fractures.sample.vao, true),
        breaks: lately(program('breaks', BREAK_VERT, BREAK_FRAG), () => gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1), fractures.sample.vao, true),
      }
    }
    // One step a frame, as each of them stops the picture for a moment on the first day. A film waits: it has no second first frame.
    for (;;) {
      const next = Object.values(late).find((l) => !l.ready && (film || l.program.ready))
      if (!next) return
      next.practise.shift()!()
      next.ready = next.practise.length === 0
      if (!film) return
    }
  }
  function lately(p: Program, draw: () => void, vao: WebGLVertexArrayObject, mirrored: boolean): Late {
    const once = (target: 'main' | 'mirror', blend: boolean) => (): void => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets![target].framebuffer)
      if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA) }
      p.use()
      gl.bindVertexArray(vao)
      draw()
      gl.disable(gl.BLEND)
    }
    return { program: p, practise: [once('main', false), once('main', true), ...(mirrored ? [once('mirror', false)] : [])], ready: false }
  }

  /**
   * Metal finishes a program only when something is drawn with it, and once more for every kind of target and of blending.
   * Left to the first vessel, that stopped the picture for most of a second just as a piece was opening.
   */
  function rehearse(t: NonNullable<typeof targets>): void {
    const triangle = (p: Program, vao: WebGLVertexArrayObject): void => {
      p.use()
      gl.bindVertexArray(vao)
      gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_INT, 0)
    }
    const strip = (p: Program, vao: WebGLVertexArrayObject): void => {
      p.use()
      gl.bindVertexArray(vao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1)
    }
    for (const batch of [posts, lines, glows]) batch.blank(gl)
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, sceneBuffer)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.mirror.framebuffer)
    triangle(programs.vessel, mirrorMesh.vao)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.main.framebuffer)
    triangle(programs.vessel, mirrorMesh.vao)
    strip(programs.post, postVao)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    triangle(programs.vessel, mirrorMesh.vao)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.image.framebuffer)
    strip(programs.line, lineVao)
    strip(programs.glow, glowVao)
    strip(programs.film, empty)
    weave.rehearse()
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.main.framebuffer)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    triangle(programs.mound, hill.vao)
    gl.disable(gl.BLEND)
    lamps.reserve(1)
    lamps.draft(0, 0, true)
    rehearsed = true
  }
  let rehearsed = false

  function render(frame: FrameState): void {
    if (gl.isContextLost()) return
    allocate()
    const t = targets!
    if (!rehearsed) rehearse(t)
    fetch()
    timer.poll()
    const actors = gather(frame)
    remember(actors, frame.dt)
    const eye = eyeOf(frame.camera)
    furnish(frame, actors, eye)
    const ends = new Map<number, End>(actors.map(({ vessel, at, slot, run }) => [
      vessel.id, { at, needles: slot.needles, level: run?.level ?? 0, rate: run?.rate ?? 0, presence: slot.presence },
    ]))
    weave.gather(frame, workshop.world.links, workshop.world.bpm, ends, lines, glows)
    for (const batch of [posts, lines, glows]) batch.upload(gl)
    describe(frame, actors)

    throwLight(actors)
    // From inside a wall that lets nothing through there is no floor to be seen, no mirror image, and hardly a neighbour.
    const cave = actors.find((a) => !seeThrough(a) && !inPieces(a) && isUnderLip(a.at, eye))
    const fromNear = actors.filter((a) => !cave || a === cave || peepsOver(a.at, { at: cave.at, eye })).sort((a, b) => away(a, eye) - away(b, eye))
    const clear = fromNear.filter(seeThrough).reverse()

    const ablaze = frame.dusk > 0.02 && actors.some((a) => a.heat > 0.4 && a.glow > 0.004)
    /** What climbs from the light of hot vessels, for whichever camera is bound. Until the air needs its target nobody else does. */
    const kindleSky = (share: number): void => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.air.framebuffer)
      gl.viewport(0, 0, t.air.width * share, t.air.height * share)
      if (ablaze) {
        programs.tongues.use()
        fullscreen()
      } else {
        gl.clearColor(0, 0, 0, 1)
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
      bind(UNIT.air, gl.TEXTURE_2D, t.air.color)
    }

    timer.begin('shape of the floor')
    gl.disable(gl.DEPTH_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, swell.framebuffer)
    gl.viewport(0, 0, SWELL_SIZE, SWELL_SIZE)
    programs.swell.use()
    fullscreen()
    bind(UNIT.depth, gl.TEXTURE_2D, swell.color)

    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.depthFunc(gl.LEQUAL)
    if (!cave) {
      // mirror image of everything above the floor
      timer.begin('mirror: flames')
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, mirrorBuffer)
      kindleSky(0.5)
      timer.begin('mirror: vessels')
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.mirror.framebuffer)
      gl.viewport(0, 0, t.mirror.width, t.mirror.height)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.CULL_FACE)
      gl.frontFace(gl.CW)
      drawVessels(actors, fromNear, eye, 0)
      gl.frontFace(gl.CCW)
      gl.disable(gl.CULL_FACE)
      timer.begin('mirror: sky')
      programs.sky.use()
      fullscreen()
      bind(UNIT.mirror, gl.TEXTURE_2D, t.mirror.color)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, sceneBuffer)
    }

    timer.begin('flames')
    kindleSky(1)
    timer.begin('opaque vessels')
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.main.framebuffer)
    gl.viewport(0, 0, width, height)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.CULL_FACE)
    const pixel = (2 * Math.tan((frame.camera.fov * TAU) / 2)) / height
    drawVessels(actors, fromNear.filter((a) => !seeThrough(a)), eye, pixel)
    gl.disable(gl.CULL_FACE)
    programs.post.use()
    gl.bindVertexArray(postVao)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SIDES + 1) * 2, posts.count)
    timer.begin('floor and sky')
    programs.ground.use()
    fullscreen()
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    engravings.draw(frame.engravings, eye)
    gl.depthMask(true)
    if (clear.length) {
      timer.begin('behind')
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.main.framebuffer)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.behind.framebuffer)
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.main.framebuffer)
      bind(UNIT.scene, gl.TEXTURE_2D, t.behind.color)
      timer.begin('clear vessels')
      gl.enable(gl.CULL_FACE)
      drawVessels(actors, clear, eye, pixel)
      gl.disable(gl.CULL_FACE)
    }
    if (frame.mound) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      programs.mound.use()
      gl.bindVertexArray(hill.vao)
      gl.drawElements(gl.TRIANGLES, hill.count, gl.UNSIGNED_INT, 0)
    }
    gl.disable(gl.BLEND)
    timer.begin('resolve')
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.main.framebuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.resolved.framebuffer)
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    gl.disable(gl.DEPTH_TEST)
    bind(UNIT.depth, gl.TEXTURE_2D, t.resolved.depth)
    bind(UNIT.scene, gl.TEXTURE_2D, t.resolved.color)

    timer.begin('air')
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.air.framebuffer)
    gl.viewport(0, 0, t.air.width, t.air.height)
    if (frame.dusk > 0.1) {
      programs.air.use()
      fullscreen()
    } else {
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    bind(UNIT.air, gl.TEXTURE_2D, t.air.color)

    timer.begin('develop, lines, stars')
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.image.framebuffer)
    gl.viewport(0, 0, width, height)
    programs.develop.use()
    fullscreen()
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    weave.draw()
    programs.line.use()
    gl.bindVertexArray(lineVao)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines.count)
    programs.glow.use()
    gl.bindVertexArray(glowVao)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, glows.count)
    if (actors.some((a) => a.eager[0]! > 0.004)) {
      programs.film.use()
      gl.bindVertexArray(empty)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, actors.length)
    }
    gl.disable(gl.BLEND)
    bind(UNIT.image, gl.TEXTURE_2D, t.image.color)

    timer.begin('bloom')
    programs.down.use()
    let from: Target = t.image
    t.bloom.forEach((to, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.framebuffer)
      gl.viewport(0, 0, to.width, to.height)
      bind(UNIT.work, gl.TEXTURE_2D, from.color)
      programs.down.f('uTexel', 1 / from.width, 1 / from.height)
      programs.down.f('uFirst', i === 0 ? 1 : 0)
      fullscreen()
      from = to
    })
    programs.up.use()
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    for (let i = t.bloom.length - 1; i > 0; i--) {
      const src = t.bloom[i]!
      const to = t.bloom[i - 1]!
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.framebuffer)
      gl.viewport(0, 0, to.width, to.height)
      bind(UNIT.work, gl.TEXTURE_2D, src.color)
      programs.up.f('uTexel', 1 / src.width, 1 / src.height)
      programs.up.f('uGain', 0.8)
      fullscreen()
    }
    gl.disable(gl.BLEND)
    bind(UNIT.bloom, gl.TEXTURE_2D, t.bloom[0]!.color)

    timer.begin('print')
    const bloomGain = 0.012 + 0.022 * frame.dusk
    const enlarges = paper[0] > t.proof.width
    gl.bindFramebuffer(gl.FRAMEBUFFER, enlarges ? t.proof.framebuffer : null)
    gl.viewport(0, 0, t.proof.width, t.proof.height)
    programs.finish.use()
    programs.finish.f('uBloomGain', bloomGain)
    programs.finish.i('uGrained', enlarges ? 0 : 1)
    fullscreen()
    if (enlarges) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, paper[0], paper[1])
      bind(UNIT.work, gl.TEXTURE_2D, t.proof.color)
      programs.enlarge.use()
      fullscreen()
    }
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    tiles.draw(frame.tiles, css, paper, bloomGain)
    gl.disable(gl.BLEND)
    timer.end()
  }

  const view: GuraphView = {
    get timing() { return timer.ms },
    get complete() { return late !== null && Object.values(late).every((l) => l.ready) },
    get measure() { return timer.enabled },
    set measure(on) { if (on && !timer.enabled) timer.clear(); timer.enabled = on },
    get quality() { return quality },
    set quality(q) { quality = clamp(q, 0.25, 1) },
    resize(w, h, dpr) { css = [Math.max(1, w), Math.max(1, h), dpr] },
    render,
    dispose() {
      unsubscribe()
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
  return view
}

if (LAYERS !== 8) throw new Error('the relief textures hold exactly eight layers')
