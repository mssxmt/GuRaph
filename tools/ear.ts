import { deflateSync } from 'node:zlib'

/** Ways of examining a recording without listening to it. */

export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const a = re[i]!
      re[i] = re[j]!
      re[j] = a
      const b = im[i]!
      im[i] = im[j]!
      im[j] = b
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const w = (-2 * Math.PI) / len
    const wr = Math.cos(w)
    const wi = Math.sin(w)
    for (let i = 0; i < n; i += len) {
      let c = 1
      let s = 0
      for (let k = i; k < i + len / 2; k++) {
        const q = k + len / 2
        const xr = re[q]! * c - im[q]! * s
        const xi = re[q]! * s + im[q]! * c
        re[q] = re[k]! - xr
        im[q] = im[k]! - xi
        re[k]! += xr
        im[k]! += xi
        const t = c * wr - s * wi
        s = c * wi + s * wr
        c = t
      }
    }
  }
}

/** Amplitude spectrum around a moment: a sine of amplitude 1 reads as 1 at its bin. */
export function spectrumAt(x: Float32Array, centre: number, n: number): Float64Array {
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const from = Math.round(centre - n / 2)
  for (let i = 0; i < n; i++) re[i] = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
  fft(re, im)
  const out = new Float64Array(n / 2)
  for (let k = 0; k < n / 2; k++) out[k] = (Math.hypot(re[k]!, im[k]!) * 4) / n
  return out
}

/** Mean power between two frequencies, in the units of a full-scale square wave. */
export function bandPower(x: Float32Array, rate: number, lo: number, hi: number): number {
  const n = 8192
  let sum = 0
  let count = 0
  for (let at = n / 2; at < x.length - n / 2; at += Math.max(n / 2, Math.floor(x.length / 200))) {
    const s = spectrumAt(x, at, n)
    for (let k = Math.ceil((lo * n) / rate); k < Math.min(n / 2, (hi * n) / rate); k++) sum += (s[k]! * s[k]!) / 3
    count++
  }
  return count ? sum / count : 0
}

/** The strongest partials at one moment. */
export function partials(x: Float32Array, rate: number, at: number, count = 8, n = 16384): { hz: number; db: number }[] {
  const s = spectrumAt(x, at * rate, n)
  const found: { hz: number; db: number }[] = []
  for (let k = 3; k < s.length - 2; k++) {
    if (s[k]! < s[k - 1]! || s[k]! < s[k + 1]! || s[k]! < s[k - 2]! || s[k]! < s[k + 2]!) continue
    const [a, b, c] = [s[k - 1]!, s[k]!, s[k + 1]!].map((v) => Math.log(v + 1e-12)) as [number, number, number]
    const shift = (0.5 * (a - c)) / (a - 2 * b + c || 1)
    found.push({ hz: ((k + shift) * rate) / n, db: 20 * Math.log10(s[k]! + 1e-12) })
  }
  return found.sort((a, b) => b.db - a.db).slice(0, count).map((p) => ({ hz: Math.round(p.hz * 10) / 10, db: Math.round(p.db * 10) / 10 }))
}

/** Peak level over time, one value per step. */
export function envelope(l: Float32Array, r: Float32Array, rate: number, step: number): Float32Array {
  const n = Math.max(1, Math.round(step * rate))
  const out = new Float32Array(Math.floor(l.length / n))
  for (let i = 0; i < out.length; i++) for (let j = i * n; j < (i + 1) * n; j++) out[i] = Math.max(out[i]!, Math.abs(l[j]!), Math.abs(r[j]!))
  return out
}

const LOW = 25
const HIGH = 20000

/** Log-frequency picture, 25 Hz at the bottom to 20 kHz at the top. Long windows below, short ones above. */
export function spectrogram(x: Float32Array, rate: number, width = 1400, height = 560, range = 84): Uint8Array {
  const rgb = new Uint8Array(width * height * 3)
  const zones = [
    { n: 16384, to: 160 },
    { n: 8192, to: 600 },
    { n: 4096, to: 2400 },
    { n: 1024, to: HIGH },
  ]
  for (let i = 0; i < width; i++) {
    const at = ((i + 0.5) / width) * x.length
    let from = LOW
    for (const { n, to } of zones) {
      const s = spectrumAt(x, at, n)
      for (let j = 0; j < height; j++) {
        const f0 = LOW * (HIGH / LOW) ** (j / height)
        if (f0 < from || f0 >= to) continue
        const f1 = LOW * (HIGH / LOW) ** ((j + 1) / height)
        const k0 = (f0 * n) / rate
        const k1 = (f1 * n) / rate
        let peak = 0
        if (k1 - k0 < 1) {
          const k = Math.floor(k0)
          peak = s[k]! + (s[Math.min(s.length - 1, k + 1)]! - s[k]!) * (k0 - k)
        } else for (let k = Math.floor(k0); k <= k1 && k < s.length; k++) peak = Math.max(peak, s[k]!)
        const v = Math.max(0, Math.min(1, 1 + (20 * Math.log10(peak + 1e-9) + 6) / range))
        const o = ((height - 1 - j) * width + i) * 3
        rgb[o] = 255 * Math.min(1, Math.max(0, 2.2 * v - 0.75))
        rgb[o + 1] = 255 * Math.min(1, Math.max(0, 1.7 * v * v - 0.1))
        rgb[o + 2] = 255 * Math.min(1, Math.max(0, v < 0.5 ? 1.5 * v : 1.05 - 0.9 * (v - 0.5) + Math.max(0, v - 0.8) * 2.5))
      }
      from = to
    }
  }
  const line = (y: number): void => {
    for (let i = 0; i < width; i += 3) rgb[(y * width + i) * 3 + 1] = Math.min(255, rgb[(y * width + i) * 3 + 1]! + 70)
  }
  for (const f of [100, 1000, 10000]) line(Math.round((height - 1) * (1 - Math.log(f / LOW) / Math.log(HIGH / LOW))))
  return rgb
}

export function toPng(rgb: Uint8Array, width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1)
  const chunk = (type: string, data: Buffer): Buffer => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 'latin1')
    data.copy(out, 8)
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc(data: Uint8Array): number {
  let c = 0xffffffff
  for (const b of data) c = CRC[(c ^ b) & 255]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
