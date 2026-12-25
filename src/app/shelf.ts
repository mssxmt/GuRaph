import type { Workshop } from '../core/contract.ts'

/** A place in the browser where one text per name survives until the next visit. */
export interface Shelf {
  read(name: string): Promise<string | null>
  write(name: string, text: string): Promise<void>
}

/** localStorage was rejected: it holds five megabytes at most and blocks the frame while writing. */
export function openShelf(database = 'guraph'): Shelf {
  let opened: Promise<IDBDatabase> | null = null
  const open = (): Promise<IDBDatabase> =>
    (opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(database, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('texts')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }))
  const ask = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open()
    return new Promise((resolve, reject) => {
      const request = work(db.transaction('texts', mode).objectStore('texts'))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  return {
    read: async (name) => ((await ask('readonly', (s) => s.get(name) as IDBRequest<string | undefined>)) ?? null),
    write: async (name, text) => void (await ask('readwrite', (s) => s.put(text, name))),
  }
}

export interface Keeper {
  /** Save now if anything is unsaved. */
  flush(): Promise<void>
  /** Call from time to time; saves once nothing has changed for a while. */
  step(dt: number, busy: boolean): void
}

const QUIET_SECONDS = 1.4

/** Puts the world on the shelf whenever the hands rest. Packing takes longer than a frame, so never under a finger. */
export function createKeeper(workshop: Workshop, save: () => Promise<void>): Keeper {
  let dirty = false
  let quiet = 0
  let saving: Promise<void> | null = null
  workshop.subscribe(() => {
    dirty = true
    quiet = 0
  })
  const keeper: Keeper = {
    async flush() {
      if (saving) await saving
      if (!dirty) return
      dirty = false
      saving = save()
        // Private windows and full disks refuse; the piece can still be written to a file.
        .catch((error: unknown) => console.warn('自動保存できませんでした', error))
        .finally(() => (saving = null))
      await saving
    },
    step(dt, busy) {
      quiet = busy ? 0 : quiet + dt
      if (dirty && !saving && quiet > QUIET_SECONDS) void keeper.flush()
    },
  }
  return keeper
}
