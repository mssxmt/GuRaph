import type { App } from '../app/app.ts'
import { COMB_ANGLE, type Contact, type Workshop } from '../core/contract.ts'
import { type Floor, openDesk } from './desk.ts'
import { type Key, Keybed, Punch, type Word } from './engrave-keys.ts'

/** Which of the fingers the sound knows are keys. */
const SLOTS = Array.from({ length: 10 }, (_, i) => 5 + i)
/** The wheel beside the keys, which every keyboard has under the same number. */
const MODULATION = 1
/** Those from here up to twice as many are the finer halves of the ones below. */
const FINER = 32
/** Seconds within which a knob that is being turned says something else. A keyboard that is set to another sound only says where all of them stand. */
const TURNING = 1

interface Quality {
  name: string
  turn(workshop: Workshop, id: number, at: number): void
}
const TWIST: Quality = { name: '捻り', turn: (w, id, at) => w.setTwist(id, at) }
/** The numbers of all other knobs are up to whoever built them. The first one that is turned gets the first of these. */
const QUALITIES: readonly Quality[] = [
  { name: '熱', turn: (w, id, at) => w.heat(id, at) },
  { name: '濡れ', turn: (w, id, at) => w.dampen(id, at) },
  { name: '芯ずれ', turn: (w, id, at) => w.setLean(id, at) },
  { name: '回る速さ', turn: (w, id, at) => w.spin(id, 2 ** Math.round(8 * at - 4)) },
]

interface Playing {
  /** Of the keyboards that are there. */
  readonly names: string
  /** Returns what there is to say about it. */
  end(): string
}

/** A keyboard presses what is played on it into the wall, under the comb, while it passes. */
export function plugKeyboard(app: App, floor: Floor): void {
  let playing: Playing | null = null
  let asking = false
  const connect = async (): Promise<Playing> => {
    const access = await navigator.requestMIDIAccess()
    // Looked at only now: the page may have asked for itself while somebody clicked, and every key would sound twice.
    return (playing ??= play(app, floor, access, () => (playing = null)))
  }
  const toggle = async (): Promise<string | void> => {
    if (playing) return playing.end()
    if (asking) return
    if (!navigator.requestMIDIAccess) return 'このブラウザでは、MIDI の鍵盤を使えません'
    asking = true
    // Playing does not count as a click, so this one has to do.
    app.sound.start().catch(() => {})
    try {
      const { names } = await connect()
      return names ? `${names} で弾くと、壁に刻まれます` : '鍵盤をつないで弾くと、壁に刻まれます'
    } catch (error) {
      console.warn(error)
      return 'MIDI が使えないので、鍵盤では刻めません'
    } finally {
      asking = false
    }
  }
  app.menu.add('open', { label: '鍵盤で刻む', note: () => (playing ? `${playing.names || 'つながるのを待つ'} · もう一度で外す` : 'MIDI'), run: toggle })
  // Whoever has allowed it once can sit down and play.
  void navigator.permissions?.query({ name: 'midi' as PermissionName }).then(({ state }) => (state === 'granted' ? connect() : null)).catch(() => {})
}

