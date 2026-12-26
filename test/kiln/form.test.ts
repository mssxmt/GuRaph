import { describe, expect, test } from 'vitest'
import { COLS, PRESS, PROFILE_N, ROWS, type Vessel } from '../../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld } from '../../src/core/fixture.ts'
import { angleOf } from '../../src/core/geometry.ts'
import { TAU } from '../../src/core/math.ts'
import { type Solid, WALL_MM, formOf, toObj, toStl } from '../../src/kiln/form.ts'

const plain = (over: Partial<Vessel> = {}): Vessel => ({ ...bareVessel(1, '壺', 0, 0, 1), ...over })

/** Every edge has to be walked exactly once in each direction. */
function openEdges({ faces }: Solid): number {
  const seen = new Map<number, number>()
  const most = faces.reduce((a, b) => Math.max(a, b), 0) + 1
  for (let f = 0; f < faces.length; f += 3)
    for (let k = 0; k < 3; k++) {
      const [a, b] = [faces[f + k]!, faces[f + ((k + 1) % 3)]!]
      const key = a * most + b
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  let bad = 0
  for (const [key, n] of seen) if (n !== 1 || seen.get((key % most) * most + Math.floor(key / most)) !== 1) bad++
  return bad
}
function volume({ points, faces }: Solid): number {
  let sum = 0
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => faces[f + k]! * 3) as [number, number, number]
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [a, a + 1, a + 2, b, b + 1, b + 2, c, c + 1, c + 2].map((i) => points[i]!) as number[] as [number, number, number, number, number, number, number, number, number]
    sum += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
  }
  return sum / 6
}
function extent({ points }: Solid): { lo: number[]; hi: number[] } {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  points.forEach((x, i) => {
    lo[i % 3] = Math.min(lo[i % 3]!, x)
    hi[i % 3] = Math.max(hi[i % 3]!, x)
  })
  return { lo, hi }
}
/** Least distance between the skin on the inside and the skin on the outside. */
function thinnest({ points, around, rings, inside, outside }: Solid): number {
  const at = (ring: number, i: number): [number, number, number] => {
    const k = (1 + (ring - 1) * around + i) * 3
    return [points[k]!, points[k + 1]!, points[k + 2]!]
  }
  let least = Infinity
  for (let r = inside; r < rings; r += 3)
    for (let i = 0; i < around; i += 7) {
      const p = at(r, i)
      for (let q = 1; q <= outside; q++) {
        if (Math.abs(at(q, i)[2] - p[2]) > 8) continue
        for (let d = -12; d <= 12; d++) {
          const o = at(q, (i + d + around) % around)
          least = Math.min(least, Math.hypot(o[0] - p[0], o[1] - p[1], o[2] - p[2]))
        }
      }
    }
  return least
}

