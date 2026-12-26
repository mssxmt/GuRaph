import { describe, expect, test } from 'vitest'
import { Stage } from '../../src/audio/stage.ts'
import { stillRuntime } from '../../src/audio/snapshot.ts'
import type { Camera, Runtime, World } from '../../src/core/contract.ts'
import { bareVessel, fixtureWorld } from '../../src/core/fixture.ts'
import { HOVER, eyeOf, radiusAt } from '../../src/core/geometry.ts'
import { TAU, type Vec3, clamp, cross, dot, normalize, sub } from '../../src/core/math.ts'
import { type Shot, createDirector } from '../../src/hands/director.ts'
import { HOME } from '../../src/hands/rig.ts'
import { calm } from '../../src/pieces/calm.ts'
import { glow } from '../../src/pieces/glow.ts'
import { hail } from '../../src/pieces/hail.ts'
import { tides } from '../../src/pieces/tides.ts'
import { FAR } from '../../src/view/shaders/common.ts'

const WIDE = 16 / 9
const TALL = 9 / 16

interface Moment {
  time: number
  beat: number
  camera: Camera
  shot: Shot
  /** Seconds since the shot was called. */
  age: number
  /** The vessel it is in, or on its way into or out of. */
  within: number | null
  runtime: Runtime
}

/** Performs a piece without a sound and films it. `press` is how far the wind pushes a vessel's belly in at that moment. */
function* film(world: World, seconds: number, aspect = WIDE, fps = 30, touched?: () => number | null, press = (_id: number, _beat: number): number => 0): Generator<Moment> {
  const stage = new Stage()
  stage.bpm = world.bpm
  stage.seed = world.seed
  for (const v of world.vessels) stage.set(v.id, v)
  for (const l of world.links) stage.link(l)
  stage.play()
  const director = createDirector({ world, aspect: () => aspect, start: HOME, touched })
  const runtime = stillRuntime()
  const rest = { rate: 0, glow: 0, turnsLeft: NaN, cooling: 0, low: 0, mid: 0, high: 0, gust: { heat: 0, twist: 0, girth: 0, speed: 0 } }
  let shot: Shot | null = null
  let since = 0
  let left: number | null = null
  for (let k = 0; k < seconds * fps; k++) {
    // The audio thread does it in blocks; the fire then falls on the same beat whatever the picture rate.
    for (let i = 0; i < 12; i++) stage.advance(1 / fps / 12)
    runtime.beat = stage.beat
    runtime.time = k / fps
    runtime.playing = stage.playing
    for (const w of stage.wheels)
      runtime.vessels.set(w.id, { ...rest, gust: { ...rest.gust, girth: press(w.id, stage.beat) }, phase: w.turns, burning: w.burning, level: w.burning ? 0.4 : 0 })
    const camera = structuredClone(director.step(1 / fps, runtime))
    if (director.shot !== shot) {
      left = shot?.kind === 'within' ? shot.focus : null
      shot = director.shot
      since = k / fps
    }
    const age = k / fps - since
    yield { time: k / fps, beat: stage.beat, camera, shot, age, within: shot.kind === 'within' ? shot.focus : age < shot.glide ? left : null, runtime }
  }
}

const crowd = (): World => ({
  ...fixtureWorld(), bpm: 140,
  vessels: Array.from({ length: 12 }, (_, i) => ({ ...bareVessel(i + 1, `${i}`, (i % 4) * 2.6 - 3.9, 3 - Math.floor(i / 4) * 3, 3), height: 1 + (i % 3) * 0.6, kindled: i % 2 === 0, burn: i % 4 === 0 ? 0 : 2 + (i % 3) })),
  links: [],
})
const PIECES = { calm, tides, hail, glow, crowd } as const

/** Somebody tall behind a fence of others half as high. */
const fenced = (): World => ({
  ...fixtureWorld(), bpm: 70, links: [],
  vessels: [
    { ...bareVessel(1, '中', 0, 0, 2), height: 2.2, kindled: true, burn: 0 },
    ...Array.from({ length: 6 }, (_, i) => ({ ...bareVessel(i + 2, `${i}`, 2.3 * Math.cos((i * TAU) / 6), 2.3 * Math.sin((i * TAU) / 6), 2), height: 1.2 })),
  ],
})

/** Where a point lands in the picture, -1 … 1 from edge to edge. Null behind the camera. */
function lands(c: Camera, aspect: number, p: Vec3): [number, number] | null {
  const eye = eyeOf(c)
  const forward = normalize(sub(c.target, eye))
  const right = normalize(cross(forward, [0, 1, 0]))
  const d = sub(p, eye)
  const depth = dot(d, forward)
  if (depth <= 0.02) return null
  const h = depth * Math.tan((c.fov * TAU) / 2)
  return [dot(d, right) / (h * aspect), dot(d, cross(right, forward)) / h]
}

