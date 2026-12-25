import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type Keeper, type Shelf, claimShelf, createKeeper, openAttic } from '../../src/app/shelf.ts'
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
