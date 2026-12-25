import type { Workshop } from '../core/contract.ts'

/** A place in the browser where one text per name survives until the next visit. */
export interface Shelf {
  read(name: string): Promise<string | null>
  write(name: string, text: string): Promise<void>
  remove(name: string): Promise<void>
  /** Every name that begins like this. */
  names(beginning: string): Promise<string[]>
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
      const transaction = db.transaction('texts', mode)
      const request = work(transaction.objectStore('texts'))
      // A full disk takes the text and refuses the whole of it afterwards.
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = transaction.onerror = () => reject(transaction.error ?? request.error)
    })
  }
  return {
    read: async (name) => ((await ask('readonly', (s) => s.get(name) as IDBRequest<string | undefined>)) ?? null),
    write: async (name, text) => void (await ask('readwrite', (s) => s.put(text, name))),
    remove: async (name) => void (await ask('readwrite', (s) => s.delete(name))),
    names: async (beginning) => (await ask('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(beginning, `${beginning}\uffff`)))) as string[],
  }
}

/** A piece that stood on the floor before another one was opened. */
export interface Kept {
  readonly name: string
  readonly title: string
  readonly vessels: number
  /** Milliseconds since 1970 when it was put there. */
  readonly at: number
}

export interface Attic {
  /** The newest first. */
  list(): Promise<Kept[]>
  put(piece: string): Promise<void>
  get(kept: Kept): Promise<string | null>
}

const ASIDE = 'aside'
const MOST = 8

export const aboutPiece = (piece: string): { title: string; vessels: number } => {
  const { world } = JSON.parse(piece) as { world: { title: string; vessels: unknown[] } }
  return { title: world.title, vessels: world.vessels.length }
}

/**
 * The pieces that were on the floor last. A single one was rejected: whatever leafs through examples or lets an AI try
 * something twice would push the player's own out. What there is to say about each is in its name, so that no list of
 * them has to be kept in step by several windows.
 */
export function openAttic(shelf: Shelf, now: () => number = Date.now): Attic {
  const attic: Attic = {
    async list() {
      const names = await shelf.names(`${ASIDE}.`)
      return names.map((name): Kept => {
        const [, at, vessels, ...title] = name.split('.')
        return { name, at: Number(at), vessels: Number(vessels), title: title.join('.') }
      }).toSorted((a, b) => b.at - a.at)
    },
    async put(piece) {
      const { title, vessels } = aboutPiece(piece)
      if (vessels === 0) return
      const before = await attic.list()
      // Never two at the same moment: the second would take the place of the first.
      const at = Math.max(now(), (before[0]?.at ?? 0) + 1)
      await shelf.write([ASIDE, at, vessels, title].join('.'), piece)
      for (const [i, old] of before.entries())
        if (i >= MOST - 1 || (old.vessels === vessels && old.title === title && (await shelf.read(old.name)) === piece)) await shelf.remove(old.name)
    },
    get: (kept) => shelf.read(kept.name),
  }
  return attic
}

/**
 * Of several windows only one saves by itself. The others would put back what they have been showing since yesterday.
 * `waits` is called when another one is open, `granted` when this one may: at once, or when the other has been closed.
 */
export function claimShelf(granted: (late: boolean) => void, waits: () => void): void {
  if (!navigator.locks) return granted(false)
  let late = false
  // After a reload the page that was here before may take a moment to let go.
  const patience = setTimeout(() => {
    late = true
    waits()
  }, 1500)
  void navigator.locks.request('guraph', () => {
    clearTimeout(patience)
    granted(late)
    return new Promise<never>(() => {})
  })
}

export interface Keeper {
  /** Save now if anything is unsaved. */
  flush(): Promise<void>
  /** Call from time to time; saves as soon as nothing has changed for a moment, and now and then in any case. */
  step(dt: number, busy: boolean): void
  /** What is on the shelf is not what is on the floor, although nothing has changed. */
  distrust(): void
}

const QUIET_SECONDS = 0.35
/** Whoever never rests is interrupted between two touches, and in the end even during one. */
const [LONG, TOO_LONG] = [10, 30]

export function createKeeper(workshop: Pick<Workshop, 'subscribe'>, save: () => Promise<void>, refused: (error: unknown) => void = () => {}): Keeper {
  let dirty = false
  let quiet = 0
  let waiting = 0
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
      waiting = 0
      saving = save()
        .catch((error: unknown) => {
          // Tried again later: somebody may have made room. As long as nothing works, it is said once.
          dirty = true
          quiet = -LONG
          refused(error)
        })
        .finally(() => (saving = null))
      await saving
    },
    step(dt, busy) {
      quiet = busy ? Math.min(quiet, 0) : quiet + dt
      if (!dirty || saving) return
      waiting += dt
      if (waiting > TOO_LONG || (!busy && (quiet > QUIET_SECONDS || (quiet >= 0 && waiting > LONG)))) void keeper.flush()
    },
    distrust() {
      dirty = true
    },
  }
  return keeper
}
