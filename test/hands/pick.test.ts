import { describe, expect, test } from 'vitest'
import type { Camera, Link, Vessel } from '../../src/core/contract.ts'
import { bareVessel } from '../../src/core/fixture.ts'
import { HOVER, columnAt, wheelRadius } from '../../src/core/geometry.ts'
import { turnDelta } from '../../src/core/math.ts'
import { type Lens, createLens } from '../../src/hands/lens.ts'
import { type Hit, type Scene, pick, trackWall } from '../../src/hands/pick.ts'
import { type Pose, combPoint, linkCurve, mouthOf, stanceOf, wallOf } from '../../src/hands/stance.ts'

const W = 1600
const H = 1000
const looking = (over: Partial<Camera> = {}): Camera => ({ target: [0, 0.9, 0], yaw: 0, pitch: 0.06, distance: 7.5, fov: 0.1, ...over })

interface Setup {
  camera?: Partial<Camera>
  phase?: number
  pose?: Pose
  links?: Link[]
}
function stage(vessels: Vessel[], { camera, phase = 0, pose, links = [] }: Setup = {}): { lens: Lens; scene: Scene } {
  const runtime = {
    phase, rate: 0.4, burning: false, glow: 0, turnsLeft: NaN, cooling: 0, level: 0, low: 0, mid: 0, high: 0,
    gust: { heat: 0, twist: 0, girth: 0, speed: 0 },
  }
  return {
    lens: createLens(looking(camera), W, H),
    scene: { stances: vessels.map((v) => stanceOf(v, runtime, pose)), links },
  }
}
const at = (lens: Lens, scene: Scene, p: readonly [number, number, number], dx = 0, dy = 0): Hit => {
  const s = lens.spot([...p])
  return pick(lens, scene, s.x + dx, s.y + dy)
}
const vesselHit = (hit: Hit): Extract<Hit, { kind: 'vessel' }> => {
  if (hit.kind !== 'vessel') throw new Error(`expected a vessel, got ${JSON.stringify(hit)}`)
  return hit
}

describe('器の壁を指す', () => {
  test('胴の一点を指すと、その世界角・高さ・列が返る', () => {
    const jar = bareVessel(1, '薄氷', 0.3, -0.2, 0)
    jar.twist = 0.3
    const { lens, scene } = stage([jar], { phase: 2.37 })
    for (const [angle, v] of [[0, 0.5], [0.08, 0.3], [0.93, 0.7], [0.05, 0.8]] as const) {
      const hit = vesselHit(at(lens, scene, wallOf(scene.stances[0]!, angle, v)))
      expect(hit.zone).toBe('body')
      expect(hit.edge).toBe(0)
      expect(Math.abs(turnDelta(hit.angle, angle))).toBeLessThan(0.002)
      expect(hit.v).toBeCloseTo(v, 2)
      expect(Math.abs(turnDelta(hit.u, columnAt(angle, v, jar.twist, 2.37)))).toBeLessThan(0.003)
    }
  })

  test('芯ずれ・持ち上げ・しなりで動いた器も、見えている場所で当たる', () => {
    const jar = bareVessel(1, '薄氷', 0, 0, 0)
    jar.lean = 1
    const { lens, scene } = stage([jar], { phase: 0.25, pose: { lift: 0.8, bendX: 0.3, bendZ: 0, squash: 0.1 } })
    const hit = vesselHit(at(lens, scene, wallOf(scene.stances[0]!, 0.02, 0.6)))
    expect(hit.v).toBeCloseTo(0.6, 2)
    expect(Math.abs(turnDelta(hit.angle, 0.02))).toBeLessThan(0.004)
  })

  test('壁の下の方は足、口縁の線のそばは縁、上から覗いた内側は口になる', () => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)])
    const s = scene.stances[0]!
    expect(vesselHit(at(lens, scene, wallOf(s, 0, 0.06))).zone).toBe('foot')
    expect(vesselHit(at(lens, scene, wallOf(s, 0, 1))).zone).toBe('rim')
    expect(vesselHit(at(lens, scene, wallOf(s, 0, 1), 0, 10)).zone).toBe('rim')
    expect(vesselHit(at(lens, scene, wallOf(s, 0.5, 1), 0, -10)).zone).toBe('rim')
    expect(vesselHit(at(lens, scene, mouthOf(s))).zone).toBe('mouth')
  })

  test('左右の輪郭のきわは形を変える取っ手になり、少し外側でもつかめる', () => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)])
    const s = scene.stances[0]!
    // The silhouette of a round thing seen in perspective lies a little in front of ±90°.
    const right = wallOf(s, 0.228, 0.45)
    const left = wallOf(s, 0.772, 0.45)
    expect(vesselHit(at(lens, scene, right, -4)).edge).toBe(1)
    expect(vesselHit(at(lens, scene, left, 4)).edge).toBe(-1)
    expect(vesselHit(at(lens, scene, right, 7)).edge).toBe(1)
    expect(vesselHit(at(lens, scene, left, -7)).edge).toBe(-1)
    expect(vesselHit(at(lens, scene, wallOf(s, 0, 0.45))).edge).toBe(0)
  })

  test('器の中へ寄ると、内側の壁に触れる', () => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)], { camera: { target: [0, 1, 0], pitch: 0.01, distance: 0.2 } })
    const hit = vesselHit(pick(lens, scene, W / 2, H / 2))
    expect(hit.zone).toBe('body')
    expect(Math.abs(turnDelta(hit.angle, 0.5))).toBeLessThan(0.01)
  })
})

