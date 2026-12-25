import { describe, expect, test } from 'vitest'
import { COLS, type Dirty, GOLD, LAYERS, ROWS, type Vessel, type Workshop } from '../../src/core/contract.ts'
import { fixtureWorld } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { createRng } from '../../src/core/rng.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'

const cell = (l: number, r: number, c: number): number => (l * ROWS + r) * COLS + (((c % COLS) + COLS) % COLS)
const inside = (d: Dirty, l: number, r: number, c: number): boolean =>
  (d.layers & (1 << l)) !== 0 && r >= d.row0 && r < d.row0 + d.rows && (c - d.col0 + COLS) % COLS < d.cols

function bench(): { shop: Workshop; vessel: Vessel } {
  const shop = createWorkshop(emptyWorld(11))
  return { shop, vessel: shop.raise(0, 0, 0, 2)! }
}

/** Cells that changed although no Change said so. */
function strayCells(shop: Workshop, vessel: Vessel, act: () => void): number {
  const before = vessel.field.slice()
  const dirty: Dirty[] = []
  const stop = shop.subscribe((c) => void (c.kind === 'field' && c.id === vessel.id && dirty.push(c.dirty)))
  act()
  stop()
  let stray = 0
  for (let l = 0; l < LAYERS; l++)
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        if (vessel.field[cell(l, r, c)] !== before[cell(l, r, c)] && !dirty.some((d) => inside(d, l, r, c))) stray++
  return stray
}

const VERBS: Record<string, (s: Workshop, id: number, u: number, v: number) => void> = {
  'a drop': (s, id, u, v) => s.lay(id, 0, { u, v }, { u, v }),
  'a line': (s, id, u, v) => s.lay(id, 1, { u, v }, { u: (u + 0.13) % 1, v: v * 0.8 }),
  'a spiral': (s, id, u) => s.lay(id, 2, { u, v: 0.1 }, { u: u + 2.3, v: 0.9 }),
  'a chord': (s, id, u, v) => s.comb(id, 0, { u, v }, { u, v }, [0, 0.05, 0.11, 0.2]),
  'a rope': (s, id, _u, v) => s.rope(id, 3, v, { pulses: 5, steps: 16, rotate: 2 }),
  'a chatter': (s, id, u, v) => s.chatter(id, 5, { u, v }, { count: 17, length: 0.2, climb: 0.1 }),
  'an imprint': (s, id, u) =>
    s.imprint(id, 4, { data: new Float32Array(400).map((_, i) => (i % 7) / 7), cols: 40, rows: 10, area: { u0: u, u1: u + 0.3, v0: 0.3, v1: 0.5 } }),
  'an exposure': (s, id, u) => s.expose(id, Math.floor(u * COLS), 7, new Float32Array(6 * ROWS * 7).map((_, i) => (i % 5) / 4)),
  smoothing: (s, id, u, v) => s.smooth(id, { u, v }, 0.1, 0.8),
  scraping: (s, id, u, v) => s.scrape(id, { u, v }, 0.08, 1),
  pushing: (s, id, u, v) => s.push(id, { u, v }, 0.06, 0.09, 0.12),
  folding: (s, id) => s.fold(id, 5),
  shattering: (s, id, u, v) => void s.shatter(id, 0.9, { u, v }, 3),
  tearing: (s, id, u, v) => void s.tear(id, { u, v }, 0.1, 3, 0),
}

function populate(shop: Workshop, id: number): void {
  const rng = createRng(2)
  for (let i = 0; i < 40; i++) {
    const at = { u: rng(), v: rng() }
    shop.lay(id, Math.floor(rng() * 6) as 0, at, at, { width: 0.01 + rng() * 0.04 })
  }
  shop.lay(id, 1, { u: 0, v: 0.4 }, { u: 1, v: 0.4 })
}

