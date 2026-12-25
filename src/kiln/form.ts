import { CLAYS, CLAY_SPECS, COLS, COMB_ANGLE, GOLD, LAYERS, PRESS, ROWS, type Vessel, type World } from '../core/contract.ts'
import { RELIEF_CLAY, RELIEF_GOLD, RELIEF_PRESS, radiusAt } from '../core/geometry.ts'
import { TAU, clamp, frac, lerp, smoothstep } from '../core/math.ts'
import type { Note } from './worker.ts'
import { type Entry, crc32, zip } from './zip.ts'

/** Millimetres per world unit: a vessel of height 2 is as tall as a cup for tea without a handle. */
const MM = 60
/** The least thickness of clay anywhere. Thinner walls break when the print is taken off the plate. */
export const WALL_MM = 2.4
/** What the wall is made with: the difference is what the grid may lose. */
const MADE = 2.62
const FLOOR = 3
/** Height of the rounded lip. */
const LIP = 1.3
/** Distance between two points on the skin. A nozzle of 0.4 mm cannot draw anything finer. */
const GRAIN = 0.46
/** A neck is never closed. */
const NARROWEST = 0.8

/** One skin around the clay: rings of points from the middle of the foot outwards, up, over the lip, down inside, to the middle of the floor. */
export interface Solid {
  /** Millimetres, z up. */
  points: Float32Array<ArrayBuffer>
  /** sRGB, 0..1, one for every point. */
  colors: Float32Array<ArrayBuffer>
  /** Counterclockwise seen from outside. */
  faces: Uint32Array<ArrayBuffer>
  around: number
  /** The last ring of the outer wall, the first one of the inner wall, and the point in the middle of the floor. The lip lies between. */
  outside: number
  inside: number
  rings: number
}

/** A stored stroke is bell-shaped; as a bead it has an edge. The same bend as in view/shaders/vessel.ts: what is printed is what was seen. */
const bead = (a: number): number => Math.sqrt(clamp(1 + Math.log(Math.max(a, 1e-4)) * 0.4, 0, 1)) * (0.76 + 0.24 * a)

const PORCELAIN = [0.86, 0.87, 0.86] as const
const GOLDEN = [0.83, 0.55, 0.17] as const
const srgb = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)

interface Skin {
  /** Millimetres the clay stands out. */
  out: number
  /** Millimetres a finger has pressed the wall in, zero or less. */
  dent: number
  color: [number, number, number]
}

/** Reads the wall between its cells with a cubic spline, as the view does: linear steps would be felt with a finger. */
function skinOf(vessel: Vessel): (u: number, v: number, into: Skin) => void {
  const { field } = vessel
  const used = Array.from({ length: LAYERS }, (_, l) => field.subarray(l * ROWS * COLS, (l + 1) * ROWS * COLS).some((x) => x > 0.004))
  const wall = PORCELAIN.map((c, i) => lerp(c, CLAY_SPECS[vessel.body]!.glaze[i]!, 0.3)) as [number, number, number]
  const [wx, wy] = [new Float64Array(4), new Float64Array(4)]
  const weights = (t: number, into: Float64Array): void => {
    const s = 1 - t
    into[0] = (s * s * s) / 6
    into[1] = (4 - 6 * t * t + 3 * t * t * t) / 6
    into[2] = (4 - 6 * s * s + 3 * s * s * s) / 6
    into[3] = (t * t * t) / 6
  }
  const amounts = new Float64Array(LAYERS)
  return (u, v, into) => {
    const [x, y] = [u * COLS - 0.5, v * ROWS - 0.5]
    const [i, j] = [Math.floor(x), Math.floor(y)]
    weights(x - i, wx)
    weights(y - j, wy)
    for (let l = 0; l < LAYERS; l++) {
      let sum = 0
      if (used[l])
        for (let r = 0; r < 4; r++) {
          const row = (l * ROWS + clamp(j + r - 1, 0, ROWS - 1)) * COLS
          for (let c = 0; c < 4; c++) sum += field[row + ((i + c - 1 + COLS) & (COLS - 1))]! * wx[c]! * wy[r]!
        }
      amounts[l] = sum
    }
    let cubes = 0
    const mixed = [0, 0, 0]
    for (let l = 0; l < CLAYS; l++) {
      const b = l === 4 ? 0.75 * smoothstep(0, 0.9, amounts[l]!) : bead(amounts[l]!)
      const cube = b * b * b
      cubes += cube
      for (let k = 0; k < 3; k++) mixed[k]! += cube * CLAY_SPECS[l]!.glaze[k]!
    }
    const body = Math.cbrt(cubes)
    const gold = smoothstep(0.1, 0.34, amounts[GOLD]!)
    const covered = smoothstep(0.12, 0.5, body)
    into.out = (RELIEF_CLAY * body + RELIEF_GOLD * gold) * MM
    into.dent = Math.min(0, RELIEF_PRESS * amounts[PRESS]! * MM)
    for (let k = 0; k < 3; k++) into.color[k] = srgb(lerp(lerp(wall[k]!, cubes > 0 ? mixed[k]! / cubes : 0, covered), GOLDEN[k]!, gold))
  }
}