function play(app: App, floor: Floor, access: MIDIAccess, over: () => void): Playing {
  const { workshop, sound, contacts, hands, menu } = app
  /** The keys that are down are not down any more. */
  const drop = (): void => {
    release([...down.keys()])
    punch.keys.length = 0
  }
  const desk = openDesk(app, floor, '鍵', drop)
  const punch = new Punch(workshop)
  const down = new Map<Key, { slot: number | undefined; light: Contact }>()
  const knobs = new Map<number, Quality>([[MODULATION, TWIST]])
  /** What each of them has said last. */
  const told = new Map<number, { at: number; time: number }>()
  let wrote = false

  function release(keys: readonly Key[]): void {
    for (const key of keys) {
      const { slot, light } = down.get(key) ?? {}
      if (slot !== undefined) sound.release(key.vessel, slot)
      if (light) contacts.splice(contacts.indexOf(light), 1)
      down.delete(key)
    }
  }
  function press(note: number, force: number, at: number): void {
    if (!sound.running) menu.remark('画面に一度触れると、音が出ます')
    const pot = desk.sheet() ?? desk.raise()
    if (!pot) return menu.remark('これ以上は置けません')
    release(punch.lift([note], at))
    const key = punch.press(pot, note, force, hands.held.clay, at, desk.write(pot))
    wrote = true
    // It is heard at once; what is written there is read one turn later.
    const slot = SLOTS.find((s) => ![...down.values()].some((d) => d.slot === s))
    if (slot !== undefined) sound.touch(pot.id, key.clay, key.v, force, slot)
    const light: Contact = { vessel: pot.id, angle: COMB_ANGLE, v: key.v, radius: 0.04 * pot.height, pressure: force, element: 'earth', clay: key.clay, by: '鍵盤' }
    contacts.push(light)
    down.set(key, { slot, light })
  }
  function lean(note: number | null, force: number): void {
    for (const [key, { slot, light }] of down) {
      if (note !== null && key.note !== note) continue
      key.force = light.pressure = Math.max(0.1, force)
      if (slot !== undefined) sound.touch(key.vessel, key.clay, key.v, key.force, slot)
    }
  }
  /** Gives it the next quality, once it has moved as only a knob does. A switch goes from one end to the other. */
  function meet(knob: number, at: number, time: number): Quality | undefined {
    const before = told.get(knob)
    if (!before || before.at === at || time - before.time > TURNING || [before.at, at].every((x) => x === 0 || x === 1)) return
    const quality = QUALITIES.find((q) => ![...knobs.values()].includes(q))
    if (!quality) return
    knobs.set(knob, quality)
    menu.remark(`このつまみは「${quality.name}」です`)
    return quality
  }
  function turn(knob: number, at: number, time: number): void {
    if (knob >= FINER && knob < 2 * FINER && told.has(knob - FINER)) return
    const quality = knobs.get(knob) ?? meet(knob, at, time)
    told.set(knob, { at, time })
    const pot = quality && desk.pot()
    if (!pot) return
    desk.bend()
    quality.turn(workshop, pot.id, at)
  }
  function act(word: Word, at: number): void {
    if (word.kind === 'press') press(word.note, word.force, at)
    else if (word.kind === 'lift') release(punch.lift(word.notes, at))
    else if (word.kind === 'lean') lean(word.note, word.force)
    else turn(word.knob, word.at, at)
  }

  const beds = new Map<MIDIInput, Keybed>()
  const names = (): string => [...beds.keys()].map((input) => input.name ?? '').filter(Boolean).join('・')
  function listen(): void {
    const present = [...access.inputs.values()].filter((input) => input.state === 'connected')
    for (const [input, bed] of beds) {
      if (present.includes(input)) continue
      input.onmidimessage = null
      beds.delete(input)
      // The keys that were down on it will never come up.
      const last = bed.leave()
      if (last) act(last, performance.now() / 1000)
      menu.remark('鍵盤が外れました')
    }
    for (const input of present) {
      if (beds.has(input)) continue
      const bed = new Keybed()
      beds.set(input, bed)
      input.onmidimessage = ({ data, timeStamp }) => {
        const word = data && bed.hear(data)
        if (word) act(word, timeStamp / 1000)
      }
    }
  }
  listen()
  access.onstatechange = listen

  const leave = app.onFrame((dt, { time, runtime }) => {
    punch.write(time, runtime.vessels)
    // A vessel may have been sunk under the fingers.
    release([...down.keys()].filter((key) => !punch.keys.includes(key)))
    if (punch.keys.length === 0) desk.rest(dt)
  })
  const unsubscribe = workshop.subscribe(({ kind }) => {
    if (kind !== 'reset') return
    drop()
    desk.forget()
  })
  return {
    get names() {
      return names()
    },
    end() {
      access.onstatechange = null
      for (const input of beds.keys()) input.onmidimessage = null
      leave()
      unsubscribe()
      release([...down.keys()])
      desk.close()
      over()
      return wrote ? '弾いたものを刻みました' : '鍵盤を外しました'
    },
  }
}
