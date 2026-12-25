/** One file of an archive. The checksum is made while its bytes pass by, not by reading them again. */
export interface Entry {
  name: string
  content: Blob
  crc: number
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  return c
})

/** Feed it the previous result to go on. */
export function crc32(bytes: Uint8Array, before = 0): number {
  let c = ~before
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8)
  return ~c >>> 0
}

/** An archive without compression: sound does not get smaller, and everything can open it. */
export function zip(entries: readonly Entry[], when = new Date()): Blob {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  const parts: BlobPart[] = []
  const directory: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const { name, content, crc } of entries) {
    const title = new TextEncoder().encode(name)
    // Bit 11: the name is UTF-8.
    const common = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, crc], [4, content.size], [4, content.size], [2, title.length], [2, 0]] as const
    const head = pack([[4, 0x04034b50], ...common], title)
    directory.push(pack([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]], title))
    parts.push(head, content)
    at += head.length + content.size
  }
  const size = directory.reduce((sum, d) => sum + d.length, 0)
  const end = pack([[4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size], [4, at], [2, 0]])
  return new Blob([...parts, ...directory, end], { type: 'application/zip' })
}

function pack(fields: readonly (readonly [size: 2 | 4, value: number])[], tail = new Uint8Array(0)): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0) + tail.length)
  const v = new DataView(out.buffer)
  let at = 0
  for (const [size, value] of fields) {
    if (size === 2) v.setUint16(at, value, true)
    else v.setUint32(at, value, true)
    at += size
  }
  out.set(tail, at)
  return out
}
