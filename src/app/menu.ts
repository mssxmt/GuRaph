import { clamp } from '../core/math.ts'
import { createRng } from '../core/rng.ts'

/**
 * The title in the corner and the short table of contents behind it. This file only knows how to show lines and
 * run them; what the lines do is plugged in by whoever knows how (examples, baking, engraving).
 */
export type Chapter = 'grow' | 'pieces' | 'open' | 'shelf' | 'bake' | 'keys'

export interface MenuLine {
  label: string
  /** A few words in small type behind it: a length, a format, or how things stand whenever the menu opens. */
  note?: string | (() => string)
  /** The menu stays open: what it did shows on the line itself, or wants to be done several times. */
  stays?: boolean
  /** May take a while; the line shows that it is busy, and what it returns when it is done. */
  run(progress: (note: string) => void): void | string | Promise<void | string>
}

/** Something with more in it than a list could hold: one points at the place between two ends. */
export interface MenuScale {
  label: string
  /** What the places are called, from one end to the other. */
  words: readonly string[]
  /** 0..1 */
  at: number
  run(at: number): void | Promise<void>
}

export interface Menu {
  /** Adds a line at the end of a chapter. Returns how to take it out again. */
  add(chapter: Chapter, line: MenuLine): () => void
  scale(chapter: Chapter, scale: MenuScale): void
  open(): void
  close(): void
  readonly isOpen: boolean
  /** A short remark under the title, gone after a few seconds. */
  remark(text: string): void
}

const CHAPTERS: readonly { id: Chapter; label: string }[] = [
  { id: 'grow', label: '生やす' },
  { id: 'pieces', label: '例の曲' },
  { id: 'open', label: '始める' },
  { id: 'shelf', label: '棚' },
  { id: 'bake', label: '書き出す' },
  { id: 'keys', label: '鍵盤' },
]

const SVG = 'http://www.w3.org/2000/svg'
const SCALE_WIDTH = 216
const SCALE_HEIGHT = 34

/** A line that begins as a slow swell and ends as noise. It says what is being chosen better than a word at either end. */
function unrest(): SVGSVGElement {
  const rng = createRng(5)
  let d = ''
  for (let x = 0; x <= SCALE_WIDTH; x += 0.75) {
    const t = x / SCALE_WIDTH
    const swell = Math.sin(x * 0.075) * 3.2 * (1 - t) ** 0.6
    const beat = Math.sin(x * (0.3 + 0.5 * t)) * 5 * Math.sin(Math.PI * Math.min(1, t * 1.25)) ** 2 * (t < 0.8 ? 1 : 0)
    const crack = t > 0.42 ? (rng() - 0.5) * 24 * ((t - 0.42) / 0.58) ** 1.5 : 0
    d += `${d ? 'L' : 'M'}${x.toFixed(2)} ${(SCALE_HEIGHT / 2 + swell + beat + crack).toFixed(2)}`
  }
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', `0 0 ${SCALE_WIDTH} ${SCALE_HEIGHT}`)
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', d)
  svg.append(path)
  return svg
}