export function formOf(vessel: Vessel): Solid {
  const tall = vessel.height * MM
  const girth = vessel.profile.reduce((a, b) => Math.max(a, b), 0) * MM
  const around = clamp(Math.round((TAU * girth) / GRAIN / 8) * 8, 128, COLS)
  const shoulder = tall - LIP
  const up = Math.max(24, Math.round(shoulder / GRAIN))
  const heightOf = (row: number): number => (shoulder * row) / up
  const skin = skinOf(vessel)
  const here: Skin = { out: 0, dent: 0, color: [0, 0, 0] }

  const outer = new Float32Array((up + 1) * around)
  /** The wall without what was laid on it, but with the dents: it is this that has to be thick enough. */
  const bare = new Float32Array((up + 1) * around)
  const tint = new Float32Array((up + 1) * around * 3)
  for (let row = 0; row <= up; row++) {
    const v = heightOf(row) / tall
    const radius = radiusAt(vessel.profile, v) * MM
    for (let i = 0; i < around; i++) {
      skin(frac(i / around - vessel.twist * (v - 0.5)), v, here)
      const at = row * around + i
      bare[at] = Math.max(NARROWEST + MADE, radius + here.dent)
      outer[at] = here.out
      tint.set(here.color, at * 3)
    }
  }
  soften(outer, up, around)
  for (let i = 0; i < outer.length; i++) outer[i]! += bare[i]!
  const inner = hollow(bare, up, around, shoulder / up)

  const floorRow = Math.ceil(FLOOR / (shoulder / up))
  // Inside nobody sees every half millimetre; only dents have to come through.
  const down: number[] = []
  for (let row = up; row > floorRow; row -= 3) down.push(row)
  down.push(floorRow)
  const lip = 7
  const rings = 1 + (up + 1) + lip + down.length
  const inside = 1 + (up + 1) + lip
  const count = (rings - 1) * around + 2
  const points = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const wall = PORCELAIN.map((c, i) => srgb(lerp(c, CLAY_SPECS[vessel.body]!.glaze[i]!, 0.3)))

  let at = 0
  const put = (r: number, i: number, z: number, color: ArrayLike<number>, from = 0): void => {
    const a = (COMB_ANGLE + i / around) * TAU
    points.set([Math.sin(a) * r, -Math.cos(a) * r, z], at)
    colors.set([color[from]!, color[from + 1]!, color[from + 2]!], at)
    at += 3
  }
  put(0, 0, 0, wall)
  for (let row = 0; row <= up; row++) for (let i = 0; i < around; i++) put(outer[row * around + i]!, i, heightOf(row), tint, (row * around + i) * 3)
  for (let k = 1; k <= lip; k++) {
    const turn = (Math.PI * k) / (lip + 1)
    for (let i = 0; i < around; i++) {
      const [a, b] = [outer[up * around + i]!, inner[up * around + i]!]
      put((a + b) / 2 + ((a - b) / 2) * Math.cos(turn), i, shoulder + LIP * Math.sin(turn), wall)
    }
  }
  for (const row of down) for (let i = 0; i < around; i++) put(inner[row * around + i]!, i, heightOf(row), wall)
  put(0, 0, heightOf(floorRow), wall)
  return { points, colors, faces: weave(around, rings), around, outside: up + 1, inside, rings }
}

/** A bead ends in a cliff, and a cliff on a grid is a saw. A slope of one grain each way is what the nozzle makes of it anyway. */
function soften(height: Float32Array, up: number, around: number): void {
  const was = height.slice()
  for (let row = 0; row <= up; row++)
    for (let i = 0; i < around; i++) {
      let sum = 0
      for (let r = -1; r <= 1; r++)
        for (let c = -1; c <= 1; c++) sum += was[clamp(row + r, 0, up) * around + ((i + c + around) % around)]! * (2 - Math.abs(r)) * (2 - Math.abs(c))
      height[row * around + i] = sum / 16
    }
}

/**
 * The inside of the wall: as far in as a ball of the wall's thickness reaches from any point of the outside. Moving
 * every point inwards by the same amount was rejected, on a shoulder that leaves the clay paper-thin.
 */
