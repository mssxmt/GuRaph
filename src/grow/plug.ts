import type { App } from '../app/app.ts'
import { grow, sow } from './grow.ts'

const WORDS = ['静か', '漂う', '刻む', '割れる', '灼ける']

/** Pieces out of nothing: from the menu for the whole room, and by key for whatever is under the pointer. */
export function plugGrow(app: App): void {
  let mood = 0.4
  const seed = (): number => Math.floor(Math.random() * 2 ** 31)

  async function another(): Promise<void> {
    // Before anything is awaited, or the browser no longer counts it as part of the click.
    const sounding = app.sound.start()
    await app.open(grow(seed(), mood))
    await sounding
    app.sound.play()
    app.menu.remark('G　もう一つ生やす')
  }

  app.menu.scale('grow', {
    label: '荒さ', words: WORDS, at: mood,
    run(at) {
      mood = at
      return another()
    },
  })
  app.keys.set('KeyG', () => {
    const over = app.frame.hover && app.workshop.vessel(app.frame.hover.vessel)
    if (over) sow(app.workshop, over, seed(), mood)
    // One stray key must not sweep somebody's work off the floor.
    else if (!app.worked || app.workshop.world.vessels.length === 0) void another()
    else app.menu.remark('器の上で G　その器だけ書き直す')
  })
}
