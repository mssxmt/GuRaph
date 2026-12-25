const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

/** Note name with its distance from equal temperament when that is audible. */
export function noteName(hz: number): string {
  const midi = 69 + 12 * Math.log2(hz / 440)
  const near = Math.round(midi)
  const cents = Math.round((midi - near) * 100)
  const name = `${NAMES[((near % 12) + 12) % 12]}${Math.floor(near / 12) - 1}`
  return Math.abs(cents) < 4 ? name : `${name}${cents > 0 ? '+' : '−'}${Math.abs(cents)}`
}

export const hertz = (hz: number): string => (hz < 100 ? hz.toFixed(2) : hz < 1000 ? hz.toFixed(1) : hz.toFixed(0))

export const decibels = (level: number): string => {
  const db = 20 * Math.log10(Math.max(1e-4, level))
  return `${db < 0 ? '−' : ' '}${Math.abs(db).toFixed(1)}`
}

/** Beats with a figure that keeps its width while it runs. */
export const beats = (x: number, digits = 2): string => x.toFixed(digits)

export const clock = (seconds: number): string => {
  const s = Math.max(0, seconds)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`
}
