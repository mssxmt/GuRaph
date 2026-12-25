import { afterEach, describe, expect, test, vi } from 'vitest'
import type { App } from '../../src/app/app.ts'
import { filmSize, startRecording } from '../../src/kiln/record.ts'

describe('the size of a recorded performance', () => {
  test('is that of the picture on an ordinary screen', () => {
    expect(filmSize(1440, 900)).toEqual([1440, 900])
  })
  test('stays within what an encoder takes on a very large one, in the same shape', () => {
    expect(filmSize(5120, 2880)).toEqual([2560, 1440])
    expect(filmSize(1620, 5120)).toEqual([810, 2560])
  })
  test('has whole pairs of lines', () => {
    const [width, height] = filmSize(1365, 767)
    expect(width % 2).toBe(0)
    expect(height % 2).toBe(0)
  })
})

describe('a recorded performance', () => {
  afterEach(() => void vi.unstubAllGlobals())

  test('is handed over, whatever goes wrong in putting things away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stopped: string[] = []
    const track = (kind: string) => ({ stop: () => void stopped.push(kind) })
    vi.stubGlobal('MediaStream', class {
      getTracks: () => unknown[]
      constructor(tracks: unknown[]) {
        this.getTracks = () => tracks
      }
    })
    vi.stubGlobal('MediaRecorder', class extends EventTarget {
      static isTypeSupported = () => true
      state = 'inactive'
      ondataavailable: ((event: { data: Blob }) => void) | null = null
      start(): void {
        this.state = 'recording'
      }
      stop(): void {
        this.state = 'inactive'
        this.ondataavailable!({ data: new Blob(['film']) })
        this.dispatchEvent(new Event('stop'))
      }
    })
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => ({}), captureStream: () => ({ getVideoTracks: () => [track('picture')] }) }),
    })
    const output = {
      context: {
        createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [track('sound')] } }),
        createConstantSource: () => ({ offset: {}, connect: () => {}, start: () => {}, stop: () => {} }),
      },
      connect: () => {},
      disconnect: () => {
        throw new DOMException('the given destination is not connected', 'InvalidAccessError')
      },
    }
    const app = { sound: { start: async () => {}, output }, canvas: { width: 1200, height: 800 }, onFrame: () => () => {} } as unknown as App

    const recording = await startRecording(app, null)
    const { film, ending } = await recording.stop()
    expect(await film.text()).toBe('film')
    expect(ending).toBe('.mp4')
    expect(stopped).toEqual(['picture', 'sound'])
  })
})