describe('changes to relief', () => {
  for (const [name, act] of Object.entries(VERBS))
    test(`${name} reports every cell it changes and keeps relief between 0 and 1`, () => {
      const { shop, vessel } = bench()
      populate(shop, vessel.id)
      const before = vessel.field.slice()
      for (const [u, v] of [[0.4, 0.5], [0.995, 0.03], [0.003, 0.97]] as const)
        expect(strayCells(shop, vessel, () => act(shop, vessel.id, u, v))).toBe(0)
      expect(vessel.field.some((x, i) => x !== before[i])).toBe(true)
      expect(vessel.field.every((x) => x >= 0 && x <= 1)).toBe(true)
    })

  test('the seam of the loop is like any other place', () => {
    for (const name of ['a drop', 'a line', 'a chatter', 'smoothing', 'scraping', 'pushing']) {
      const wall = (offset: number): Float32Array => {
        const { shop, vessel } = bench()
        for (let i = 0; i < 9; i++) {
          const at = { u: (offset + i * 0.03) % 1, v: 0.4 + i * 0.02 }
          shop.lay(vessel.id, 0, at, at)
        }
        VERBS[name]!(shop, vessel.id, (offset + 0.1) % 1, 0.5)
        return vessel.field
      }
      const middle = wall(0.25)
      const seam = wall(0.25 + 640 / COLS)
      let worst = 0
      for (let l = 0; l < LAYERS; l++)
        for (let r = 0; r < ROWS; r++)
          for (let c = 0; c < COLS; c++) worst = Math.max(worst, Math.abs(middle[cell(l, r, c)]! - seam[cell(l, r, c + 640)]!))
      expect(worst, name).toBeLessThan(1e-4)
    }
  })
})

describe('marks', () => {
  const row = (v: number): number => Math.round(v * ROWS - 0.5)
  const along = (f: Float32Array, l: number, r: number): number[] => Array.from({ length: COLS }, (_, c) => f[cell(l, r, c)]!)

  test('a drop rises within four columns and fades over its width', () => {
    const { shop, vessel } = bench()
    shop.lay(vessel.id, 0, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 }, { amount: 0.9, width: 0.04 })
    const line = along(vessel.field, 0, row(0.5))
    const peak = Math.max(...line)
    expect(line.indexOf(peak)).toBe(512)
    expect(line[508]).toBe(0)
    expect(line[512 + 41]! / peak).toBeCloseTo(Math.exp(-3), 1)
  })

  test('a line drawn in many short pieces is as even as one drawn at once', () => {
    const { shop, vessel } = bench()
    for (let i = 0; i < 50; i++) shop.lay(vessel.id, 0, { u: 0.2 + i * 0.004, v: 0.5 }, { u: 0.2 + (i + 1) * 0.004, v: 0.5 })
    const line = along(vessel.field, 0, row(0.5)).slice(207, 405)
    expect(Math.max(...line) - Math.min(...line)).toBeLessThan(0.02)
  })

  test('a line from 0 to 1 closes into a ring without a seam', () => {
    const { shop, vessel } = bench()
    shop.lay(vessel.id, 1, { u: 0, v: 0.5 }, { u: 1, v: 0.5 })
    const line = along(vessel.field, 1, row(0.5))
    expect(Math.max(...line) - Math.min(...line)).toBeLessThan(0.01)
  })

  test('a rope puts its pulses on the grid', () => {
    const { shop, vessel } = bench()
    shop.rope(vessel.id, 3, 0.1, { pulses: 3, steps: 8, accent: 0 })
    const line = along(vessel.field, 3, row(0.1))
    const onsets = line.flatMap((x, c) => (x > 0.5 && line[(c + COLS - 1) % COLS]! < x && line[(c + 1) % COLS]! < x ? [c] : []))
    expect(onsets).toEqual([0, 256, 640])
  })

  test('an accelerating chatter packs its nicks closer and closer', () => {
    const { shop, vessel } = bench()
    shop.chatter(vessel.id, 5, { u: 0.1, v: 0.5 }, { count: 8, length: 0.4, ratio: 0.8 })
    const line = along(vessel.field, 5, row(0.5))
    const onsets = line.flatMap((x, c) => (x > 0.3 && line[c - 1]! < x && line[c + 1]! < x ? [c] : []))
    const gaps = onsets.slice(1).map((c, i) => c - onsets[i]!)
    expect(onsets).toHaveLength(8)
    expect(gaps.every((g, i) => i === 0 || g < gaps[i - 1]!)).toBe(true)
  })

  test('an imprint keeps thin marks when it is squeezed', () => {
    const { shop, vessel } = bench()
    const data = new Float32Array(4096 * 128)
    data[64 * 4096 + 2001] = 1
    shop.imprint(vessel.id, 0, { data, cols: 4096, rows: 128 })
    expect(vessel.field.reduce((a, b) => Math.max(a, b), 0)).toBe(1)
  })

  test('an exposure takes the place of the six clays, spares gold and dents, and is no step of undo', () => {
    const { shop, vessel } = bench()
    for (const layer of [0, 3, GOLD, GOLD + 1]) for (let c = 0; c < COLS; c++) vessel.field[cell(layer, 50, c)] = 0.5
    const light = new Float32Array(6 * ROWS * 2)
    light[(2 * ROWS + 90) * 2 + 1] = 0.8
    shop.expose(vessel.id, COLS - 1, 2, light)

    const at = (layer: number, row: number): number[] => [COLS - 2, COLS - 1, 0, 1].map((c) => Math.round(10 * vessel.field[cell(layer, row, c)]!) / 10)
    expect(at(0, 50)).toEqual([0.5, 0, 0, 0.5])
    expect(at(3, 50)).toEqual([0.5, 0, 0, 0.5])
    expect(at(GOLD, 50)).toEqual([0.5, 0.5, 0.5, 0.5])
    expect(at(GOLD + 1, 50)).toEqual([0.5, 0.5, 0.5, 0.5])
    expect(at(2, 90)).toEqual([0, 0, 0.8, 0])
    // The one step there is raised the vessel.
    expect(shop.undo()).toBe(true)
    expect(shop.world.vessels).toHaveLength(0)
    expect(shop.undo()).toBe(false)
  })
})

