/**
 * The shared vocabulary of GuRaph. Every module speaks in these terms; nobody redefines them.
 *
 * A vessel is a score wrapped around a wall of clay:
 *   once around = one loop · height = pitch · relief = loudness · clay = timbre · silhouette = EQ.
 * Vessels are the only kind of node. Fire, water and wind are the only kinds of edge:
 *   fire carries time, water carries sound, wind carries motion.
 *
 * Angles are measured in turns (0..1), never radians, until the last moment before a sin/cos.
 */

/** Angular cells in one revolution. */
export const COLS = 1024
/** Vertical cells, row 0 at the foot, row ROWS-1 at the rim. */
export const ROWS = 128
/** Six sounding clays, then the gold seam, then silent finger dents. */
export const LAYERS = 8
export const CLAYS = 6
export const GOLD = 6
export const PRESS = 7
export const FIELD_SIZE = LAYERS * ROWS * COLS
/** Radius samples from foot to rim. */
export const PROFILE_N = 64
export const MAX_VESSELS = 12
export const MAX_LINKS = 24
/**
 * World angle at which the comb touches a vessel. 0 faces the default camera (+z), 0.25 is its right (+x).
 * Wheels turn clockwise seen from above, so marks made in front travel left into the comb.
 */
export const COMB_ANGLE = 0.75

export type ClayId = 0 | 1 | 2 | 3 | 4 | 5

export interface ClaySpec {
  readonly id: ClayId
  readonly key: 'glass' | 'jade' | 'copper' | 'obsidian' | 'smoke' | 'volt'
  readonly name: string
  /** What it sounds like, in the words shown to the player. */
  readonly voice: string
  /** Colour of the material in white light, linear RGB. */
  readonly glaze: readonly [number, number, number]
  /** Colour of the core's light after passing through it, linear RGB. */
  readonly light: readonly [number, number, number]
}

export const CLAY_SPECS: readonly ClaySpec[] = [
  { id: 0, key: 'glass', name: 'GLASS', voice: '鐘', glaze: [0.88, 0.93, 0.95], light: [0.96, 0.97, 1.0] },
  { id: 1, key: 'jade', name: 'HALO', voice: '息と合唱', glaze: [0.34, 0.6, 0.76], light: [0.44, 0.85, 1.0] },
  { id: 2, key: 'copper', name: 'COPPER', voice: '弓と低音', glaze: [0.6, 0.16, 0.05], light: [1.0, 0.3, 0.07] },
  { id: 3, key: 'obsidian', name: 'ONYX', voice: '打つ', glaze: [0.012, 0.011, 0.016], light: [0.66, 0.42, 1.0] },
  { id: 4, key: 'smoke', name: 'VAPOR', voice: '塵と風', glaze: [0.5, 0.57, 0.63], light: [0.62, 0.74, 0.86] },
  { id: 5, key: 'volt', name: 'VOLT', voice: '電気', glaze: [0.015, 0.05, 0.5], light: [0.1, 0.3, 1.0] },
]

/** The five elements plus the bare hand: everything the player can hold. */
export type Element = 'hand' | 'earth' | 'water' | 'fire' | 'wind' | 'void'
/** Ways of laying clay: a finger line, parallel lines, a pattern rolled once around, a burst of nicks. */
export type Mark = 'line' | 'comb' | 'rope' | 'chatter'

export type ScaleId =
  | 'ritsu'
  | 'hirajoshi'
  | 'miyako'
  | 'ryukyu'
  | 'slendro'
  | 'dorian'
  | 'just'
  | 'harmonic'
  | 'whole'
  | 'bohlen'
  | 'chromatic'

export interface Vessel {
  readonly id: number
  name: string
  /** Clay the bare wall is made of. Tints the wall; makes no sound by itself. */
  body: ClayId
  x: number
  z: number
  /** World units. Also stretches the pitch span: see pitch.ts. */
  height: number
  /** PROFILE_N radii in world units from foot to rim. Also the EQ curve. */
  profile: Float32Array
  /** Turns of shear between foot and rim. A chord becomes an arpeggio. */
  twist: number
  /** 0..1, how far the vessel sits off centre. The wheel lurches: swing. */
  lean: number
  /** Beats per revolution: whole numbers up to 32, or 0.5 and 0.25 for stuttering shards. */
  beats: number
  /** Wheel speed multiplier. 1 runs in time with the world; thousands reach audio rate. */
  speed: number
  /** Phase offset in turns. */
  offset: number
  /** Semitones the foot is raised above C1. The comb keeps to the world's scale, so marks stay in key. */
  shift: number
  /** 0..1 — reverb send, longer tails, wet sheen. */
  wet: number
  /** 0..1 — saturation, brightness, incandescence. */
  heat: number
  /** Turns it burns before the fire leaves along its trails. 0 burns until put out. */
  burn: number
  /** Whether it is lit when the piece starts. */
  kindled: boolean
  /** Relief, 0..1 per cell. index = (layer * ROWS + row) * COLS + col. */
  field: Float32Array
}

