import type { Whisper } from '../hands/hands.ts'

export interface WhisperLine {
  draw(whisper: Whisper, width: number, height: number, around: Around): void
}

export interface Around {
  /** Figures can be switched off, words stay. */
  figures: boolean
  /** Pixels around the finger that are already drawn on; 0 when it only points. */
  ring: number
  /** 1 where the picture is dark and the ink has to be light. */
  nightAt(x: number, y: number): number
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

  let shown = ''
  let wide = 0
  let night = ''
  return {
    draw(w, width, height, { figures: withFigures, ring, nightAt }) {
      line.style.opacity = w.alpha < 0.01 ? '0' : w.alpha.toFixed(3)
      if (w.alpha < 0.01) return
      const digits = withFigures ? w.figures : ''
      if (words.textContent !== w.words || figures.textContent !== digits) {
        words.textContent = w.words
        figures.textContent = digits
        // Not the box on the screen: that one is stretched along with everything written on the glass.
        wide = text.offsetWidth + 1
      }
      // Above the finger the measuring layer writes its own figures as soon as clay is touched.
      const below = ring > 0 ? w.y < height - 90 : w.y < 70
      const start = Math.max(8, ring * 0.72 + 2)
      const out = start + LEAN - 8
      const left = w.x + out + REST + wide + 24 > width || (ring > 0 && !below)
      const sx = left ? -1 : 1
      const sy = below ? 1 : -1
      const ink = nightAt(w.x + (out + wide / 2) * sx, w.y + out * sy).toFixed(2)
      if (ink !== night) line.style.setProperty('--night', (night = ink))
      const drawn = `M${start * sx} ${start * sy}L${out * sx} ${(out + 2) * sy}H${(out + REST + wide) * sx}`
      if (drawn !== shown) {
        path.setAttribute('d', (shown = drawn))
        text.style.transform = `translate(${left ? -(out + REST + wide) : out + REST}px, ${(out + 2) * sy}px)`
        text.classList.toggle('left', left)
      }
      line.style.transform = `translate3d(${w.x.toFixed(1)}px, ${w.y.toFixed(1)}px, 0)`
    },
  }
}
