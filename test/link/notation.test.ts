import { describe, expect, test } from 'vitest'
import type { ClayId } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { gridOf, hzOf, parseLine, readWall, spotOf } from '../../src/link/notation.ts'
import { bench } from './bench.ts'

describe('pitch names', () => {
  test('are read the way they are written on screen and the way people type them', () => {
    expect(hzOf('A4')).toBeCloseTo(440)
    expect(hzOf('a4')).toBeCloseTo(440)
    expect(hzOf('C♯5')).toBeCloseTo(hzOf('Db5')!)
    expect(hzOf('Bb3')).toBeCloseTo(233.08, 1)
    expect(hzOf('A4−14')).toBeCloseTo(440 * 2 ** (-14 / 1200))
    expect(hzOf('C-1')).toBeCloseTo(8.176, 2)
    expect(hzOf('432 Hz')).toBe(432)
    for (const bad of ['', 'H4', 'E', '4E', 'E4#', 'NaNHz']) expect(hzOf(bad)).toBeNull()
  })

  test('that the scale does not have go to the nearest tooth, and say so', () => {
    const shop = createWorkshop(emptyWorld(1))
    const v = shop.raise(0, 0, 0, 2)!
    shop.tune('ritsu', 2)
    expect(spotOf('D3', v, shop.world).moved).toBe(false)
    expect(spotOf('F#3', v, shop.world)).toMatchObject({ moved: true })
    expect(() => spotOf('C9', v, shop.world)).toThrow(/壁の外/)
    expect(() => spotOf('みず', v, shop.world)).toThrow(/読めません/)
  })
})

describe('a line of notation', () => {
  test('says when notes begin, how long they last and how loud they are', () => {
    expect(parseLine('9--.|5...')).toEqual([
      { u: 0, length: 3 / 8, force: expect.closeTo(0.92), ring: false },
      { u: 0.5, length: 1 / 8, force: expect.closeTo(0.52), ring: false },
    ])
  })
  test('runs around the seam: what is held at the end goes on at the beginning', () => {
    expect(parseLine('--..7---')).toEqual([{ u: 0.5, length: 6 / 8, force: expect.closeTo(0.72), ring: false }])
  })
  test('made only of holds is a ring without a beginning', () => {
    expect(parseLine('----')).toEqual([{ u: 0, length: 1, force: expect.any(Number), ring: true }])
  })
  test('of rests holds nothing, and unknown signs are refused by name', () => {
    expect(parseLine('....')).toEqual([])
    expect(() => parseLine('9..x')).toThrow(/「x」/)
  })
})

test('the grid is four steps to a beat, and never too coarse for a short loop', () => {
  expect([0.25, 0.5, 1, 3, 8, 32].map(gridOf)).toEqual([8, 8, 8, 12, 32, 128])
})

describe('what is written can be read back', () => {
  const PLUCKED = '9...5...7..3....|8.8.....6......4'
  const HELD = '9---....7------.|..5-..6-........'
  const cases: [string, string][] = [['glass', PLUCKED], ['obsidian', PLUCKED], ['jade', HELD], ['copper', HELD], ['volt', HELD], ['smoke', HELD]]
  test.each(cases)('%s keeps every beginning, and roughly every strength', async (clay, line) => {
    const { call, world } = bench()
    await call('raise', { clay: 'glass', beats: 8 })
    await call('lay', { vessel: 1, clay, lines: { E4: line } })
    const wall = readWall(world.vessels[0]!, world)
    expect(wall).toHaveLength(1)
    const wrote = line.replace('|', '')
    const read = wall[0]!.text
    for (let i = 0; i < 32; i++) {
      const [a, b] = [wrote[i]!, read[i]!]
      if (a >= '1' && a <= '9') expect(Math.abs(Number(b) - Number(a)), `step ${i}: ${wrote} / ${read}`).toBeLessThanOrEqual(1)
      else expect(b, `step ${i}: ${wrote} / ${read}`).not.toMatch(/[1-9]/)
      if ((clay === 'jade' || clay === 'copper') && a === '-') expect(b, `step ${i}: ${wrote} / ${read}`).toBe('-')
    }
    expect(wall[0]!.loose).toBe(0)
  })

  test('and writing back what was read changes nothing that can be read', async () => {
    const { call, world } = bench()
    await call('raise', { clay: 'jade', beats: 5 })
    await call('lay', { vessel: 1, clay: 'jade', lines: { D3: '--------------------', A3: '9---....6--.....5---', E5: '....7.......8.......' } })
    const first = readWall(world.vessels[0]!, world)
    await call('lay', { vessel: 1, clay: 'jade', lines: Object.fromEntries(first.map((l) => [String(Math.round(l.hz * 100) / 100) + 'Hz', l.text])) })
    const second = readWall(world.vessels[0]!, world)
    expect(second.map((l) => l.text.replace(/[1-9]/g, '#'))).toEqual(first.map((l) => l.text.replace(/[1-9]/g, '#')))
    expect(second.map((l) => l.hz)).toEqual(first.map((l) => l.hz))
  })

  test('rewriting one row leaves the other rows and the other clays alone', async () => {
    const { call, world } = bench()
    await call('raise', { clay: 'glass', beats: 4 })
    await call('lay', { vessel: 1, clay: 'glass', lines: { E4: '9.......8.......', A4: '....7.......7...' } })
    await call('lay', { vessel: 1, clay: 'jade', lines: { E4: '----------------' } })
    const at = (clay: ClayId) => readWall(world.vessels[0]!, world).filter((l) => l.clay === clay).map((l) => l.text)
    const [a4] = at(0)
    await call('lay', { vessel: 1, clay: 'glass', lines: { E4: '................' } })
    expect(at(0)).toEqual([a4])
    expect(at(1)).toEqual(['----------------'])
  })
})