describe('kneading', () => {
  test('relief follows the finger', () => {
    const { shop, vessel } = bench()
    shop.lay(vessel.id, 0, { u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 })
    shop.push(vessel.id, { u: 0.5, v: 0.5 }, 0.05, 0.1, 0.15)
    let best = 0
    vessel.field.forEach((x, i) => void (x > vessel.field[best]! && (best = i)))
    expect((best % COLS) / COLS).toBeCloseTo(0.55, 1)
    expect((Math.floor(best / COLS) + 0.5) / ROWS).toBeCloseTo(0.6, 1)
  })

  test('a long drag made of many moves keeps the attack of the marks it carries', () => {
    const { shop, vessel } = bench()
    shop.lay(vessel.id, 0, { u: 0.4, v: 0.5 }, { u: 0.4, v: 0.5 }, { amount: 0.9 })
    const loudest = vessel.field.reduce((a, b) => Math.max(a, b), 0)
    shop.begin()
    for (let i = 0; i < 60; i++) shop.push(vessel.id, { u: 0.4 + i * 0.002, v: 0.5 }, 0.002, 0, 0.2)
    shop.commit()
    const line = Array.from({ length: COLS }, (_, c) => Math.max(...Array.from({ length: 7 }, (_, k) => vessel.field[cell(0, 61 + k, c)]!)))
    const peak = Math.max(...line)
    const at = line.indexOf(peak)
    const rise = at - line.findIndex((x) => x > peak * 0.1)
    expect(peak).toBeGreaterThan(loudest * 0.9)
    expect(rise).toBeLessThanOrEqual(6)
  })

  test('folding doubles the density and keeps marks loud', () => {
    const { shop, vessel } = bench()
    for (const u of [0, 0.25, 0.5, 0.75]) shop.lay(vessel.id, 0, { u, v: 0.5 }, { u, v: 0.5 }, { amount: 0.9 })
    shop.fold(vessel.id, 1)
    const line = Array.from({ length: COLS / 2 }, (_, c) => vessel.field[cell(0, 64, c)]!)
    const onsets = line.flatMap((x, c) => (x > 0.6 && (line[c - 1] ?? 0) < x && (line[c + 1] ?? 0) <= x ? [c] : []))
    expect(onsets).toEqual([0, 128, 256, 384])
  })

  test('a gentle break leaves most of the wall alone, a hard one little of it', () => {
    const changed = (force: number): number => {
      const { shop, vessel } = bench()
      populate(shop, vessel.id)
      const before = vessel.field.slice(0, GOLD * ROWS * COLS)
      shop.shatter(vessel.id, force, { u: 0.5, v: 0.5 }, 9)
      let moved = 0
      let total = 0
      before.forEach((x, i) => {
        const y = vessel.field[i]!
        if (x > 0.1 || y > 0.1) {
          total++
          if (Math.abs(x - y) > 0.05) moved++
        }
      })
      return moved / total
    }
    expect(changed(0.05)).toBeLessThan(0.45)
    expect(changed(1)).toBeGreaterThan(0.6)
  })

  test('a break is mended with gold', () => {
    const { shop, vessel } = bench()
    populate(shop, vessel.id)
    shop.shatter(vessel.id, 0.7, undefined, 4)
    expect(vessel.field.subarray(GOLD * ROWS * COLS, (GOLD + 1) * ROWS * COLS).some((x) => x > 0.5)).toBe(true)
  })
})

