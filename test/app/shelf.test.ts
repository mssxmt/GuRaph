import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type Home, type Keeper, PIECE, type Shelf, claimShelf, createKeeper, openAttic, openHome } from '../../src/app/shelf.ts'
import { fixtureWorld } from '../../src/core/fixture.ts'
import { Packed, packWorld, unpackWorld } from '../../src/core/pack.ts'
import { createWorkshop } from '../../src/core/workshop.ts'

function memory(): Shelf {
  const texts = new Map<string, string>()
  return {
    read: async (name) => texts.get(name) ?? null,
    write: async (name, text) => void texts.set(name, text),
    remove: async (name) => void texts.delete(name),
    names: async (beginning) => [...texts.keys()].filter((name) => name.startsWith(beginning)),
  }
}
const piece = (title: string, vessels: unknown[] = [{}], mark = 0): string => JSON.stringify({ format: 'guraph', world: { title, vessels, mark } })

describe('pieces that make room for others', () => {
  test('lie there with the newest on top, and can be had back', async () => {
    let clock = 1000
    const attic = openAttic(memory(), () => clock)
    await attic.put(piece('潮汐', [{}, {}]))
    clock = 2000
    await attic.put(piece('一.五'))
    const list = await attic.list()
    expect(list).toMatchObject([{ title: '一.五', vessels: 1, at: 2000 }, { title: '潮汐', vessels: 2, at: 1000 }])
    expect(await attic.get(list[1]!)).toBe(piece('潮汐', [{}, {}]))
  })

  test('are not lost to a dozen others that were only tried out', async () => {
    const attic = openAttic(memory(), () => 1)
    await attic.put(piece('自分の'))
    for (let i = 0; i < 6; i++) await attic.put(piece(`試し ${i}`))
    expect((await attic.list()).map((k) => k.title)).toContain('自分の')
    for (let i = 6; i < 20; i++) await attic.put(piece(`試し ${i}`))
    expect((await attic.list()).map((k) => k.title)).toEqual([19, 18, 17, 16, 15, 14, 13, 12].map((i) => `試し ${i}`))
  })

  test('lie there once, however often they are put back unchanged', async () => {
    const attic = openAttic(memory())
    for (const one of [piece('同じ', [{}], 1), piece('別の'), piece('同じ', [{}], 1), piece('同じ', [{}], 2)]) await attic.put(one)
    expect((await attic.list()).map((k) => k.title)).toEqual(['同じ', '同じ', '別の'])
  })

  test('that are still being worked on take one place, not one for every save', async () => {
    const attic = openAttic(memory())
    await attic.put(piece('前の'))
    let mine: string | null = null
    for (let i = 0; i < 20; i++) mine = await attic.put(piece('途中', [{}, {}], i), mine)
    const list = await attic.list()
    expect(list.map((k) => k.title)).toEqual(['途中', '前の'])
    expect(await attic.get(list[0]!)).toBe(piece('途中', [{}, {}], 19))
    // Nothing in it any more: what was there last stays.
    expect(await attic.put(piece('途中', []), mine)).toBe(mine)
    expect(await attic.list()).toHaveLength(2)
  })

  test('saved again within the same moment are not lost', async () => {
    const attic = openAttic(memory(), () => 7)
    const first = await attic.put(piece('途中', [{}], 1))
    await attic.put(piece('途中', [{}], 2), first)
    const list = await attic.list()
    expect(list).toHaveLength(1)
    expect(await attic.get(list[0]!)).toBe(piece('途中', [{}], 2))
  })

  test('with nothing in them are not kept', async () => {
    const attic = openAttic(memory())
    await attic.put(piece('', []))
    expect(await attic.list()).toEqual([])
  })
})

