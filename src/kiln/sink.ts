/** Where a long file goes while it is being made. */
export interface Sink {
  /** Behind everything written so far. */
  append(bytes: Uint8Array): Promise<void>
  /** Over something that has been written already, near the beginning. */
  patch(at: number, bytes: Uint8Array): Promise<void>
}

/** Bytes gathered before they are handed to the browser, which may put them on the disk. */
const PIECE = 4 * 2 ** 20

/** For browsers that cannot write to a file: the pieces are kept as blobs, outside of the script's own memory. */
export class BlobSink implements Sink {
  private readonly parts: Blob[] = []
  private readonly patches: { at: number; bytes: Uint8Array<ArrayBuffer> }[] = []
  private piece = new Uint8Array(PIECE)
  private fill = 0
  length = 0

  async append(bytes: Uint8Array): Promise<void> {
    for (let at = 0; at < bytes.length;) {
      const n = Math.min(PIECE - this.fill, bytes.length - at)
      this.piece.set(bytes.subarray(at, at + n), this.fill)
      this.fill += n
      at += n
      if (this.fill === PIECE) this.set()
    }
    this.length += bytes.length
  }

  async patch(at: number, bytes: Uint8Array): Promise<void> {
    this.patches.push({ at, bytes: new Uint8Array(bytes) })
  }

  /** The whole file. */
  blob(type: string): Blob {
    this.set()
    let whole = new Blob(this.parts)
    for (const { at, bytes } of this.patches) whole = new Blob([whole.slice(0, at), bytes, whole.slice(at + bytes.length)])
    return new Blob([whole], { type })
  }

  private set(): void {
    if (this.fill > 0) this.parts.push(new Blob([this.piece.subarray(0, this.fill)]))
    this.fill = 0
  }
}

/** Straight into the file the player has chosen. */
export function fileSink(stream: FileSystemWritableFileStream): Sink {
  let end = 0
  return {
    async append(bytes) {
      await stream.write({ type: 'write', position: end, data: bytes as Uint8Array<ArrayBuffer> })
      end += bytes.length
    },
    async patch(at, bytes) {
      await stream.write({ type: 'write', position: at, data: bytes as Uint8Array<ArrayBuffer> })
    },
  }
}
