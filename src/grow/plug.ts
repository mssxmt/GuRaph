import type { App } from '../app/app.ts'
import { lendFinger } from '../link/finger.ts'
import { createGhost } from '../link/ghost.ts'
import { createDrift } from './drift.ts'
import { grow, sow } from './grow.ts'

const WORDS = ['静か', '漂う', '刻む', '割れる', '灼ける']

/**
 * Pieces out of nothing: from the menu for the whole room, by key for whatever is under the pointer, and, once asked to,
 * by a hand of nobody's that goes on changing the piece for as long as it plays.
 */
export function plugGrow(app: App): void {
  const { workshop, sound, menu } = app
  const seed = (): number => Math.floor(Math.random() * 2 ** 31)
  const ghost = createGhost(workshop)
  const drift = createDrift(workshop, ghost, seed())
  app.onFrame((dt, { runtime }) => drift.step(dt, runtime, app.touching))
  lendFinger(app, ghost, 'ひとりでに')

  // What nobody did is no reason to set a piece aside: it would push the player's own off the shelf.
  let own = app.worked
  workshop.subscribe(() => {
    if (ghost.acting) app.worked = own
    else own = app.worked
  })

  async function another(): Promise<void> {
    // Before anything is awaited, or the browser no longer counts it as part of the click.
    const sounding = sound.start()
    await app.open(grow(seed(), drift.mood))
    await sounding
    sound.play()
    menu.remark('G　もう一つ生やす')
  }

  menu.scale('grow', {
    label: '荒さ', words: WORDS, at: drift.mood,
    run(at) {
      drift.mood = at
      return another()
    },
  })
  menu.add('grow', {
    label: 'ひとりでに',
    note: () => (drift.on ? 'いま変わりつづけている' : '放っておくと変わっていく'),
    async run() {
      if (drift.on) {
        drift.on = false
        return '変わるのをやめました'
      }
      const sounding = sound.start()
      if (app.worked) {
        await app.keep()
        app.worked = own = false
      }
      await sounding
      if (!app.frame.runtime.playing) sound.play()
      drift.on = true
      return 'ひとりでに変わっていきます'
    },
  })
  app.keys.set('KeyG', () => {
    const over = app.frame.hover && workshop.vessel(app.frame.hover.vessel)
    if (over) sow(workshop, over, seed(), drift.mood)
    // One stray key must not sweep somebody's work off the floor.
    else if (!app.worked || workshop.world.vessels.length === 0) another().catch((error: Error) => menu.remark(error.message))
    else menu.remark('器の上で G　その器だけ書き直す')
  })
}
