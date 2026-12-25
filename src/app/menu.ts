/**
 * The title in the corner and the short table of contents behind it. This file only knows how to show lines and
 * run them; what the lines do is plugged in by whoever knows how (examples, baking, engraving).
 */
export type Chapter = 'pieces' | 'open' | 'bake'

export interface MenuLine {
  label: string
  /** A few words in small type behind it: a length, a format. */
  note?: string
  /** May take a while; the line shows that it is busy, and what it returns when it is done. */
  run(progress: (note: string) => void): void | string | Promise<void | string>
}

export interface Menu {
  /** Adds a line at the end of a chapter. Returns how to take it out again. */
  add(chapter: Chapter, line: MenuLine): () => void
  open(): void
  close(): void
  readonly isOpen: boolean
  /** A short remark under the title, gone after a few seconds. */
  remark(text: string): void
}

const CHAPTERS: readonly { id: Chapter; label: string }[] = [
  { id: 'pieces', label: '例の曲' },
  { id: 'open', label: '始める' },
  { id: 'bake', label: '書き出す' },
]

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
  const set = (open: boolean): void => {
    isOpen = open
    nav.classList.toggle('open', open)
    title.setAttribute('aria-expanded', String(open))
    contents.inert = !open
    contents.querySelectorAll<HTMLElement>('h2, li').forEach((line, i) => line.style.setProperty('--i', String(i)))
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
    add(chapter, line) {
      const { section, list } = lists.get(chapter)!
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      const label = document.createElement('span')
      label.textContent = line.label
      const note = document.createElement('small')
      note.textContent = line.note ?? ''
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
          if (chapter !== 'bake') set(false)
        } catch (error) {
          console.error(error)
          menu.remark(error instanceof Error ? error.message : 'うまくいきませんでした')
        } finally {
          busy = false
          button.removeAttribute('aria-busy')
          note.textContent = line.note ?? ''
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