export type LinkKind = 'fire' | 'water' | 'wind'
/** Where a hand or the wind meets a vessel. */
export type Zone = 'mouth' | 'rim' | 'body' | 'foot'

export interface Link {
  readonly id: number
  readonly kind: LinkKind
  readonly from: number
  readonly to: number
  /** water: share of the sound that is poured · wind: depth · fire: chance that it catches. */
  amount: number
  /** fire: beats the ember travels. */
  beats: number
  /** fire: ground polyline x0,z0,x1,z1,… from the source foot to the target foot. */
  path: number[]
  /** wind: what it moves on the target — mouth: heat, rim: twist, body: girth, foot: speed. */
  zone: Zone
}

export interface World {
  version: 1
  seed: number
  title: string
  bpm: number
  scale: ScaleId
  /** Semitones above C. */
  root: number
  /** 0..1 — how wet the ground is: mirror on the floor, length of the world's reverb. */
  space: number
  /** 0 noon … 1 night. null follows the fire. */
  dusk: number | null
  vessels: Vessel[]
  links: Link[]
}

/** A rectangle of changed relief. Columns wrap: col0 + cols may exceed COLS. */
export interface Dirty {
  /** Bit i set = layer i changed. */
  layers: number
  col0: number
  cols: number
  row0: number
  rows: number
}

export interface ShatterInfo {
  id: number
  /** 0..1 */
  force: number
  /** Where it hit. */
  u: number
  v: number
  /** Shard index per coarse cell, SHARD_COLS × SHARD_ROWS, row-major from the foot. */
  map: Uint8Array
  count: number
}
export const SHARD_COLS = 256
export const SHARD_ROWS = 64

export type Change =
  | { kind: 'reset' }
  | { kind: 'world' }
  | { kind: 'vessel-added'; id: number }
  | { kind: 'vessel-removed'; id: number }
  /** Any scalar or the profile changed. */
  | { kind: 'vessel'; id: number }
  /** `passing`: by somebody who writes all the time and leaves no step of undo behind. */
  | { kind: 'field'; id: number; dirty: Dirty; passing?: true }
  | { kind: 'shatter'; info: ShatterInfo }
  | { kind: 'link-added'; id: number }
  | { kind: 'link'; id: number }
  | { kind: 'link-removed'; id: number }

export interface At {
  /** Position in the loop, in turns: 0 is the downbeat. The column of the field is u · COLS. */
  u: number
  /** Height 0..1. */
  v: number
}

export interface LayOptions {
  /** 0..1 thickness added per stamp. */
  amount?: number
  /** Length along the turn, in turns. */
  width?: number
  /** Thickness in v; default about one comb tooth. */
  height?: number
  /** 0 = symmetric, 1 = sharp front and long tail in reading order. */
  tail?: number
}

/**
 * Radii are fractions of the wall's height; brushes are round on the wall whatever its girth (geometry.ts colsPerRow).
 *
 * Every way of touching the world. The player's hands, the AI's hands and saved pieces all go through these verbs,
 * so anything one of them can do the others can do, see and undo.
 */
export interface Workshop {
  readonly world: World
  subscribe(listener: (change: Change) => void): () => void
  vessel(id: number): Vessel | undefined
  link(id: number): Link | undefined

  // 土
  raise(x: number, z: number, clay: ClayId, height?: number): Vessel | null
  /** Drag a line of clay. from === to stamps a single drop. */
  lay(id: number, clay: ClayId, from: At, to: At, options?: LayOptions): void
  /** Parallel lines at the given v offsets: a chord. */
  comb(id: number, clay: ClayId, from: At, to: At, offsets: readonly number[], options?: LayOptions): void
  /** Roll a cord once around: pulses spread over steps, Euclid-wise. */
  rope(id: number, clay: ClayId, v: number, pattern: RopePattern, options?: LayOptions): void
  /** A blade bouncing on the turning wall: a burst of nicks. */
  chatter(id: number, clay: ClayId, at: At, burst: ChatterBurst, options?: LayOptions): void
  /** Press a picture into the wall. Values 0..1, row 0 at the foot; stretched over the whole wall unless an area is given. */
  imprint(id: number, clay: ClayId, image: Imprint): void
  /**
   * Overwrite whole columns in all six clays at once: CLAYS planes of ROWS rows of `cols` columns, row 0 at the foot.
   * Undo knows nothing of it. A camera writes for as long as it looks, and its steps would push everything else out.
   */
  expose(id: number, col: number, cols: number, data: Float32Array): void

