import { expect, test } from 'vitest'
import { type GL, post } from '../../src/view/gl.ts'

test('pixels are handed over in a buffer of the context that is there, not of one that was lost', () => {
  const canvas = new EventTarget()
  let made = 0
  let bound: unknown = null
  const filled: unknown[] = []
  const gl = {
    canvas,
    createBuffer: () => ({ number: ++made }),
    bindBuffer: (_target: number, buffer: unknown) => void (bound = buffer),
    bufferData: () => void filled.push(bound),
  } as unknown as GL
  const pixels = new Uint8Array(4)
  post(gl, pixels, () => {})
  post(gl, pixels, () => {})
  canvas.dispatchEvent(new Event('webglcontextlost'))
  post(gl, pixels, () => {})
  post(gl, pixels, () => {})
  expect(filled).toEqual([{ number: 1 }, { number: 1 }, { number: 2 }, { number: 2 }])
})