describe('saving by itself', () => {
  let change: () => void
  let save = vi.fn<() => Promise<void>>()
  let refused = vi.fn<(error: unknown) => void>()
  let keeper: Keeper
  beforeEach(() => {
    save = vi.fn(async () => {})
    refused = vi.fn()
    keeper = createKeeper({ subscribe: (listener) => ((change = () => listener({ kind: 'world' })), () => {}) }, () => save(), (e) => refused(e))
  })
  /** Lets time pass at sixty frames a second, with something happening every so often. */
  const live = async (seconds: number, { every = Infinity, busy = false } = {}): Promise<void> => {
    let since = 0
    for (let t = 0; t < seconds; t += 1 / 60) {
      if ((since += 1 / 60) >= every) {
        change()
        since = 0
      }
      keeper.step(1 / 60, busy)
      await Promise.resolve()
    }
    await new Promise((done) => setTimeout(done))
  }

  test('happens within half a second, once', async () => {
    await live(2)
    expect(save).not.toHaveBeenCalled()
    change()
    await live(0.5)
    expect(save).toHaveBeenCalledTimes(1)
    await live(5)
    expect(save).toHaveBeenCalledTimes(1)
  })

  test('does not wait for ever for somebody who never rests', async () => {
    await live(40, { every: 0.2 })
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(save.mock.calls.length).toBeLessThanOrEqual(5)
  })

  test('keeps out of the way of a finger, unless that never leaves', async () => {
    change()
    await live(20, { every: 0.2, busy: true })
    expect(save).not.toHaveBeenCalled()
    await live(15, { every: 0.2, busy: true })
    expect(save).toHaveBeenCalledTimes(1)
  })

  test('is tried again when it was refused, without anybody changing anything', async () => {
    save = vi.fn(async () => { throw new Error('full') })
    change()
    await live(1)
    expect(refused).toHaveBeenCalledTimes(1)
    save = vi.fn(async () => {})
    await live(5)
    expect(save).not.toHaveBeenCalled()
    await live(8)
    expect(save).toHaveBeenCalledTimes(1)
  })
})