export function createMenu(root: HTMLElement): Menu {
  const nav = document.createElement('nav')
  nav.className = 'menu'
  nav.setAttribute('aria-label', '目次')
  const title = document.createElement('button')
  title.type = 'button'
  title.className = 'title'
  title.textContent = 'GuRaph'
  title.setAttribute('aria-expanded', 'false')
  const said = document.createElement('p')
  said.className = 'remark'
  said.setAttribute('role', 'status')
  const contents = document.createElement('div')
  contents.className = 'contents'
  contents.inert = true
  const lists = new Map<Chapter, { section: HTMLElement; list: HTMLUListElement }>()
  for (const { id, label } of CHAPTERS) {
    const section = document.createElement('section')
    const heading = document.createElement('h2')
    heading.textContent = label
    const list = document.createElement('ul')
    section.append(heading, list)
    section.hidden = true
    contents.append(section)
    lists.set(id, { section, list })
  }
  nav.append(title, said, contents)
  root.append(nav)

  let isOpen = false
  let forget = 0
  const lively: (() => void)[] = []
  const set = (open: boolean): void => {
    isOpen = open
    if (open) for (const tell of lively) tell()
    nav.classList.toggle('open', open)
    title.setAttribute('aria-expanded', String(open))
    contents.inert = !open
    contents.querySelectorAll<HTMLElement>('h2, li').forEach((line, i) => line.style.setProperty('--i', String(i)))
    // Chapters that find no room below go into further columns, which the box around them knows nothing about.
    nav.style.setProperty('--wide', `${contents.scrollWidth}px`)
  }
  title.addEventListener('click', () => set(!isOpen))
  addEventListener('pointerdown', (event) => {
    if (isOpen && !nav.contains(event.target as Node)) set(false)
  }, true)
  addEventListener('keydown', (event) => {
    if (isOpen && event.code === 'Escape') {
      event.stopImmediatePropagation()
      set(false)
      title.focus()
    }
  }, true)

  const menu: Menu = {
    get isOpen() {
      return isOpen
    },
    open: () => set(true),
    close: () => set(false),
    remark(text) {
      said.textContent = text
      said.classList.add('on')
      clearTimeout(forget)
      forget = window.setTimeout(() => said.classList.remove('on'), 4200)
    },
    scale(chapter, { label, words, at, run }) {
      const { section, list } = lists.get(chapter)!
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'scale'
      button.setAttribute('role', 'slider')
      button.setAttribute('aria-label', label)
      button.setAttribute('aria-valuemin', '0')
      button.setAttribute('aria-valuemax', '100')
      const word = document.createElement('span')
      button.append(unrest(), word)
      item.append(button)
      list.append(item)
      section.hidden = false
      let place = at
      const point = (to: number): void => {
        place = clamp(to, 0, 1)
        const name = words[Math.min(words.length - 1, Math.floor(place * words.length))]!
        button.style.setProperty('--at', String(place))
        button.setAttribute('aria-valuenow', String(Math.round(place * 100)))
        button.setAttribute('aria-valuetext', name)
        word.textContent = name
      }
      point(at)
      const under = (event: PointerEvent | MouseEvent): number => {
        const { left, width } = button.getBoundingClientRect()
        return (event.clientX - left) / width
      }
      button.addEventListener('pointermove', (event) => point(under(event)))
      button.addEventListener('pointerleave', () => point(at))
      button.addEventListener('keydown', (event) => {
        const by = { ArrowRight: 0.05, ArrowUp: 0.05, ArrowLeft: -0.05, ArrowDown: -0.05 }[event.key]
        if (!by) return
        event.preventDefault()
        event.stopPropagation()
        point((at = clamp(place + by, 0, 1)))
      })
      button.addEventListener('click', async (event) => {
        // A click from the keyboard comes from nowhere: the place is where the arrows left it.
        if (event.detail > 0) point(under(event))
        at = place
        try {
          await run(place)
          set(false)
        } catch (error) {
          console.error(error)
          menu.remark(error instanceof Error ? error.message : 'うまくいきませんでした')
        }
      })
    },
    add(chapter, line) {
      const { section, list } = lists.get(chapter)!
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      const label = document.createElement('span')
      label.textContent = line.label
      const note = document.createElement('small')
      const tell = (): void => void (note.textContent = typeof line.note === 'function' ? line.note() : (line.note ?? ''))
      tell()
      if (typeof line.note === 'function') lively.push(tell)
      button.append(label, note)
      item.append(button)
      list.append(item)
      section.hidden = false
      let busy = false
      button.addEventListener('click', async () => {
        if (busy) return
        busy = true
        button.setAttribute('aria-busy', 'true')
        try {
          const result = await line.run((text) => (note.textContent = text))
          if (typeof result === 'string') menu.remark(result)
          // Something new stands in the room and wants to be looked at. Baking reports on its own line and stays.
          if (chapter !== 'bake' && !line.stays) set(false)
        } catch (error) {
          console.error(error)
          menu.remark(error instanceof Error ? error.message : 'うまくいきませんでした')
        } finally {
          busy = false
          button.removeAttribute('aria-busy')
          tell()
        }
      })
      return () => {
        item.remove()
        section.hidden = list.childElementCount === 0
      }
    },
  }
  return menu
}
