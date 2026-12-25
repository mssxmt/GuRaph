import type { App } from '../app/app.ts'
import { PIECES } from './index.ts'

/** Whoever picks a piece wants to hear it: choosing is the one gesture it takes. */
export function plugPieces(app: App): void {
  for (const { title, note, make } of PIECES)
    app.menu.add('pieces', {
      label: title,
      note,
      async run() {
        // Before anything is awaited, or the browser no longer counts it as part of the click.
        const sounding = app.sound.start()
        await app.open(make())
        await sounding
        app.sound.play()
      },
    })
}
