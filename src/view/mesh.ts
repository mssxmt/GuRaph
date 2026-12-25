/**
 * Cross-section of a vessel from the middle of its underside, up the outside, over the lip, down the inside and
 * across the inner floor. Swept around the axis in the vertex shader, which adds profile and relief and deals the
 * columns and rows out anew for every eye: a triangle that covers less than a pixel is shaded as if it covered four.
 *
 * Vertex = (share of the round, v, k, part). k is the section's own parameter where v alone does not say enough.
 */
export const PART = { base: 0, outside: 1, lip: 2, inside: 3, bottom: 4 } as const

export interface Grid {
  vertices: Float32Array
  indices: Uint32Array
  /** From this index on it is the side one sees from inside: the lip, the inner wall, the floor. */
  inner: number
}

/** Rows of the outside come in blocks of this many, which the vertex shader can fold into fewer. */
export const BLOCK = 8

function section(rows: number): [number, number, number][] {
  const s: [number, number, number][] = []
  for (const k of [0, 0.5, 0.85, 0.95, 1]) s.push([0, k, PART.base])
  for (let j = 0; j <= rows; j++) s.push([j / rows, 0, PART.outside])
  const lip = Math.max(3, Math.min(8, rows >> 5))
  for (let j = 0; j <= lip; j++) s.push([1, j / lip, PART.lip])
  const inner = Math.max(6, rows >> 3)
  for (let j = 0; j <= inner; j++) s.push([1 - j / inner, 0, PART.inside])
  for (const k of [1, 0.9, 0.5, 0]) s.push([0, k, PART.bottom])
  return s
}

export function sweepGrid(around: number, rows: number): Grid {
  const s = section(rows)
  const vertices = new Float32Array((around + 1) * s.length * 4)
  let o = 0
  for (const [v, k, part] of s)
    for (let i = 0; i <= around; i++) {
      vertices[o++] = i / around
      vertices[o++] = v
      vertices[o++] = k
      vertices[o++] = part
    }
  const indices = new Uint32Array(around * (s.length - 1) * 6)
  o = 0
  for (let j = 0; j < s.length - 1; j++)
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i
      const b = a + around + 1
      indices[o++] = a
      indices[o++] = a + 1
      indices[o++] = b
      indices[o++] = b
      indices[o++] = a + 1
      indices[o++] = b + 1
    }
  return { vertices, indices, inner: s.findIndex(([, , part]) => part === PART.lip) * around * 6 }
}
