import type { ClayId, Vessel, World } from '../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld, ring } from '../src/core/fixture.ts'
import { teethOf } from '../src/core/pitch.ts'

/** Small worlds that isolate one thing at a time, so that it can be measured. */
const alone = (clay: ClayId, draw: (v: Vessel, tooth: (k: number) => number) => void, over: Partial<World> = {}): World => {
  const world: World = { ...fixtureWorld(), links: [], vessels: [], space: 0, ...over }
  const vessel = bareVessel(1, '試', 0, 0, clay)
  vessel.profile = new Float32Array(vessel.profile.length).fill(0.6)
  vessel.heat = 0
  vessel.wet = 0
  const teeth = teethOf(vessel, world)
  draw(vessel, (k) => teeth.v[k]!)
  world.vessels = [vessel]
  return world
}
/** Single notes from low to high, half a beat apart, then a held tone and a chord. */
const phrase = (clay: ClayId) => (v: Vessel, tooth: (k: number) => number): void => {
  v.beats = 16
  ;[2, 6, 10, 14, 18, 22, 26, 30].forEach((k, i) => dab(v.field, clay, i / 16, tooth(k), 0.9, 0.03))
  for (let i = 0; i < 130; i++) dab(v.field, clay, (8.2 + i * 0.03) / 16, tooth(12), 0.75, 0.02)
  for (const k of [7, 11, 14, 17]) dab(v.field, clay, 13 / 16, tooth(k), 0.8, 0.12)
}

export const STUDIES: Record<string, () => World> = {
  fixture: fixtureWorld,
  glass: () => alone(0, phrase(0)),
  jade: () => alone(1, phrase(1)),
  copper: () => alone(2, phrase(2)),
  obsidian: () => alone(3, (v) => {
    v.beats = 8
    ;[0.02, 0.1, 0.22, 0.32, 0.42, 0.52, 0.62, 0.72, 0.82, 0.92].forEach((h, i) => {
      dab(v.field, 3, (i * 0.4) / 8, h, 0.95, 0.02, 1.6)
      dab(v.field, 3, (4 + i * 0.4) / 8, h, 0.6, 0.06, 1.6)
    })
  }),
  smoke: () => alone(4, (v, t) => {
    v.beats = 16
    ;[0.15, 0.4, 0.7, 1].forEach((a, i) => {
      for (let j = 0; j < 100; j++) dab(v.field, 4, (i * 4 + j * 0.03) / 16, t(8 + i * 5), a, 0.02)
    })
  }),
  volt: () => alone(5, (v, t) => {
    v.beats = 8
    for (let i = 0; i < 24; i++) dab(v.field, 5, (i / 4) / 8, t(4 + ((i * 7) % 26)), 0.4 + 0.6 * ((i * 0.382) % 1), 0.008)
    for (let i = 0; i < 60; i++) dab(v.field, 5, (6 + i * 0.03) / 8, t(10 + (i % 12)), 0.9, 0.003)
  }),
  room: () => {
    const w = alone(0, (v, t) => [0, 0.5].forEach((u, i) => dab(v.field, 3, u, t(16 + i * 6), 0.9, 0.01)), { space: 0.8 })
    w.vessels[0]!.beats = 32
    w.vessels[0]!.wet = 0.8
    return w
  },
  heat: () => alone(2, (v, t) => {
    v.heat = 0.6
    v.beats = 8
    ;[2, 9, 16, 23].forEach((k, i) => dab(v.field, i % 2 ? 0 : 2, i / 4, t(k), 0.9, 0.12))
  }),
  burnt: () => {
    const w = STUDIES.heat!()
    w.vessels[0]!.heat = 1
    return w
  },
  water: () => {
    const w = fixtureWorld()
    const [jar, drum] = [w.vessels[0]!, w.vessels[1]!]
    jar.kindled = false
    w.vessels = [jar, drum]
    w.links = [{ id: 1, kind: 'water', from: 2, to: 1, amount: 1, beats: 0, path: [], zone: 'mouth' }]
    return w
  },
  whir: () => alone(1, (v, t) => {
    v.speed = 160
    ;[8, 15].forEach((k) => ring(v.field, 1, t(k), 0.7))
    for (let i = 0; i < 7; i++) dab(v.field, 3, i / 7, t(12), 0.4 + 0.08 * i, 0.05)
  }),
  crowd: () => {
    const w = fixtureWorld()
    const all: Vessel[] = []
    for (let i = 0; i < 8; i++) {
      const v = bareVessel(i + 1, `群${i}`, (i % 4) * 2 - 3, -Math.floor(i / 4) * 3, (i % 6) as ClayId)
      const t = teethOf(v, w)
      v.beats = [4, 8, 3, 6, 5, 16, 7, 4][i]!
      v.wet = 0.5
      v.heat = 0.3
      for (let k = 0; k < t.n; k += 1)
        for (let j = 0; j < 6; j++) dab(v.field, (i + (k % 3)) % 6, ((k * 0.618 + j / 6) % 1), t.v[k]!, 0.7, 0.05)
      for (const k of [6, 9, 12]) ring(v.field, 1, t.v[k]!, 0.6)
      all.push(v)
    }
    w.vessels = all
    w.links = []
    return w
  },
}