  // 水
  smooth(id: number, at: At, radius: number, amount: number): void
  dampen(id: number, wet: number): void
  pour(from: number, to: number, amount?: number): Link | null

  // 火
  kindle(id: number, on: boolean): void
  heat(id: number, heat: number): void
  setBurn(id: number, turns: number): void
  trail(from: number, to: number, path?: readonly number[]): Link | null

  // 風
  spin(id: number, speed: number): void
  blow(from: number, to: number, zone: Zone, amount?: number): Link | null
  setTempo(bpm: number): void

  // 空
  scrape(id: number, at: At, radius: number, amount: number): void
  cut(link: number): void
  sink(id: number): void

  // 手
  /** Drag the patterned skin itself: relief moves in time and pitch. */
  push(id: number, at: At, du: number, dv: number, radius: number): void
  /** Fold the loop over itself once: twice the density, a varied second half. */
  fold(id: number, seed?: number): void
  /** Break and mend with gold: shards of time and pitch change places. */
  shatter(id: number, force: number, at?: At, seed?: number): ShatterInfo | null
  shape(id: number, v: number, dr: number, width: number): void
  /** The whole silhouette at once: radii at even heights from foot to rim, two of them or many. */
  setProfile(id: number, radii: readonly number[]): void
  setTwist(id: number, twist: number): void
  setHeight(id: number, height: number): void
  setLean(id: number, lean: number): void
  setBeats(id: number, beats: number): void
  setOffset(id: number, turns: number): void
  transpose(id: number, semitones: number): void
  move(id: number, x: number, z: number): void
  /** Press one vessel into another; the second one disappears. */
  merge(into: number, other: number): void
  /** A second vessel just like this one. The edges stay with the first. */
  copy(id: number, x: number, z: number): Vessel | null
  /** Tear a lump of the wall off and set it down as a vessel of its own. */
  tear(id: number, at: At, radius: number, x: number, z: number): Vessel | null
  rename(id: number, name: string): void
  setLinkAmount(link: number, amount: number): void

  // 世界
  tune(scale: ScaleId, root?: number): void
  setSpace(space: number): void
  setDusk(dusk: number | null): void
  retitle(title: string): void

  /** Everything between begin and commit is one step of undo. Nested calls join the outer step. */
  begin(): void
  /** True when there is now one step more to go back. */
  commit(): boolean
  undo(): boolean
  redo(): boolean

  /** Replace the whole world. */
  load(world: World): void
}

export interface RopePattern {
  pulses: number
  steps: number
  /** Steps of rotation. */
  rotate?: number
  /** 0..1 accent depth: how unevenly the cord was twisted. */
  accent?: number
}

export interface ChatterBurst {
  count: number
  /** Turns covered by the whole burst. */
  length: number
  /** Ratio between successive gaps: <1 accelerates like a bouncing ball, >1 slows down. */
  ratio?: number
  /** Drift in v over the burst. */
  climb?: number
}

export interface Imprint {
  data: Float32Array
  cols: number
  rows: number
  /** 'max' keeps what is there, 'replace' overwrites the layer. */
  mode?: 'max' | 'replace'
  area?: { u0: number; u1: number; v0: number; v1: number }
}

// ---------------------------------------------------------------------------------------------------------------------
// What the running piece looks like from outside the audio thread
// ---------------------------------------------------------------------------------------------------------------------

export interface VesselRuntime {
  /** Turns since the start, already lurching with lean. Never wrapped. Column under world angle a: see geometry.ts. */
  phase: number
  /** Turns per second right now. */
  rate: number
  burning: boolean
  /** 0..1, eases in and out with the fire. */
  glow: number
  /** Turns until the fire leaves. NaN when it burns until put out. */
  turnsLeft: number
  /** 1 → 0 after the fire has gone, while the glaze pings. */
  cooling: number
  /** Output meters, 0..1. */
  level: number
  low: number
  mid: number
  high: number
  /** Offsets the wind adds to the stored parameters. */
  gust: { heat: number; twist: number; girth: number; speed: number }
}

export interface Ember {
  link: number
  /** 0 at the source … 1 on arrival. */
  t: number
}

export interface Runtime {
  /** Seconds on the clock the sound is heard by. */
  time: number
  beat: number
  playing: boolean
  vessels: Map<number, VesselRuntime>
  embers: Ember[]
  /** Signal level flowing through each water link, 0..1. */
  streams: Map<number, number>
  /** Master level 0..1. */
  level: number
}