describe('moving marks between vessels', () => {
  const heard = (shop: Workshop, v: Vessel): string[] => {
    const teeth = teethOf(v, shop.world)
    const found: string[] = []
    for (let k = 0; k < teeth.n; k++) {
      const r = Math.min(ROWS - 1, Math.max(0, Math.round(teeth.v[k]! * ROWS - 0.5)))
      for (let c = 0; c < COLS; c++) {
        const x = v.field[cell(0, r, c)]!
        if (x > 0.5 && x > v.field[cell(0, r, c - 1)]! && x >= v.field[cell(0, r, c + 1)]!)
          found.push(`${Math.round(teeth.hz[k]!)}Hz@${((c / COLS) * v.beats).toFixed(1)}`)
      }
    }
    return found
  }

  test('merging keeps the pitch and the beat of every mark although the loops differ', () => {
    const shop = createWorkshop(emptyWorld(5))
    const a = shop.raise(0, 0, 0, 2)!
    const b = shop.raise(3, 0, 0, 2.6)!
    shop.setBeats(a.id, 8)
    shop.setBeats(b.id, 4)
    const t = teethOf(b, shop.world)
    shop.lay(b.id, 0, { u: 0.25, v: t.v[12]! }, { u: 0.25, v: t.v[12]! })
    const hz = Math.round(t.hz[12]!)
    shop.merge(a.id, b.id)
    expect(shop.vessel(b.id)).toBeUndefined()
    expect(heard(shop, a)).toEqual(expect.arrayContaining([`${hz}Hz@1.0`, `${hz}Hz@5.0`]))
  })

  test('a torn lump leaves a hole and carries its marks away at the same pitch', () => {
    const { shop, vessel } = bench()
    const t = teethOf(vessel, shop.world)
    const at = { u: 0.5, v: t.v[15]! }
    shop.lay(vessel.id, 0, at, at)
    const piece = shop.tear(vessel.id, at, 0.12, 2, 1)!
    expect(vessel.field.every((x) => x === 0)).toBe(true)
    expect(heard(shop, piece).some((s) => s.startsWith(`${Math.round(t.hz[15]!)}Hz`))).toBe(true)
  })
})

describe('speed', () => {
  // Bounds are several times what an idle machine needs, so that a busy one does not fail them.
  test('a pointer move fits into a frame many times over, folding and breaking into a few', () => {
    const shop = createWorkshop(fixtureWorld())
    const time = (n: number, act: (i: number) => void): number => {
      shop.begin()
      act(0)
      const t = performance.now()
      for (let i = 0; i < n; i++) act(i)
      const each = (performance.now() - t) / n
      shop.commit()
      return each
    }
    const u = (i: number): number => (i * 0.013) % 1
    expect(time(200, (i) => shop.lay(1, 0, { u: u(i), v: 0.5 }, { u: u(i + 1), v: 0.5 }))).toBeLessThan(3)
    expect(time(100, (i) => shop.scrape(1, { u: u(i), v: 0.5 }, 0.08, 0.2))).toBeLessThan(4)
    expect(time(100, (i) => shop.push(1, { u: u(i), v: 0.5 }, 0.004, 0.004, 0.12))).toBeLessThan(8)
    expect(time(3, (i) => shop.fold(1, i))).toBeLessThan(120)
    expect(time(3, (i) => void shop.shatter(2, 0.8, undefined, i))).toBeLessThan(160)
  })
})
