import { saveFile } from '../app/files.ts'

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

/** Straight into a file. */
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

export interface Place {
  sink: Sink
  /** The file is whole: hand it over. */
  keep(): Promise<void>
  /** It will never be. Leaves nothing behind. */
  drop(): Promise<void>
}

interface FileHandle extends FileSystemFileHandle {
  remove?(): Promise<void>
}
type Picker = (wish: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle>

/**
 * Asks where a long file shall go, so that it can be written while it is being made. Has to be called first thing in a
 * click. Browsers that cannot do this get it all at once at the end. An AbortError means the player thought better of it.
 */
export async function choosePlace(name: string, type: string): Promise<Place> {
  const pick = (globalThis as { showSaveFilePicker?: Picker }).showSaveFilePicker
  const ending = name.slice(name.lastIndexOf('.'))
  let handle: FileHandle | null = null
  try {
    handle = (await pick?.({ suggestedName: name.replace(/[\\/:*?"<>|]/g, '_'), types: [{ description: ending.slice(1).toUpperCase(), accept: { [type]: [ending] } }] })) ?? null
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    // Not allowed here, inside a frame for example. There is still the other way.
  }
  if (!handle) {
    const sink = new BlobSink()
    return { sink, keep: async () => saveFile(name, sink.blob(type)), drop: async () => {} }
  }
  // Asked before anything is written: a film from yesterday under the same name must outlive a change of mind.
  const isNew = (await handle.getFile()).size === 0
  const stream = await handle.createWritable()
  return {
    sink: fileSink(stream),
    keep: () => stream.close(),
    async drop() {
      await stream.abort().catch(() => {})
      if (isNew) await handle.remove?.().catch(() => {})
    },
  }
}