describe('of several windows', () => {
  type Ask = (lock: object | null) => unknown
  /** The locks of a browser in which somebody else may hold the one there is. Every answer takes a while, as on a busy machine. */
  function locks(slow: number): { request(name: string, options: LockOptions, ask: Ask): Promise<void>; free(): void; held: boolean } {
    const queue: Ask[] = []
    const locks = {
      held: false,
      async request(_name: string, { ifAvailable = false }: LockOptions, ask: Ask) {
        await new Promise((resolve) => setTimeout(resolve, slow))
        if (locks.held) return void (ifAvailable ? ask(null) : queue.push(ask))
        locks.held = true
        ask({})
      },
      free() {
        locks.held = false
        const next = queue.shift()
        if (next) locks.held = true
        next?.({})
      },
    }
    return locks
  }
  const claim = (slow: number, held = false): { said: string[]; free(): void } => {
    const lock = locks(slow)
    lock.held = held
    vi.stubGlobal('navigator', { locks: lock })
    const said: string[] = []
    void claimShelf((late) => said.push(late ? 'granted late' : 'granted'), () => said.push('waits'))
    return { said, free: lock.free }
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  test('the only one may save, and does not take itself for a second one however long the answer takes', async () => {
    for (const slow of [0, 2000, 9000]) {
      const { said } = claim(slow)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(said, `${slow} ms`).toEqual(['granted'])
    }
  })

  test('one that has just been loaded again waits for the page it was before without a word', async () => {
    const { said, free } = claim(1, true)
    await vi.advanceTimersByTimeAsync(700)
    free()
    await vi.advanceTimersByTimeAsync(5000)
    expect(said).toEqual(['granted'])
  })

  test('the second one says so, and takes over when the first is closed', async () => {
    const { said, free } = claim(1, true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(said).toEqual(['waits'])
    free()
    await vi.advanceTimersByTimeAsync(100)
    expect(said).toEqual(['waits', 'granted late'])
  })
})

describe('what is made in several windows', () => {
  /** One browser: the shelf, the notes and the locks are shared, and a window that is closed lets go of what it held. */
  function browser() {
    const [shelf, notes] = [memory(), new Map<string, unknown>()]
    let clock = 0
    const held = new Map<string, object>()
    let queue: { name: string; owner: object; grant: () => void }[] = []
    const free = (name: string): void => {
      held.delete(name)
      const next = queue.find((q) => q.name === name)
      queue = queue.filter((q) => q !== next)
      next?.grant()
    }
    const locksOf = (owner: object) => ({
      async request(name: string, { ifAvailable = false }: LockOptions, ask: (lock: object | null) => unknown) {
        await Promise.resolve()
        if (held.has(name)) {
          if (ifAvailable) return ask(null)
          await new Promise<void>((grant) => queue.push({ name, owner, grant }))
        }
        held.set(name, owner)
        await ask({ name })
        free(name)
      },
      query: async () => ({ held: [...held.keys()].map((name) => ({ name })), pending: [] }),
    }) as unknown as LockManager
    return {
      shelf,
      titles: async () => (await openAttic(shelf, () => 0, locksOf({})).list()).map((k) => k.title),
      start: async () => (JSON.parse((await shelf.read(PIECE))!) as { world: { title: string } }).world.title,
      async open(): Promise<{ home: Home; said: string[]; close(): void }> {
        const owner = {}
        const locks = locksOf(owner)
        const said: string[] = []
        const home = openHome({
          shelf, attic: openAttic(shelf, () => ++clock, locks), seen: await shelf.read(PIECE), occupied: false, locks,
          notes: { read: (name, otherwise) => (notes.has(name) ? (notes.get(name) as typeof otherwise) : otherwise), write: (name, value) => void notes.set(name, value) },
          tell: (what) => said.push(what), wake: () => said.push('wake'),
        })
        return {
          home, said,
          close() {
            queue = queue.filter((q) => q.owner !== owner)
            for (const [name, who] of [...held]) if (who === owner) free(name)
          },
        }
      },
    }
  }
  const soon = async <T>(work: Promise<T>): Promise<T> => (await vi.advanceTimersByTimeAsync(3000), work)
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  test('is where the next visit begins, even if another window has shown an older state all the while', async () => {
    const { open, start, titles } = browser()
    const first = await open()
    await soon(first.home.save(async () => piece('朝'), true))
    const watching = await open()
    await soon(first.home.save(async () => piece('夜'), true))
    first.close()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await start()).toBe('夜')
    const again = await open()
    await soon(again.home.save(async () => piece('翌朝'), true))
    expect(await start()).toBe('翌朝')
    expect([again.said, watching.said, await titles()]).toEqual([[], [], []])
  })

  test('is set aside before somebody goes on in a window that showed an older state', async () => {
    const { open, start, titles } = browser()
    const first = await open()
    await soon(first.home.save(async () => piece('朝'), true))
    const old = await open()
    await soon(first.home.save(async () => piece('夜'), true))
    first.close()
    await soon(old.home.save(async () => piece('朝から分かれた'), true))
    await soon(old.home.save(async () => piece('朝から分かれた続き'), true))
    expect(await start()).toBe('朝から分かれた続き')
    expect(await titles()).toEqual(['夜'])
    expect(old.said).toEqual(['moved'])
  })

  test('has a place of its own in the second one, and becomes the start when the first is closed', async () => {
    const { open, start, titles } = browser()
    const [first, second] = [await open(), await open()]
    await soon(first.home.save(async () => piece('一枚目'), true))
    await soon(second.home.save(async () => piece('二枚目'), true))
    expect([await start(), await titles(), second.said]).toEqual(['一枚目', ['二枚目'], ['second']])
    first.close()
    await vi.advanceTimersByTimeAsync(100)
    expect(second.said).toEqual(['second', 'heir', 'wake'])
    await soon(second.home.save(async () => piece('二枚目'), true))
    expect([await start(), await titles()]).toEqual(['二枚目', ['一枚目']])
  })

  test('is not cleared away while its window is open, however many pieces the other one sets aside', async () => {
    const { open, titles } = browser()
    const [first, second] = [await open(), await open()]
    await soon(first.home.save(async () => piece('始め'), true))
    await soon(second.home.save(async () => piece('二枚目'), true))
    for (let i = 1; i <= 12; i++) await soon(first.home.leave(piece(`一枚目 ${i}`)))
    expect(await titles()).toEqual([12, 11, 10, 9, 8, 7, 6, 5].map((i) => `一枚目 ${i}`).concat('二枚目'))
    second.close()
    await soon(first.home.leave(piece('一枚目 13')))
    expect(await titles()).toEqual([13, 12, 11, 10, 9, 8, 7, 6].map((i) => `一枚目 ${i}`))
  })

  test('stays among the pieces set aside when another one is opened before its window has learnt where it may save', async () => {
    const { open, titles } = browser()
    const [first, second] = [await open(), await open()]
    await soon(first.home.save(async () => piece('一枚目'), true))
    const waiting = second.home.save(async () => piece('二枚目'), true)
    await vi.advanceTimersByTimeAsync(500)
    await second.home.leave(piece('二枚目'))
    await soon(waiting)
    await soon(second.home.save(async () => piece('手を入れたお手本'), true))
    expect(await titles()).toEqual(['手を入れたお手本', '二枚目'])
  })

  test('is not joined by an earlier state of itself that was still being packed when it was set aside', async () => {
    const { open, titles } = browser()
    const [first, second] = [await open(), await open()]
    await soon(first.home.save(async () => piece('一枚目'), true))
    await soon(second.home.save(async () => piece('二枚目'), true))
    let packed = (_text: string): void => {}
    const late = second.home.save(() => new Promise<string>((done) => (packed = done)), true)
    await second.home.leave(piece('二枚目、仕上げ'))
    packed(piece('二枚目、途中'))
    await soon(late)
    expect(await titles()).toEqual(['二枚目、仕上げ'])
  })

  test('is saved again when there was no room to set it aside', async () => {
    const { shelf, open } = browser()
    const only = await open()
    await soon(only.home.save(async () => piece('一枚目'), true))
    vi.spyOn(shelf, 'write').mockRejectedValueOnce(new Error('full'))
    await expect(only.home.leave(piece('一枚目'))).rejects.toThrow('full')
    expect(only.said).toEqual(['wake'])
  })
})

test('a piece packed with what was known of it before is the same as one packed from scratch', async () => {
  const shop = createWorkshop(fixtureWorld())
  const known = new Packed()
  shop.subscribe((c) => c.kind === 'field' && known.forget(shop.vessel(c.id)!.field, c.dirty.layers))
  await packWorld(shop.world, known)
  shop.lay(1, 2, { u: 0.1, v: 0.5 }, { u: 0.4, v: 0.6 })
  shop.scrape(2, { u: 0.2, v: 0.5 }, 0.2, 1)
  void shop.shatter(3, 0.8)
  shop.rename(1, '改')
  const text = await packWorld(shop.world, known)
  expect(text).toBe(await packWorld(shop.world))
  expect((await unpackWorld(text)).vessels.map((v) => v.name)).toEqual(shop.world.vessels.map((v) => v.name))
})

test('what changes while a piece is being packed is not half in it', async () => {
  const shop = createWorkshop(fixtureWorld())
  const known = new Packed()
  shop.subscribe((c) => c.kind === 'field' && known.forget(shop.vessel(c.id)!.field, c.dirty.layers))
  const before = await packWorld(shop.world)
  const packing = packWorld(shop.world, known)
  shop.lay(1, 2, { u: 0.1, v: 0.5 }, { u: 0.4, v: 0.6 })
  shop.setTempo(61)
  expect(await packing).toBe(before)
  expect(await packWorld(shop.world, known)).toBe(await packWorld(shop.world))
})
