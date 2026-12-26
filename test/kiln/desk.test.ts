import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Vessel, Workshop } from '../../src/core/contract.ts'
import { createWorkshop, emptyWorld } from '../../src/core/workshop.ts'
import { closeSteps } from '../../src/hands/grip.ts'
import { CHUNK } from '../../src/kiln/engrave-voice.ts'
import { isBare } from '../../src/kiln/engrave.ts'
import type { Listener } from '../../src/kiln/microphone.ts'
import { openRoom } from './room.ts'
import { AH, RATE, sing } from './sounds.ts'

interface Input {
  state: 'connected' | 'disconnected'
  name: string
  onmidimessage: ((event: { data: Uint8Array; timeStamp: number }) => void) | null
}
const inputOf = (name: string): Input => ({ state: 'connected', name, onmidimessage: null })

/** Whoever hears what is sung, and what is plugged in to be played. */
let hear: Listener
let access: { inputs: Map<string, Input>; onstatechange: (() => void) | null }

vi.mock('../../src/kiln/microphone.ts', () => ({
  askForMicrophone: async () => ({ getAudioTracks: () => [{ stop: () => {}, addEventListener: () => {} }] }),
  listenTo: async (_stream: unknown, _audio: unknown, _chunk: number, next: Listener) => {
    hear = next
    return () => {}
  },
}))

