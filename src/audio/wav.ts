/** Interleaved 24-bit stereo WAV: more than any speaker resolves, and opened by everything. */
export function toWav(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const n = left.length
  const bytes = new Uint8Array(44 + n * 6)
  const view = new DataView(bytes.buffer)
  const text = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i)
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + n * 6, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 6, true)
  view.setUint16(32, 6, true)
  view.setUint16(34, 24, true)
  text(36, 'data')
  view.setUint32(40, n * 6, true)
  let o = 44
  for (let i = 0; i < n; i++)
    for (const x of [left[i]!, right[i]!]) {
      const s = Math.round(Math.max(-1, Math.min(1, x)) * 8388607)
      bytes[o++] = s & 255
      bytes[o++] = (s >> 8) & 255
      bytes[o++] = (s >> 16) & 255
    }
  return bytes
}
