import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Vessel, Workshop } from '../../src/core/contract.ts'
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