beforeEach(() => {
  vi.useFakeTimers({ now: 0, toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  access = { inputs: new Map([['1', inputOf('甲の鍵盤')]]), onstatechange: null }
  vi.stubGlobal('navigator', { requestMIDIAccess: async () => access })
})
afterEach(() => void vi.useRealTimers())

function openStudio() {
  const room = openRoom()
  const { app, pass, workshop } = room
  const say = (input: string, ...data: number[]): void => access.inputs.get(input)!.onmidimessage!({ data: Uint8Array.from(data), timeStamp: performance.now() })
  return {
    ...room,
    say: (...data: number[]) => say('1', ...data),
    sayOn: say,
    /** Notes one after the other, without a rest. */
    async play(...notes: number[]): Promise<void> {
      for (const note of notes) {
        say('1', 0x90, note, 100)
        await pass(0.2)
        say('1', 0x80, note, 0)
        await pass(0.1)
      }
    },
    async sing(seconds: number, hz = 220): Promise<void> {
      const song = sing(seconds, () => hz, () => AH, () => 0.6)
      for (let i = CHUNK; i <= song.length; i += CHUNK) {
        await pass(CHUNK / RATE, CHUNK / RATE)
        hear(song.slice(i - CHUNK, i), app.frame.time, RATE)
      }
    },
    /** Nobody sings, but the microphone goes on. */
    async hush(seconds: number): Promise<void> {
      for (let t = 0; t < seconds; t += CHUNK / RATE) {
        await pass(CHUNK / RATE, CHUNK / RATE)
        hear(new Float32Array(CHUNK), app.frame.time, RATE)
      }
    },
    raise(name: string, x = 0): Vessel {
      const pot = workshop.raise(x, 0, 0)!
      workshop.rename(pot.id, name)
      return pot
    },
  }
}

const draw = (w: Workshop, id: number, v = 0.5): void => w.lay(id, 1, { u: 0.5, v }, { u: 0.6, v })

describe('a vessel that was grown to be sung into, when nobody sang', () => {
  test('goes again, and leaves nothing to be taken back', async () => {
    const { workshop, names, hush, press } = openStudio()
    await press('KeyU')
    await hush(3)
    expect(names()).toEqual(['声'])
    await press('KeyU')
    expect(names()).toEqual([])
    expect(workshop.undo()).toBe(false)
  })

  test.each<[string, (w: Workshop, id: number) => void]>([
    ['has drawn on it', draw],
    ['has given it another shape', (w, id) => w.setTwist(id, 0.3)],
    ['has narrowed its neck', (w, id) => w.setProfile(id, Array.from(w.vessel(id)!.profile, (r) => 0.7 * r))],
    ['has lit it', (w, id) => w.kindle(id, true)],
    ['has tied it to itself', (w, id) => void w.trail(id, id)],
  ])('stays when a hand %s, and all of it can be taken back and brought again', async (_, deed) => {
    const { workshop, names, hush, press } = openStudio()
    await press('KeyU')
    await hush(0.5)
    deed(workshop, workshop.world.vessels[0]!.id)
    await hush(0.5)
    await press('KeyU')
    expect(names()).toEqual(['声'])
    while (workshop.undo());
    expect(names()).toEqual([])
    while (workshop.redo());
    expect(names()).toEqual(['声'])
  })

  test('stays when keys have been played into it', async () => {
    const { workshop, names, hush, play, press, choose } = openStudio()
    await press('KeyU')
    await choose('鍵盤で刻む')
    await hush(0.1)
    await play(57, 60, 62)
    await press('KeyU')
    expect(names()).toEqual(['声'])
    expect(isBare(workshop.world.vessels[0]!)).toBe(false)
  })

  test('does not make one single step of everything that hands do in the meantime', async () => {
    const { workshop, raise, hush, press } = openStudio()
    await press('KeyU')
    await hush(0.1)
    const pot = raise('手', 3)
    const bare = pot.field.slice()
    draw(workshop, pot.id, 0.3)
    const once = pot.field.slice()
    draw(workshop, pot.id, 0.7)
    await press('KeyU')
    expect(workshop.world.vessels).toEqual([pot])
    // It went, that was the last thing. Then one stroke after the other.
    for (const left of [once, bare]) {
      while (pot.field.some((x, i) => x !== left[i])) expect(workshop.undo()).toBe(true)
      expect(workshop.vessel(pot.id)).toBe(pot)
    }
  })
})

const amountOf = (pot: Vessel): number => pot.field.reduce((sum, x) => sum + x, 0)

describe('while somebody plays without a rest', () => {
  test('all of it is written, although the fire goes out in the middle', async () => {
    const { workshop, raise, choose, play } = openStudio()
    const pot = raise('甲')
    await choose('鍵盤で刻む')
    await play(57, 60)
    const before = amountOf(pot)
    // It was only to burn for a few turns, or a hand has put it out.
    workshop.kindle(pot.id, false)
    await play(64, 67)
    expect(pot.kindled).toBe(true)
    expect(amountOf(pot)).toBeGreaterThan(1.8 * before)
  })

  test('and goes on to a vessel that does not burn, that is written as well', async () => {
    const { at, raise, choose, pass, play } = openStudio()
    const [a, b] = [raise('甲'), raise('乙', 4)]
    await choose('鍵盤で刻む')
    for (const { id } of [a, b]) {
      at.touching = id
      await pass(0.05)
      await play(57, 60)
    }
    expect(b.kindled).toBe(true)
    // No two of them have the same shape, so the strokes are alike and not equal.
    expect(amountOf(b) / amountOf(a)).toBeCloseTo(1, 2)
  })
})

test('a voice that goes on lights the vessel again when its fire has gone out', async () => {
  const { workshop, raise, press, sing } = openStudio()
  const pot = raise('甲')
  await press('KeyU')
  await sing(0.5)
  workshop.kindle(pot.id, false)
  await sing(0.5)
  expect(pot.kindled).toBe(true)
})

describe('of what a keyboard says besides its notes', () => {
  async function knobs() {
    const studio = openStudio()
    const pot = studio.raise('甲')
    studio.workshop.heat(pot.id, 0.5)
    await studio.choose('鍵盤で刻む')
    return {
      ...studio, pot,
      async turn(knob: number, ...values: number[]): Promise<void> {
        for (const at of values) {
          studio.say(0xb0, knob, at)
          await studio.pass(0.05)
        }
      },
    }
  }

  test('a knob that is turned gets the first quality that is left, as soon as it moves', async () => {
    const { pot, remarks, turn } = await knobs()
    await turn(74, 60, 61, 80)
    expect(pot.heat).toBeCloseTo(80 / 127)
    await turn(71, 0, 1, 127)
    expect(pot).toMatchObject({ heat: 80 / 127, wet: 1 })
    expect(remarks.slice(1)).toEqual(['このつまみは「熱」です', 'このつまみは「濡れ」です'])
  })

  test.each<[string, number[]]>([
    ['one single value, however often', [100, 100, 100]],
    ['all and nothing, as a switch does', [127, 0, 127, 0]],
  ])('nothing is changed by %s, and it takes no quality away from a knob', async (_, values) => {
    const { pot, turn } = await knobs()
    const before = { ...pot }
    for (const knob of [7, 10, 11, 91, 93]) await turn(knob, ...values)
    expect(pot).toEqual(before)
    await turn(74, 60, 61)
    expect(pot.heat).toBeCloseTo(61 / 127)
  })

  test('nothing is changed by the finer half of what a knob says that is told in two halves', async () => {
    const { pot, turn } = await knobs()
    const { twist: _, ...rest } = pot
    for (const [at, fine] of [[10, 90], [11, 20], [12, 77]]) {
      await turn(1, at!)
      await turn(33, fine!)
    }
    expect(pot.twist).toBeCloseTo(12 / 127)
    expect(pot).toMatchObject(rest)
  })

  test('nothing is changed when it says that every note has a channel of its own, and how far each can be bent', async () => {
    const { pot, pass, say, turn } = await knobs()
    const before = { ...pot }
    for (const [knob, at] of [[101, 0], [100, 6], [6, 15]]) say(0xb0, knob!, at!)
    for (let channel = 1; channel < 16; channel++) for (const [knob, at] of [[101, 0], [100, 0], [6, 48], [38, 0]]) say(0xb0 + channel, knob!, at!)
    await pass(0.1)
    expect(pot).toEqual(before)
    await turn(74, 60, 61)
    expect(pot.heat).toBeCloseTo(61 / 127)
  })

  test('nothing is changed by going from one of its sounds to the next, where it says how loud each of them is', async () => {
    const { pot, pass, turn } = await knobs()
    const before = { ...pot }
    for (const loud of [100, 90, 110]) {
      await turn(7, loud)
      await pass(1.5)
    }
    expect(pot).toEqual(before)
  })
})

/** What the key does that takes something back. */
function takeBack(workshop: Workshop): void {
  closeSteps()
  workshop.undo()
}

describe('what was played or sung a moment ago', () => {
  test('goes when it is taken back, although there was no rest yet, and only that', async () => {
    const { workshop, raise, choose, pass, play, say } = openStudio()
    const pot = raise('甲')
    await choose('鍵盤で刻む')
    await play(57)
    await pass(1.5)
    const before = pot.field.slice()
    await play(60, 64)
    say(0x90, 67, 100)
    await pass(0.2)
    say(0x80, 67, 0)
    takeBack(workshop)
    expect(pot.field).toEqual(before)
    await pass(2)
    expect(pot.field).toEqual(before)
    takeBack(workshop)
    expect(isBare(pot)).toBe(true)
  })

  test('is not written on by a key that is still down, but by the next one', async () => {
    const { app, workshop, raise, choose, pass, play, say } = openStudio()
    const pot = raise('甲')
    await choose('鍵盤で刻む')
    say(0x90, 60, 100)
    await pass(0.3)
    takeBack(workshop)
    expect(app.contacts).toEqual([])
    await pass(0.3)
    say(0x80, 60, 0)
    await pass(0.3)
    expect(isBare(pot)).toBe(true)
    await play(62)
    expect(isBare(pot)).toBe(false)
    takeBack(workshop)
    expect(isBare(pot)).toBe(true)
    expect(workshop.world.vessels).toEqual([pot])
  })

  test('does not come out of the microphone after it was taken back', async () => {
    const { workshop, raise, hush, press, sing } = openStudio()
    const pot = raise('甲')
    await press('KeyU')
    await sing(0.8)
    expect(isBare(pot)).toBe(false)
    takeBack(workshop)
    expect(isBare(pot)).toBe(true)
    await hush(2)
    expect(isBare(pot)).toBe(true)
    await sing(0.8)
    expect(isBare(pot)).toBe(false)
  })

  test('takes the vessel with it that was grown for it, and the next note has one again', async () => {
    const { workshop, names, remarks, hush, press, sing } = openStudio()
    await press('KeyU')
    await sing(0.8)
    takeBack(workshop)
    expect(names()).toEqual([])
    await hush(1)
    expect(names()).toEqual([])
    await sing(0.8)
    expect(names()).toEqual(['声'])
    await press('KeyU')
    expect(names()).toEqual(['声'])
    expect(isBare(workshop.world.vessels[0]!)).toBe(false)
    expect(remarks.at(-1)).toBe('声を刻みました')
  })

  test('may be followed by the vessel itself: then the microphone is let go of, and that is said', async () => {
    const { workshop, names, raise, remarks, hush, press, sing } = openStudio()
    raise('甲')
    await press('KeyU')
    await sing(0.8)
    takeBack(workshop)
    await hush(0.1)
    while (names().length > 0) takeBack(workshop)
    await hush(0.1)
    expect(remarks.at(-1)).toBe('器がなくなりました。声を刻みました')
    await sing(0.8)
    expect(names()).toEqual([])
  })

  test('does not keep what was there before from being taken back as well', async () => {
    const { workshop, raise, names, press, sing } = openStudio()
    raise('甲')
    workshop.sink(1)
    await press('KeyU')
    await sing(0.8)
    for (const left of [[], ['甲']]) {
      takeBack(workshop)
      expect(names()).toEqual(left)
    }
  })
})

test('a knob that never stands still does not make one single step of a whole evening', async () => {
  const { workshop, raise, choose, pass, say } = openStudio()
  const pot = raise('甲')
  await choose('鍵盤で刻む')
  for (let i = 0; i < 400; i++) {
    say(0xb0, 1, 40 + (i % 2) + Math.floor(i / 10))
    await pass(0.05)
  }
  let steps = 0
  closeSteps()
  while (pot.twist !== 0 && workshop.undo()) steps++
  expect(steps).toBeGreaterThan(1)
  expect(steps).toBeLessThan(5)
})

test('pulling out one keyboard lifts the keys that are down on it, and none of another one', async () => {
  const { app, raise, choose, pass, sayOn } = openStudio()
  access.inputs.set('2', inputOf('乙の鍵盤'))
  raise('甲')
  await choose('鍵盤で刻む')
  sayOn('1', 0x90, 60, 100)
  sayOn('2', 0x90, 67, 100)
  await pass(0.1)
  const [, other] = app.contacts
  access.inputs.get('1')!.state = 'disconnected'
  access.onstatechange!()
  await pass(0.1)
  expect(app.contacts).toEqual([other])
  sayOn('2', 0x80, 67, 0)
  expect(app.contacts).toEqual([])
})

describe('when something fails once while it is being written, as a picture that cannot be drawn', () => {
  function brittle() {
    const studio = openStudio()
    let fails = true
    studio.workshop.subscribe(({ kind }) => {
      if (kind !== 'field' || !fails) return
      fails = false
      throw new Error('描けない')
    })
    return { ...studio, pot: studio.raise('甲') }
  }

  test('what is played can be taken back after the next rest all the same', async () => {
    const { workshop, pot, choose, pass, play, say } = brittle()
    await choose('鍵盤で刻む')
    say(0x90, 60, 100)
    await expect(pass(0.2)).rejects.toThrow('描けない')
    say(0x80, 60, 0)
    await play(62)
    await pass(1.5)
    expect(isBare(pot)).toBe(false)
    expect(workshop.undo()).toBe(true)
    expect(isBare(pot)).toBe(true)
  })

  test('so can what is sung', async () => {
    const { workshop, pot, hush, press, sing } = brittle()
    await press('KeyU')
    await expect(sing(0.5)).rejects.toThrow('描けない')
    await sing(0.5)
    await hush(2)
    expect(isBare(pot)).toBe(false)
    expect(workshop.undo()).toBe(true)
    expect(isBare(pot)).toBe(true)
  })
})

test('a key that is down while another piece is opened writes nothing there, and what is done there can be taken back', async () => {
  const { workshop, raise, choose, pass, play, say } = openStudio()
  raise('甲')
  await choose('鍵盤で刻む')
  say(0x90, 60, 100)
  await pass(0.2)
  const other = createWorkshop(emptyWorld(8))
  other.kindle(other.raise(0, 0, 0)!.id, true)
  workshop.load(other.world)
  await pass(0.3)
  say(0x80, 60, 0)
  await pass(0.3)
  const pot = workshop.world.vessels[0]!
  expect(isBare(pot)).toBe(true)
  await play(62)
  expect(isBare(pot)).toBe(false)
  takeBack(workshop)
  expect(isBare(pot)).toBe(true)
})
