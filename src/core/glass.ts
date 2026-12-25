import { clamp } from './math.ts'

/**
 * How much larger letters and tiles are than on a small screen, for a window of so many CSS pixels. At the size that is
 * right for reading alone they drown in a wide picture; growing along with it would turn them into posters.
 */
export const letterScale = (width: number, height: number): number => clamp(Math.sqrt(Math.min(width / 1600, height / 900)), 1, 1.5)