describe('小さく映った器', () => {
  test.each([[18, 0.06], [30, 0.06], [18, 0.02], [30, 0.12]])('距離 %d・見下ろし %d 周でも、口と縁を別々に狙える', (distance, pitch) => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)], { camera: { distance, pitch } })
    const top = lens.spot(mouthOf(scene.stances[0]!))
    const seen = { mouth: 0, rim: 0, body: 0 }
    for (let y = top.y - 40; y < top.y + 60; y++) {
      const hit = pick(lens, scene, top.x, y)
      if (hit.kind === 'vessel' && hit.zone !== 'foot') seen[hit.zone]++
    }
    expect(seen.mouth).toBeGreaterThanOrEqual(10)
    expect(seen.rim).toBeGreaterThanOrEqual(8)
    expect(seen.body).toBeGreaterThanOrEqual(8)
  })
})

describe('器のまわり', () => {
  test('円盤の内側は足、外周の目盛りはろくろになる', () => {
    const jar = bareVessel(1, '薄氷', 0, 0, 0)
    jar.beats = 9
    const { lens, scene } = stage([jar])
    const r = wheelRadius(9)
    expect(vesselHit(at(lens, scene, [0, 0, r - 0.25])).zone).toBe('foot')
    const hit = at(lens, scene, [Math.sin(0.3) * r, 0, Math.cos(0.3) * r])
    expect(hit).toMatchObject({ kind: 'wheel', id: 1 })
    if (hit.kind === 'wheel') expect(hit.radius).toBeCloseTo(r, 1)
  })

  test('左に立つ櫛の背と、そこから伸びる歯に触れると、高さが返る', () => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)])
    const s = scene.stances[0]!
    const spine = at(lens, scene, combPoint(s.vessel, HOVER + 1.2))
    expect(spine).toMatchObject({ kind: 'comb', id: 1 })
    if (spine.kind === 'comb') expect(spine.v).toBeCloseTo(0.6, 1)
    const tip = lens.spot(wallOf(s, 0.75, 0.8))
    const back = lens.spot(combPoint(s.vessel, HOVER + 1.6))
    expect(pick(lens, scene, (tip.x + back.x) / 2, (tip.y + back.y) / 2)).toMatchObject({ kind: 'comb', id: 1 })
  })

  test('手前の器が奥の器を隠す', () => {
    const near = bareVessel(1, '手前', 0, 2, 0)
    const far = bareVessel(2, '奥', 0, -2, 0)
    const { lens, scene } = stage([far, near], { camera: { pitch: 0.02 } })
    expect(vesselHit(at(lens, scene, wallOf(scene.stances[0]!, 0, 0.5))).id).toBe(1)
  })

  test('何もない床は座標が、地平線より上は空が返る', () => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)], { camera: { pitch: 0.03 } })
    const hit = at(lens, scene, [2.5, 0, 1])
    expect(hit.kind).toBe('ground')
    if (hit.kind === 'ground') {
      expect(hit.x).toBeCloseTo(2.5, 3)
      expect(hit.z).toBeCloseTo(1, 3)
    }
    expect(pick(lens, scene, 100, 5).kind).toBe('sky')
  })
})

describe('縁', () => {
  const pair = (): Vessel[] => [bareVessel(1, '薄氷', -1.8, 0, 0), bareVessel(2, '遠雷', 1.8, 0, 3)]
  const link = (over: Partial<Link>): Link => ({ id: 7, kind: 'fire', from: 1, to: 2, amount: 1, beats: 4, path: [], zone: 'foot', ...over })

  test('火の道の上を指すと、どの縁のどのあたりかが返る', () => {
    const { lens, scene } = stage(pair(), { links: [link({ path: [-0.78, 0.2, 0, 1.4, 0.78, 0.2] })] })
    const hit = at(lens, scene, [0, 0, 1.4], 0, 4)
    expect(hit).toMatchObject({ kind: 'link', id: 7 })
    if (hit.kind === 'link') expect(hit.t).toBeCloseTo(0.5, 1)
  })

  test.each(['water', 'wind'] as const)('宙を渡る弧にも触れられる: %s', (kind) => {
    const edge = link({ kind, zone: 'body' })
    const { lens, scene } = stage(pair(), { links: [edge] })
    const curve = linkCurve(edge, scene.stances[0]!, scene.stances[1]!)
    expect(at(lens, scene, curve[14]!, 0, 3)).toMatchObject({ kind: 'link', id: 7 })
  })
})

describe('つかんだまま指が外れても', () => {
  test('壁の座標は飛ばずに続き、輪郭からどれだけ離れたかがわかる', () => {
    const { lens, scene } = stage([bareVessel(1, '薄氷', 0, 0, 0)])
    const s = scene.stances[0]!
    const start = lens.spot(wallOf(s, 0, 0.5))
    let last = trackWall(lens, s, start.x, start.y)
    for (let x = start.x; x < start.x + 420; x += 4) {
      const now = trackWall(lens, s, x, start.y)
      // Up to the silhouette the angle speeds up like an arcsine; it must never jump.
      expect(Math.abs(turnDelta(last.angle, now.angle))).toBeLessThan(0.05)
      expect(Math.abs(now.v - last.v)).toBeLessThan(0.05)
      last = now
    }
    expect(last.over).toBeGreaterThan(150)
    expect(last.side).toBe(1)
    const above = trackWall(lens, s, start.x, 5)
    expect(above.v).toBe(1)
    expect(Math.abs(turnDelta(above.angle, 0))).toBeLessThan(0.05)
  })
})
