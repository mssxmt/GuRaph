import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { createSoundHost } from '../../src/audio/host.ts'
import type { SoundHost } from '../../src/core/contract.ts'
import { createWorkshop } from '../../src/core/workshop.ts'

const RATE = 48000
const QUANTUM = 128

interface Port {
  onmessage: ((event: { data: unknown }) => void) | null
  postMessage(data: unknown): void
}

/** The two ends of a wire. What goes in on one side is there at once on the other. */
function wire(): [Port, Port] {
  const end = (other: () => Port): Port => ({ onmessage: null, postMessage: (data) => other().onmessage?.({ data: structuredClone(data) }) })
  const a: Port = end(() => b)
  const b: Port = end(() => a)
  return [a, b]
}

let Processor: new () => { process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean }
let inner: Port
let clock = 0
const nodes: Loudspeaker[] = []

/** Something that sound can be led into and out of. */
class Knot {
  private readonly to = new Set<unknown>()
  connect(next: unknown): void {
    this.to.add(next)
  }
  disconnect(): void {
    this.to.clear()
  }
  reaches(end: unknown): boolean {
    return [...this.to].some((next) => next === end || (next instanceof Knot && next.reaches(end)))
  }
}

/** What a browser puts around the real processor. */
class Loudspeaker extends Knot {
  readonly port: Port
  onprocessorerror: (() => void) | null = null
  peak = 0
  private readonly processor: InstanceType<typeof Processor>
  private dead = false
  constructor() {
    super()
    const [outer, own] = wire()
    this.port = outer
    inner = own
    this.processor = new Processor()
    nodes.push(this)
  }
  override disconnect(): void {
    super.disconnect()
    this.dead = true
  }
  run(seconds: number): void {
    const [left, right] = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)]
    for (let n = Math.round((seconds * RATE) / QUANTUM); n > 0 && !this.dead; n--) {
      try {
        this.processor.process([], [[left, right]])
      } catch {
        this.dead = true
        this.onprocessorerror?.()
        return
      }
      for (const x of left) this.peak = Math.max(this.peak, Math.abs(x))
      clock += QUANTUM / RATE
      vi.stubGlobal('currentTime', clock)
    }
  }
  /** Nothing the page sends can do this. It stands for a mistake that nobody has found yet. */
  wreck(id: number): void {
    const wheel = { beats: 4, speed: 1, offset: 0, lean: 0, twist: 0, burn: 0, kindled: true }
    this.port.postMessage([{ kind: 'pot', id, spec: { wheel, body: 0, gains: null } }])
    this.run(0.1)
    if (!this.dead) throw new Error('it did not break')
  }
}

class Context {
  state = 'running'
  sampleRate = RATE
  destination = {}
  audioWorklet = { addModule: async () => {} }
  get currentTime(): number {
    return clock
  }
  getOutputTimestamp = () => ({ contextTime: clock, performanceTime: performance.now() })
  createGain = () => new Knot()
  resume = async (): Promise<void> => {}
  close = async (): Promise<void> => void (this.state = 'closed')
}

beforeAll(async () => {
  vi.stubGlobal('sampleRate', RATE)
  vi.stubGlobal('currentTime', 0)
  vi.stubGlobal('AudioWorkletProcessor', class { port = inner })
  vi.stubGlobal('registerProcessor', (_: string, p: typeof Processor) => void (Processor = p))
  vi.stubGlobal('AudioWorkletNode', Loudspeaker)
  vi.stubGlobal('AudioContext', Context)
  await import('../../src/audio/worklet.ts')
})

beforeEach(() => {
  nodes.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** One vessel of four beats at 120 bpm, after three seconds: the second beat of its second turn has just ended. */
async function playing(): Promise<{ host: SoundHost; id: number }> {
  const workshop = createWorkshop()
  workshop.setTempo(120)
  const { id } = workshop.raise(0, 0, 0)!
  workshop.setBeats(id, 4)
  workshop.setBurn(id, 0)
  for (const u of [0, 0.25, 0.5, 0.75]) workshop.lay(id, 0, { u, v: 0.5 }, { u: u + 0.05, v: 0.5 })
  workshop.kindle(id, true)
  const host = createSoundHost()
  host.attach(workshop)
  await host.start()
  host.play()
  nodes[0]!.run(3)
  expect(host.runtime().beat).toBeCloseTo(6, 1)
  return { host, id }
}

describe('when a mistake on the audio thread silences the processor', () => {
  test('another one takes over in the same beat, with the same vessels burning', async () => {
    const { host, id } = await playing()
    nodes[0]!.wreck(id)
    expect(nodes).toHaveLength(2)

    nodes[1]!.run(0.5)
    const { beat, vessels } = host.runtime()
    expect(beat).toBeCloseTo(7, 1)
    expect(vessels.get(id)).toMatchObject({ burning: true })
    expect(vessels.get(id)!.phase % 1).toBeCloseTo(0.75, 1)
    expect(nodes[1]!.peak).toBeGreaterThan(0.01)
  })

  test('and the next one breaks as well, the wheels go on in silence until somebody touches something', async () => {
    const { host, id } = await playing()
    nodes[0]!.wreck(id)
    nodes[1]!.wreck(id)
    expect(nodes).toHaveLength(2)
    expect(host.running).toBe(false)

    const { beat } = host.runtime()
    expect(beat).toBeCloseTo(6, 0)
    await new Promise((done) => setTimeout(done, 80))
    expect(host.runtime().beat).toBeGreaterThan(beat)

    await host.start()
    nodes[2]!.run(0.5)
    expect(host.running).toBe(true)
    expect(host.runtime().vessels.get(id)).toMatchObject({ burning: true })
    expect(nodes[2]!.peak).toBeGreaterThan(0.01)
  })

  test('whoever is recording goes on hearing all that come after it', async () => {
    const { host, id } = await playing()
    const tape = new Knot()
    host.output!.connect(tape as unknown as AudioNode)
    expect(nodes[0]!.reaches(tape)).toBe(true)
    nodes[0]!.wreck(id)
    expect(nodes[1]!.reaches(tape)).toBe(true)
    nodes[1]!.wreck(id)
    await host.start()
    expect(nodes[2]!.reaches(tape)).toBe(true)
  })
})
