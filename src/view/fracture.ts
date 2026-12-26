import type { ShatterInfo, Vessel } from '../core/contract.ts'
import { angleOf, wallPoint } from '../core/geometry.ts'
import { TAU } from '../core/math.ts'
import type { GL } from './gl.ts'
import { PIECE, type Pieces, piecesOf, splinters } from './shards.ts'
import { hash } from './trails.ts'

const SPARKS = 72

/** A vessel in pieces, from the blow until its gold has cooled. */
export interface Fracture {
  u: number
  v: number
  force: number
  /** Seconds since the blow. */
  since: number
  readonly vao: WebGLVertexArrayObject
  readonly buffer: WebGLBuffer
  readonly count: number
  /** The first so many of them have a cut running through. */
  readonly seams: number
  /** Gold that is thrown off along the seams: start, speed and how long it lasts. */
  readonly sparks: Float32Array
}

export interface Fractures {
  /** One piece that is never seen, for getting the program ready. */
  readonly sample: Fracture
  begin(info: ShatterInfo, vessel: Vessel, phase: number): Fracture
  end(f: Fracture): void
}

export function createFractures(gl: GL): Fractures {
  function store({ data, seams }: Pieces): Pick<Fracture, 'vao' | 'buffer' | 'count' | 'seams'> {
    const vao = gl.createVertexArray()
    const buffer = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    for (const k of [0, 1, 2]) {
      gl.enableVertexAttribArray(k)
      gl.vertexAttribPointer(k, 4, gl.FLOAT, false, PIECE * 4, k * 16)
      gl.vertexAttribDivisor(k, 1)
    }
    gl.bindVertexArray(null)
    return { vao, buffer, count: data.length / PIECE, seams }
  }
  return {
    sample: { u: 0, v: 0, force: 1, since: 0, sparks: new Float32Array(), ...store({ data: new Float32Array(PIECE), seams: 1 }) },
    begin(info, vessel, phase) {
      const girth = vessel.profile.reduce((a, b) => a + b, 0) / vessel.profile.length
      const pieces = piecesOf(info, girth * TAU, vessel.height)
      const gold = splinters(pieces, Math.round(SPARKS * (0.5 + 0.5 * info.force)), (n) => hash(n + info.u * 91 + info.v * 57))
      const sparks = new Float32Array((gold.length / 6) * 7)
      for (let k = 0; k < gold.length / 6; k++) {
        const [u, v, a, b, c, d] = gold.subarray(k * 6, k * 6 + 6) as unknown as [number, number, number, number, number, number]
        const angle = angleOf(u, v, vessel.twist, phase)
        const p = wallPoint(vessel, angle, v, phase)
        const out = (0.5 + 2.6 * a * a) * (0.6 + 0.6 * info.force)
        sparks.set([
          ...p, Math.sin(angle * TAU) * out + (b - 0.5) * 1.1, (c - 0.35) * 1.5, Math.cos(angle * TAU) * out + (d - 0.5) * 1.1, 0.35 + 1.1 * b * c + 0.3 * d,
        ], k * 7)
      }
      return { u: info.u, v: info.v, force: Math.max(info.force, 0.01), since: 0, sparks, ...store(pieces) }
    },
    end(f) {
      gl.deleteVertexArray(f.vao)
      gl.deleteBuffer(f.buffer)
    },
  }
}