/** The audio side as seen from the page. Works before the audio context may start: wheels turn silently. */
export interface SoundHost {
  readonly running: boolean
  /** Must be called from inside a user gesture. */
  start(): Promise<void>
  attach(workshop: Workshop): void
  /** Current state extrapolated to now; call once per animation frame. */
  runtime(): Runtime

  play(): void
  stop(): void
  /** Light or put out one vessel right now without changing whether it is lit at the start. */
  ignite(id: number, on: boolean): void
  /** A palm on the wheel: it brakes, and catches up with the world when released. */
  hold(id: number, held: boolean): void
  /** Turn a held wheel by hand. */
  scrub(id: number, turns: number): void
  /** The finger itself sounds while it touches. Others of the same hand are told apart by their number, 0 to 4; 5 to 14 are keys. */
  touch(id: number, clay: ClayId, v: number, pressure: number, finger?: number): void
  /** Without a number the whole hand leaves, and the keys stay down. */
  release(id: number, finger?: number): void
  /** Rap on the wall: the body answers with its own resonance. */
  knock(id: number, v: number, force: number): void
  /** A scan has reached the vessel: everything on its wall answers once, foot to rim, like a sonar echo. */
  ping(id: number, force: number): void
  /** The ear is inside this vessel: the others are heard through its wall. Null: back in the room. */
  attend(id: number | null): void
  setVolume(volume: number): void
  /** For recording a performance. Null until running. */
  readonly output: AudioNode | null
}

// ---------------------------------------------------------------------------------------------------------------------
// What the view draws
// ---------------------------------------------------------------------------------------------------------------------

export interface Camera {
  /** Point looked at. */
  target: [number, number, number]
  /** Turns around the vertical axis; 0 looks from +z towards -z. */
  yaw: number
  /** Turns above the horizon. */
  pitch: number
  distance: number
  /** Vertical field of view in turns. */
  fov: number
}

export interface Contact {
  vessel: number
  /** World angle in turns, not pot-frame: the finger stays put while the wall slides under it. */
  angle: number
  v: number
  /** World units. */
  radius: number
  pressure: number
  element: Element
  /** What the finger is leaving on the wall. */
  clay?: ClayId
  /** Whose finger this is, when it is not the player's. */
  by?: string
}

export type TileFace =
  | { kind: 'element'; element: Element }
  | { kind: 'clay'; clay: ClayId }
  | { kind: 'mark'; mark: Mark; clay: ClayId }
  | { kind: 'seal' }

/** A small sample chip of the material, floating in front of the camera. CSS pixels, origin top left. */
export interface Tile {
  x: number
  y: number
  w: number
  h: number
  face: TileFace
  glyph: string
  /** 0..1 eased by the hands. */
  selected: number
  hover: number
  alpha: number
}

/** Text etched into the floor. */
export interface Engraving {
  text: string
  x: number
  z: number
  /** Cap height in world units. */
  size: number
  align: 'left' | 'center' | 'right'
  alpha: number
  /** From which side it reads upright, in turns like Camera.yaw. 0 when left out. */
  yaw?: number
}

/** A pulse travelling outwards over the floor. Vessels answer when it reaches them. */
export interface Scan {
  x: number
  z: number
  /** World units from the origin to the wave front. */
  radius: number
  /** 1 when sent, 0 when spent. */
  strength: number
}
/** World units a scan travels per second. */
export const SCAN_SPEED = 5
/** Seconds the scan line takes to climb a vessel from foot to rim. */
export const SCAN_CLIMB = 0.7

export interface FrameState {
  /** Seconds since the page opened. */
  time: number
  dt: number
  camera: Camera
  /** 0 noon … 1 night, already eased. */
  dusk: number
  runtime: Runtime
  /** Fingers on clay right now: the player's and the AI's. */
  contacts: Contact[]
  hover: { vessel: number; zone: Zone | 'comb' | 'wheel' } | null
  /** An edge that is being drawn. */
  draft: { kind: LinkKind; from: number; to: [number, number, number]; target: number | null; path: number[] } | null
  /** Ground being pulled up before it becomes a vessel. */
  mound: { x: number; z: number; height: number; clay: ClayId } | null
  /** Vessels off the ground: metres above it, and a jelly-like lateral bend in world units at the rim. */
  poses: Map<number, { lift: number; bendX: number; bendZ: number; squash: number }>
  scans: Scan[]
  tiles: Tile[]
  engravings: Engraving[]
}

export interface View {
  resize(cssWidth: number, cssHeight: number, dpr: number): void
  render(frame: FrameState): void
  /** 0.5 … 1, lowered when frames take too long. */
  quality: number
  dispose(): void
}