describe('a vessel as something to hold', () => {
  const world = fixtureWorld()
  test('is one closed skin, whatever is on it', () => {
    for (const v of world.vessels) {
      const solid = formOf(v)
      expect(openEdges(solid), v.name).toBe(0)
      expect(volume(solid), v.name).toBeGreaterThan(1000)
      expect([...solid.points].every(Number.isFinite)).toBe(true)
    }
  })

  test('is 60 millimetres tall for every unit of height, and stands on the ground', () => {
    for (const height of [2, 1.5, 0.6]) {
      const { lo, hi } = extent(formOf(plain({ height })))
      expect(lo[2]).toBeCloseTo(0, 5)
      expect(hi[2]).toBeCloseTo(60 * height, 3)
    }
  })

  test('is hollow: the clay is far less than the body', () => {
    const v = plain({ profile: new Float32Array(PROFILE_N).fill(0.6) })
    const full = Math.PI * 36 * 36 * 120
    const clay = volume(formOf(v))
    expect(clay).toBeLessThan(full * 0.25)
    // It draws together at both ends, so there is less of it than of a tube.
    expect(clay).toBeGreaterThan(0.75 * 2 * Math.PI * 34 * 118 * WALL_MM)
  })

  test('has walls that can be printed, on steep shoulders and in deep dents too', () => {
    const shoulder = plain({ profile: Float32Array.from({ length: PROFILE_N }, (_, i) => (i < 30 ? 0.9 : i < 34 ? 0.9 - (i - 29) * 0.14 : 0.32)) })
    const dented = plain()
    for (let k = 0; k < 6; k++) dab(dented.field, PRESS, k / 6, 0.3 + k * 0.08, 1, 0.06, 5)
    for (const v of [plain(), shoulder, dented, world.vessels[2]!]) expect(thinnest(formOf(v))).toBeGreaterThanOrEqual(WALL_MM)
    expect(WALL_MM).toBeGreaterThanOrEqual(2.4)
  })

  test('carries its marks where they are played, twist included', () => {
    for (const twist of [0, 0.4]) {
      const v = plain({ twist })
      for (const [u, h] of [[0.1, 0.3], [0.6, 0.8]] as const) dab(v.field, 3, u, h, 1, 0.02, 2)
      const { points, around, outside } = formOf(v)
      const bare = formOf(plain())
      for (const [u, h] of [[0.1, 0.3], [0.6, 0.8]] as const) {
        let [most, angle] = [0, 0]
        for (let ring = 1; ring <= outside; ring++)
          for (let i = 0; i < around; i++) {
            const k = (1 + (ring - 1) * around + i) * 3
            if (Math.abs(points[k + 2]! - h * 120) > 1.2) continue
            const out = Math.hypot(points[k]!, points[k + 1]!) - Math.hypot(bare.points[k]!, bare.points[k + 1]!)
            if (out > most) {
              most = out
              angle = Math.atan2(points[k]!, -points[k + 1]!) / TAU
            }
          }
        expect(most).toBeGreaterThan(2.5)
        expect(most).toBeLessThan(3.6)
        const off = angle - angleOf(u + 0.004, h, twist, 0)
        expect(Math.abs(off - Math.round(off))).toBeLessThan(0.01)
      }
    }
  })

  test('is coloured with its clays', () => {
    const v = plain({ body: 0 })
    for (let c = 0; c < COLS; c++) v.field[(5 * ROWS + 64) * COLS + c] = v.field[(5 * ROWS + 65) * COLS + c] = v.field[(5 * ROWS + 63) * COLS + c] = 1
    const { points, colors, around, outside } = formOf(v)
    const colorAt = (z: number): number[] => {
      for (let ring = 1; ring <= outside; ring++) {
        const k = (1 + (ring - 1) * around) * 3
        if (Math.hypot(points[k]!, points[k + 1]!) > 20 && points[k + 2]! >= z) return [colors[k]!, colors[k + 1]!, colors[k + 2]!]
      }
      return []
    }
    const [mark, wall] = [colorAt(60.5), colorAt(100)] as [number[], number[]]
    expect(mark[2]).toBeGreaterThan(mark[0]! * 2)
    expect(Math.min(...wall)).toBeGreaterThan(0.8)
  })
})

describe('the files', () => {
  const solid = formOf(plain({ height: 0.6 }))
  test('STL: as many facets as it says, normals pointing outwards', () => {
    const bytes = toStl(solid)
    const v = new DataView(bytes.buffer)
    const n = v.getUint32(80, true)
    expect(n).toBe(solid.faces.length / 3)
    expect(bytes.length).toBe(84 + 50 * n)
    expect(String.fromCharCode(...bytes.subarray(0, 5))).not.toBe('solid')
    let outwards = 0
    for (let f = 0; f < n; f += 97) {
      const at = 84 + 50 * f
      const read = (o: number): number[] => [0, 4, 8].map((k) => v.getFloat32(at + o + k, true))
      const [normal, a, b, c] = [read(0), read(12), read(24), read(36)] as [number[], number[], number[], number[]]
      const [u, w] = [b.map((x, i) => x - a[i]!), c.map((x, i) => x - a[i]!)] as [number[], number[]]
      const cross = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!]
      expect(Math.hypot(...normal)).toBeCloseTo(1, 3)
      outwards += cross[0]! * normal[0]! + cross[1]! * normal[1]! + cross[2]! * normal[2]! > 0 ? 1 : 0
    }
    expect(outwards).toBe(Math.ceil(n / 97))
  })
  test('OBJ: a colour on every point, faces counted from one', () => {
    const lines = toObj(solid, '壺').split('\n')
    const points = lines.filter((l) => l.startsWith('v '))
    const faces = lines.filter((l) => l.startsWith('f '))
    expect(points).toHaveLength(solid.points.length / 3)
    expect(points.every((l) => l.split(' ').length === 7)).toBe(true)
    expect(faces).toHaveLength(solid.faces.length / 3)
    const used = faces.flatMap((l) => l.split(' ').slice(1).map(Number))
    expect(used.reduce((a, b) => Math.min(a, b), Infinity)).toBe(1)
    expect(used.reduce((a, b) => Math.max(a, b), 0)).toBe(points.length)
  })
})
