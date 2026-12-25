import type { Whisper } from '../hands/hands.ts'

export interface WhisperLine {
  /** Figures can be switched off, words stay. */
  draw(whisper: Whisper, width: number, height: number, figures: boolean): void
}

const SVG = 'http://www.w3.org/2000/svg'
const LEAN = 15
const REST = 9

/** One line of text at the end of a hair-thin leader, never in a box. */
export function createWhisper(root: HTMLElement): WhisperLine {
  const line = document.createElement('div')
  line.className = 'whisper'
  const leader = document.createElementNS(SVG, 'svg')
  leader.setAttribute('width', '1')
  leader.setAttribute('height', '1')
  const path = document.createElementNS(SVG, 'path')
  leader.append(path)
  const text = document.createElement('div')
  text.className = 'whisper-text'
  const words = document.createElement('span')
  words.className = 'words'
  const figures = document.createElement('span')
  figures.className = 'figures'
  text.append(words, figures)
  line.append(leader, text)
  root.append(line)

  let shown = { words: '', figures: '', left: false, below: false }
  let wide = 0
  return {
    draw(w, width, height, withFigures) {
      line.style.opacity = w.alpha < 0.01 ? '0' : w.alpha.toFixed(3)
      if (w.alpha < 0.01) return
      const digits = withFigures ? w.figures : ''
      const changed = w.words !== shown.words || digits !== shown.figures
      if (changed) {
        words.textContent = w.words
        figures.textContent = digits
        wide = Math.ceil(text.getBoundingClientRect().width)
      }
      const left = w.x + LEAN + REST + wide + 24 > width
      const below = w.y < 70 && w.y < height / 2
      if (changed || left !== shown.left || below !== shown.below) {
        const sx = left ? -1 : 1
        const sy = below ? 1 : -1
        path.setAttribute('d', `M${8 * sx} ${8 * sy}L${LEAN * sx} ${LEAN * 1.15 * sy}H${(LEAN + REST + wide) * sx}`)
        text.style.transform = `translate(${left ? -(LEAN + REST + wide) : LEAN + REST}px, ${below ? LEAN * 1.15 : -LEAN * 1.15}px)`
        text.classList.toggle('below', below)
        text.classList.toggle('left', left)
      }
      shown = { words: w.words, figures: digits, left, below }
      line.style.transform = `translate3d(${w.x.toFixed(1)}px, ${w.y.toFixed(1)}px, 0)`
    },
  }
}
