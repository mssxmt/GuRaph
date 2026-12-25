import { describe, expect, test } from 'vitest'
import { filmSize } from '../../src/kiln/record.ts'

describe('the size of a recorded performance', () => {
  test('is that of the picture on an ordinary screen', () => {
    expect(filmSize(1440, 900)).toEqual([1440, 900])
  })
  test('stays within what an encoder takes on a very large one, in the same shape', () => {
    expect(filmSize(5120, 2880)).toEqual([2560, 1440])
    expect(filmSize(1620, 5120)).toEqual([810, 2560])
  })
  test('has whole pairs of lines', () => {
    const [width, height] = filmSize(1365, 767)
    expect(width % 2).toBe(0)
    expect(height % 2).toBe(0)
  })
})