function hollow(bare: Float32Array, up: number, around: number, step: number): Float32Array {
  const inner = new Float32Array(bare.length)
  const reach = Math.ceil(MADE / step)
  for (let row = 0; row <= up; row++) {
    const wide = Math.min(around >> 1, Math.ceil((MADE * around) / (TAU * Math.max(1, bare[row * around]!))))
    for (let i = 0; i < around; i++) {
      let least = Infinity
      const arc = (TAU * bare[row * around + i]!) / around
      for (let dr = -reach; dr <= reach; dr++) {
        const r = row + dr
        if (r < 0 || r > up) continue
        const rest = MADE * MADE - dr * dr * step * step
        if (rest < 0) continue
        for (let di = -wide; di <= wide; di++) {
          const side = rest - di * di * arc * arc
          if (side >= 0) least = Math.min(least, bare[r * around + ((i + di + around) % around)]! - Math.sqrt(side))
        }
      }
      inner[row * around + i] = Math.max(NARROWEST, least)
    }
  }
  return inner
}

/** The same two triangles between any two rings, a fan at both ends: nothing is left open, and nothing has to be sewn. */
function weave(around: number, rings: number): Uint32Array<ArrayBuffer> {
  const faces = new Uint32Array((2 * (rings - 2) * around + 2 * around) * 3)
  const point = (ring: number, i: number): number => (ring === 0 ? 0 : 1 + (ring - 1) * around + (i % around))
  const last = 1 + (rings - 1) * around
  let at = 0
  for (let i = 0; i < around; i++) {
    faces.set([0, point(1, i + 1), point(1, i)], at)
    at += 3
  }
  for (let ring = 1; ring < rings - 1; ring++)
    for (let i = 0; i < around; i++) {
      const [a, b, c, d] = [point(ring, i), point(ring, i + 1), point(ring + 1, i + 1), point(ring + 1, i)]
      faces.set([a, b, c, a, c, d], at)
      at += 6
    }
  for (let i = 0; i < around; i++) {
    faces.set([point(rings - 1, i), point(rings - 1, i + 1), last], at)
    at += 3
  }
  return faces
}

export function toStl({ points, faces }: Solid): Uint8Array<ArrayBuffer> {
  const n = faces.length / 3
  const bytes = new Uint8Array(84 + 50 * n)
  // A binary file whose head begins with "solid" is taken for a text by half of the programs.
  bytes.set(new TextEncoder().encode('GuRaph, millimetres'))
  const v = new DataView(bytes.buffer)
  v.setUint32(80, n, true)
  for (let f = 0; f < n; f++) {
    const [a, b, c] = [faces[f * 3]! * 3, faces[f * 3 + 1]! * 3, faces[f * 3 + 2]! * 3]
    const [ux, uy, uz] = [points[b]! - points[a]!, points[b + 1]! - points[a + 1]!, points[b + 2]! - points[a + 2]!]
    const [wx, wy, wz] = [points[c]! - points[a]!, points[c + 1]! - points[a + 1]!, points[c + 2]! - points[a + 2]!]
    const [nx, ny, nz] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]
    const l = Math.hypot(nx, ny, nz) || 1
    let at = 84 + 50 * f
    for (const x of [nx / l, ny / l, nz / l, points[a]!, points[a + 1]!, points[a + 2]!, points[b]!, points[b + 1]!, points[b + 2]!, points[c]!, points[c + 1]!, points[c + 2]!]) {
      v.setFloat32(at, x, true)
      at += 4
    }
  }
  return bytes
}

/** Colours behind the coordinates: not in the standard, but read by Blender, MeshLab and the slicers of colour printers. */
export function toObj({ points, colors, faces }: Solid, name: string): string {
  const lines = ['# GuRaph, millimetres', `o ${name.replace(/\s+/g, '_')}`]
  for (let i = 0; i < points.length; i += 3)
    lines.push(`v ${points[i]!.toFixed(3)} ${points[i + 1]!.toFixed(3)} ${points[i + 2]!.toFixed(3)} ${colors[i]!.toFixed(3)} ${colors[i + 1]!.toFixed(3)} ${colors[i + 2]!.toFixed(3)}`)
  for (let f = 0; f < faces.length; f += 3) lines.push(`f ${faces[f]! + 1} ${faces[f + 1]! + 1} ${faces[f + 2]! + 1}`)
  return `${lines.join('\n')}\n`
}

/** Every vessel as STL for the printer and as OBJ for the colours, in one archive. */
export function bakeForms({ world }: { world: Pick<World, 'vessels'> }, note: Note): Blob {
  const entries: Entry[] = []
  world.vessels.forEach((v, i) => {
    const solid = formOf(v)
    const name = `${String(i + 1).padStart(2, '0')} ${(v.name || '器').replace(/[\\/:*?"<>|]/g, '_')}`
    for (const [end, bytes] of [['stl', toStl(solid)], ['obj', new TextEncoder().encode(toObj(solid, v.name || '器'))]] as const)
      entries.push({ name: `${name}.${end}`, content: new Blob([bytes]), crc: crc32(bytes) })
    note((i + 1) / world.vessels.length)
  })
  return zip(entries)
}