describe('the director', () => {
  test('begins with what is on the screen', () => {
    const [first] = film(hail(), 1)
    eyeOf(first!.camera).forEach((x, i) => expect(x).toBeCloseTo(eyeOf(HOME)[i]!, 1))
  })

  test('stands neither in a vessel it is not visiting nor under the floor', () => {
    for (const [name, make] of Object.entries(PIECES))
      for (const aspect of [WIDE, TALL]) {
        const world = make()
        for (const { time, camera, shot, within } of film(world, 150, aspect, 15)) {
          const [x, y, z] = eyeOf(camera)
          if (!(y > 0.08)) throw new Error(`${name}: under the floor at ${time.toFixed(1)} s in ${shot.kind}`)
          for (const v of world.vessels) {
            if (v.id === within || y > v.height + 0.05) continue
            const gap = Math.hypot(x - v.x, z - v.z) - radiusAt(v.profile, Math.min(1, y / v.height))
            if (gap < 0.05) throw new Error(`${name}: inside ${v.name} at ${time.toFixed(1)} s in ${shot.kind}`)
          }
        }
      }
  })

  test('visits a vessel through its mouth, and there keeps off its wall', () => {
    let visits = 0
    for (const [name, make] of Object.entries(PIECES))
      for (const aspect of [WIDE, TALL]) {
        const world = make()
        let before: Moment | null = null
        for (const m of film(world, 240, aspect, 30)) {
          const v = world.vessels.find((w) => w.id === m.within)
          const [x, y, z] = eyeOf(m.camera)
          if (m.shot.kind === 'within' && m.shot !== before?.shot) visits++
          if (v) {
            const isIn = (e: Vec3): boolean => e[1] < HOVER + v.height && Math.hypot(e[0] - v.x, e[2] - v.z) < radiusAt(v.profile, clamp((e[1] - HOVER) / v.height, 0, 1))
            const at = `${name} ${v.name} at ${m.time.toFixed(1)} s in ${m.shot.kind}`
            if (m.shot.kind === 'within' && m.age >= m.shot.glide) {
              const gap = radiusAt(v.profile, clamp((y - HOVER) / v.height, 0, 1)) - Math.hypot(x - v.x, z - v.z)
              if (!isIn([x, y, z]) || gap < 0.05) throw new Error(`not inside ${at}`)
            }
            // Nobody walks through a wall: whoever changes sides does so above or at the lip.
            if (before && before.within === v.id && isIn(eyeOf(before.camera)) !== isIn([x, y, z]) && Math.min(y, eyeOf(before.camera)[1]) < HOVER + v.height - 0.12) throw new Error(`through the wall of ${at}`)
          }
          before = m
        }
      }
    expect(visits).toBeGreaterThan(6)
  })

  test('is not left outside when the wind presses the belly in with every beat', () => {
    const world = hail()
    // FLOOR is what the kick blows at.
    const blown = world.vessels.find((v) => v.name === 'FLOOR')!
    const gust = (id: number, beat: number): number => (id === blown.id ? -0.64 * Math.exp(-3 * (beat % 1)) : 0)
    let inside = 0
    for (const { camera, shot, age, beat } of film(world, 240, WIDE, 30, undefined, gust)) {
      if (shot.kind !== 'within' || shot.focus !== blown.id || age < shot.glide) continue
      inside++
      const [x, y, z] = eyeOf(camera)
      const v = (y - HOVER) / blown.height
      const wall = radiusAt(blown.profile, v) * (1 + gust(blown.id, beat) * Math.sin(v * Math.PI))
      expect(Math.hypot(x - blown.x, z - blown.z)).toBeLessThan(wall - 0.05)
      // From the bottom, up through what closes and opens.
      expect(camera.pitch).toBeLessThan(-0.09)
    }
    expect(inside).toBeGreaterThan(60)
  })

  test('never steps back so far that the vessels drop out of the drawing', () => {
    for (const [name, make] of Object.entries(PIECES))
      for (const aspect of [WIDE, 1, TALL]) {
        const world = make()
        let most = 0
        for (const { camera } of film(world, 200, aspect, 5)) {
          const [x, y, z] = eyeOf(camera)
          for (const v of world.vessels) most = Math.max(most, Math.hypot(x - v.x, y, z - v.z))
        }
        expect(most, `${name} ${aspect.toFixed(2)}`).toBeLessThan(FAR - 25)
      }
  })

  test('keeps whoever it is about in the picture', () => {
    for (const make of [tides, hail, glow, crowd])
      for (const aspect of [WIDE, TALL]) {
        const world = make()
        let about = 0
        for (const { camera, shot, age, time } of film(world, 120, aspect, 15)) {
          const v = world.vessels.find((w) => w.id === shot.focus)
          if (!v || age < shot.glide) continue
          about++
          const at = lands(camera, aspect, [v.x, v.height * 0.5, v.z])
          // Close to the comb the vessel itself may leave to the side, but not by more than its own half.
          const room = shot.kind === 'comb' || shot.kind === 'wall' ? 2.2 : 1
          if (!at || Math.abs(at[0]) > room || Math.abs(at[1]) > room) throw new Error(`${v.name} is out of the picture at ${time.toFixed(1)} s in ${shot.kind}`)
        }
        expect(about).toBeGreaterThan(200)
      }
  })

  test('shows most of whoever it is about, and seldom lets somebody stand in front', () => {
    /** Share of what lies in the picture that is behind somebody else. */
    const covered = ({ vessels }: World, c: Camera, aspect: number, id: number): number => {
      const v = vessels.find((w) => w.id === id)!
      const eye = eyeOf(c)
      const away = Math.hypot(v.x - eye[0], v.z - eye[2])
      let seen = 0
      let hidden = 0
      for (const up of [0.1, 0.3, 0.5, 0.7, 0.9])
        for (const across of [-0.7, 0, 0.7]) {
          const aside = (across * radiusAt(v.profile, up)) / away
          const p: Vec3 = [v.x + (v.z - eye[2]) * aside, up * v.height, v.z - (v.x - eye[0]) * aside]
          const at = lands(c, aspect, p)
          if (!at || Math.abs(at[0]) > 1 || Math.abs(at[1]) > 1) continue
          seen++
          const [dx, dy, dz] = sub(p, eye)
          const isHidden = vessels.some((w) => {
            const s = ((w.x - eye[0]) * dx + (w.z - eye[2]) * dz) / (dx * dx + dz * dz)
            if (w.id === id || s < 0 || s > 1 || eye[1] + s * dy > w.height) return false
            return Math.hypot(eye[0] + s * dx - w.x, eye[2] + s * dz - w.z) < radiusAt(w.profile, clamp((eye[1] + s * dy) / w.height, 0, 1))
          })
          if (isHidden) hidden++
        }
      return seen > 0 ? hidden / seen : 0
    }
    for (const [name, make] of Object.entries({ ...PIECES, fenced }))
      for (const aspect of [WIDE, TALL]) {
        const world = make()
        let about = 0
        let hidden = 0
        for (const { camera, shot, age } of film(world, 150, aspect, 10)) {
          if (shot.focus === null || age < shot.glide) continue
          about++
          if (covered(world, camera, aspect, shot.focus) > 0.35) hidden++
        }
        expect(hidden / about, `${name} ${aspect.toFixed(2)}`).toBeLessThan(0.03)
      }
  })

  test('cuts a hard piece, always on a beat', () => {
    let last: Moment | null = null
    let cuts = 0
    const fps = 60
    for (const m of film(hail(), 120, WIDE, fps)) {
      if (last && Math.hypot(...sub(eyeOf(m.camera), eyeOf(last.camera))) > 0.5) {
        cuts++
        const off = Math.abs(m.beat - Math.round(m.beat))
        expect(off * (60 / 148)).toBeLessThan(1.5 / fps)
      }
      last = m
    }
    expect(cuts).toBeGreaterThan(12)
    expect(cuts).toBeLessThan(80)
  })

  test('never cuts a calm one, and never moves in a hurry there', () => {
    let last: Moment | null = null
    let changes = 0
    for (const m of film(calm(), 200)) {
      if (last) {
        if (m.shot !== last.shot) changes++
        // Metres per second.
        expect(Math.hypot(...sub(eyeOf(m.camera), eyeOf(last.camera))) * 30).toBeLessThan(6)
      }
      last = m
    }
    expect(changes).toBeGreaterThan(6)
  })

  test('shows who has just caught fire', () => {
    let last: Moment | null = null
    let lit = 0
    let shown = 0
    let due: { ids: number[]; until: number } | null = null
    let burning = new Set<number>()
    for (const m of film(hail(), 200)) {
      const now = new Set([...m.runtime.vessels].filter(([, v]) => v.burning).map(([id]) => id))
      const fresh = [...now].filter((id) => !burning.has(id))
      if (fresh.length > 0 && last) {
        lit++
        due = { ids: fresh, until: m.time + 0.2 }
      }
      if (due && m.shot.focus !== null && due.ids.includes(m.shot.focus)) {
        shown++
        due = null
      } else if (due && m.time > due.until) due = null
      burning = now
      last = m
    }
    expect(lit).toBeGreaterThan(8)
    expect(shown / lit).toBeGreaterThan(0.6)
  })

  test('goes to whoever somebody has their hands on, burning or not, and stays with them longer than it would', () => {
    for (const [make, patience] of [[hail, 3], [calm, 20]] as const) {
      const world = make()
      const { id } = world.vessels.find((v) => !v.kindled) ?? world.vessels.at(-1)!
      const share = (handled: boolean): number => {
        let hand: number | null = null
        let there = NaN
        let seen = 0
        for (const { time, shot } of film(world, 100, WIDE, 15, () => hand)) {
          hand = handled && time > 20 ? id : null
          if (time <= 20 || shot.focus !== id) continue
          seen += 1 / 15 / 80
          if (Number.isNaN(there)) there = time - 20
        }
        if (handled) expect(there).toBeLessThan(patience)
        return seen
      }
      const with_ = share(true)
      expect(with_).toBeGreaterThan(0.35)
      expect(with_).toBeGreaterThan(2 * share(false))
    }
  })

  test('is not made restless by a hand that only passes', () => {
    const shots = (touched?: () => number | null): number => new Set([...film(calm(), 60, WIDE, 15, touched)].map((m) => m.shot)).size
    let k = 0
    expect(shots(() => (k++ % 15 < 5 ? 1 + (Math.floor(k / 15) % 5) : null))).toBeLessThanOrEqual(shots() + 1)
  })

  test('takes no two pictures of the same kind in a row, and uses them all in time', () => {
    const kinds: string[] = []
    let shot: Shot | null = null
    for (const m of film(hail(), 420, WIDE, 15)) {
      if (m.shot !== shot) kinds.push(m.shot.kind)
      shot = m.shot
    }
    kinds.slice(1).forEach((k, i) => expect(k).not.toBe(kinds[i]))
    expect(new Set(kinds).size).toBeGreaterThan(7)
  })

  test('does the same again with the same piece', () => {
    const path = (): number[] => [...film(hail(), 60, WIDE, 15)].map(({ camera }) => camera.yaw + camera.distance)
    expect(path()).toEqual(path())
  })

  test('has something to look at when nothing burns, and in an empty room', () => {
    const cold = hail()
    for (const v of cold.vessels) v.kindled = false
    for (const world of [cold, { ...hail(), vessels: [], links: [] }])
      for (const { camera } of film(world, 40, WIDE, 10)) expect([camera.distance, camera.yaw, camera.pitch, camera.fov, ...camera.target].every(Number.isFinite)).toBe(true)
  })

  test('is not kept by a vessel that is put where it stands', () => {
    let swallowed = 0
    for (const make of [calm, tides, glow])
      for (const when of [9, 21, 34, 47, 58]) {
        const world = make()
        let put: World['vessels'][number] | null = null
        let inside = 0
        for (const { time, camera } of film(world, when + 12, WIDE, 30)) {
          const [x, y, z] = eyeOf(camera)
          if (!put && time >= when && y < 1.7) world.vessels.push((put = { ...bareVessel(99, '壁', x, z, 1), height: 2.2 }))
          else if (put && y < HOVER + put.height && Math.hypot(x - put.x, z - put.z) < radiusAt(put.profile, (y - HOVER) / put.height)) inside += 1 / 30
        }
        if (put) swallowed++
        expect(inside, `${when} s`).toBeLessThan(0.7)
      }
    expect(swallowed).toBeGreaterThan(6)
  })

  test('goes on when a vessel it was looking at is gone', () => {
    const world = hail()
    const director = createDirector({ world, aspect: () => WIDE, start: HOME })
    const runtime = stillRuntime()
    const rest = { rate: 0, glow: 1, turnsLeft: NaN, cooling: 0, low: 0, mid: 0, high: 0, gust: { heat: 0, twist: 0, girth: 0, speed: 0 } }
    for (const v of world.vessels) runtime.vessels.set(v.id, { ...rest, phase: 0, burning: true, level: 0.4 })
    for (let k = 0; k < 3000; k++) {
      runtime.beat = (k / 30) * (148 / 60)
      director.step(1 / 30, runtime)
      const { focus } = director.shot
      if (k % 100 === 99 && focus !== null && world.vessels.length > 1) {
        world.vessels = world.vessels.filter((v) => v.id !== focus)
        runtime.vessels.delete(focus)
        director.step(1 / 30, runtime)
        expect(director.shot.focus).not.toBe(focus)
      }
    }
    expect(world.vessels.length).toBeLessThan(8)
  })
})
