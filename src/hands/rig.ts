import type { Camera } from '../core/contract.ts'
import { eyeOf } from '../core/geometry.ts'
import { TAU, type Vec3, add, clamp, dot, ease, lerp, normalize, scale, sub, turnDelta } from '../core/math.ts'
import { createLens } from './lens.ts'

/** A vessel as the camera has to make room for it: the wheel lies on the floor, the wall stands within it. */
export interface Bulk {
  x: number
  z: number
  /** Of the wheel. */
  radius: number
  girth: number
  height: number
}

export interface Rig {
  /** What is drawn. The same object for ever, so others may hold on to it. */
  readonly camera: Camera
  /** Move the contents of the picture by this many CSS pixels, along the floor. */
  pan(dx: number, dy: number): void
  /** Below 1 comes closer. The point stays where it is on the screen. */
  zoom(factor: number, about: Vec3 | null): void
  /** Turn the room with a finger that moved this many CSS pixels. */
  orbit(dx: number, dy: number): void
  /** The finger that was turning the room is gone; it coasts. */
  release(): void
  /** Turn around this point from now on, without changing the picture. */
  pivot(p: Vec3): void
  behold(things: readonly Bulk[], aspect: number): void
  glide(to: Partial<Camera>, seconds?: number): void
  wander(on: boolean): void
  resize(height: number): void
  step(dt: number): void
}

const PITCH_MIN = 0.004
const PITCH_MAX = 0.246
const DISTANCE_MIN = 0.03
const DISTANCE_MAX = 46
const FLOOR_CLEARANCE = 0.1
/** Closest the eye comes to the thing it approaches. */
const NEAREST = 0.14
const FOLLOW_RATE = 22
const FRICTION = 3.4
const TURNS_PER_PIXEL = 0.00052
/** Shares of the picture the vessels may fill. Names stand to the right of them, the tray lies below, the sky answers above. */
const ROOM = { left: 0.11, right: 0.85, top: 0.24, bottom: 0.82 } as const
const CLOSEST = 5.2

export const HOME: Readonly<Camera> = { target: [0, 0.92, 0], yaw: -0.035, pitch: 0.052, distance: 7.4, fov: 0.095 }

const copy = (c: Readonly<Camera>): Camera => ({ ...c, target: [...c.target] })

export function createRig(height: number, start: Readonly<Camera> = HOME): Rig {
  const camera = copy(start)
  const goal = copy(start)
  let viewport = height
  let coast = { yaw: 0, pitch: 0 }
  let turning = { yaw: 0, pitch: 0 }
  let held = false
  let gliding: { from: Camera; to: Camera; t: number; seconds: number } | null = null
  let wandering = false
  let wandered = 0
  let base = { pitch: goal.pitch, distance: goal.distance }

  function tidy(c: Camera): void {
    c.target[1] = clamp(c.target[1], 0, 5)
    const out = Math.hypot(c.target[0], c.target[2])
    if (out > 32) {
      c.target[0] *= 32 / out
      c.target[2] *= 32 / out
    }
    c.distance = clamp(c.distance, DISTANCE_MIN, DISTANCE_MAX)
    const lowest = Math.asin(clamp((FLOOR_CLEARANCE - c.target[1]) / c.distance, -1, 1)) / TAU
    c.pitch = clamp(c.pitch, Math.max(PITCH_MIN, lowest), PITCH_MAX)
    const eye = c.target[1] + Math.sin(c.pitch * TAU) * c.distance
    if (eye < FLOOR_CLEARANCE) c.target[1] += FLOOR_CLEARANCE - eye
  }

  /** Any touch of the camera ends a glide where it is. */
  function takeOver(): void {
    if (gliding) Object.assign(goal, copy(camera))
    gliding = null
    coast = { yaw: 0, pitch: 0 }
  }

  const rig: Rig = {
    camera,
    pan(dx, dy) {
      takeOver()
      const k = (2 * Math.tan((goal.fov * TAU) / 2) * goal.distance) / viewport
      const sin = Math.sin(goal.yaw * TAU)
      const cos = Math.cos(goal.yaw * TAU)
      // The floor is foreshortened; without a limit, a low camera would race off to the horizon.
      const depth = (dy * k) / Math.max(0.35, Math.sin(goal.pitch * TAU))
      goal.target[0] += -dx * k * cos - depth * sin
      goal.target[2] += dx * k * sin - depth * cos
      tidy(goal)
    },
    zoom(factor, about) {
      takeOver()
      const p = about ?? goal.target
      const eye = eyeOf(goal)
      const away = Math.hypot(eye[0] - p[0], eye[1] - p[1], eye[2] - p[2])
      const closest = Math.min(1, Math.max(NEAREST / Math.max(away, 1e-6), DISTANCE_MIN / goal.distance))
      const f = clamp(factor, closest, DISTANCE_MAX / goal.distance)
      goal.target = [lerp(p[0], goal.target[0], f), lerp(p[1], goal.target[1], f), lerp(p[2], goal.target[2], f)]
      goal.distance *= f
      tidy(goal)
    },
    orbit(dx, dy) {
      if (!held) takeOver()
      held = true
      const yaw = -dx * TURNS_PER_PIXEL
      const pitch = dy * TURNS_PER_PIXEL
      goal.yaw += yaw
      goal.pitch += pitch
      turning.yaw += yaw
      turning.pitch += pitch
      tidy(goal)
    },
    release() {
      held = false
    },
    pivot(p) {
      const eye = eyeOf(camera)
      const forward = normalize(sub(camera.target, eye))
      const distance = clamp(dot(sub(p, eye), forward), 0.3, DISTANCE_MAX)
      takeOver()
      camera.target = add(eye, scale(forward, distance))
      camera.distance = distance
      Object.assign(goal, copy(camera))
      tidy(goal)
    },
    behold(things, aspect) {
      if (!things.length) return rig.glide(HOME)
      const outline = things.flatMap((t) =>
        [[0, t.radius], [t.height, t.girth]].flatMap(([y, r]) =>
          Array.from({ length: 8 }, (_, i): Vec3 => [t.x + r! * Math.cos((i / 8) * TAU), y!, t.z + r! * Math.sin((i / 8) * TAU)]),
        ),
      )
      const mean = (f: (t: Bulk) => number): number => things.reduce((sum, t) => sum + f(t), 0) / things.length
      const to: Camera = { ...copy(goal), target: [mean((t) => t.x), 0.85, mean((t) => t.z)], pitch: clamp(camera.pitch, 0.055, 0.09), distance: 12 }
      // A sphere around everything would leave most of the picture empty: vessels stand side by side on a floor seen
      // at a low angle. What counts is where they come to lie in the picture, and that has no closed form.
      for (let round = 0; round < 14; round++) {
        const lens = createLens(to, aspect, 1)
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
        for (const p of outline) {
          const s = lens.spot(p)
          x0 = Math.min(x0, s.x / aspect)
          x1 = Math.max(x1, s.x / aspect)
          y0 = Math.min(y0, s.y)
          y1 = Math.max(y1, s.y)
        }
        const aside = ((x0 + x1 - ROOM.left - ROOM.right) / 2) * aspect
        const below = (y0 + y1 - ROOM.top - ROOM.bottom) / 2
        const unit = 1 / lens.scale(to.distance)
        const away: Vec3 = [-Math.sin(to.yaw * TAU), 0, -Math.cos(to.yaw * TAU)]
        to.target = add(to.target, add(scale(lens.right, aside * unit), scale(away, (-below * unit) / Math.sin(to.pitch * TAU))))
        const tight = Math.max((x1 - x0) / (ROOM.right - ROOM.left), (y1 - y0) / (ROOM.bottom - ROOM.top))
        to.distance = clamp(to.distance * tight, CLOSEST, DISTANCE_MAX)
      }
      rig.glide(to)
    },
    glide(to, seconds = 1.15) {
      const end = copy({ ...goal, ...to })
      tidy(end)
      end.yaw = camera.yaw + turnDelta(camera.yaw, end.yaw)
      gliding = { from: copy(camera), to: end, t: 0, seconds }
      coast = { yaw: 0, pitch: 0 }
      base = { pitch: end.pitch, distance: end.distance }
    },
    wander(on) {
      if (on && !wandering) {
        base = { pitch: gliding?.to.pitch ?? goal.pitch, distance: gliding?.to.distance ?? goal.distance }
        wandered = 0
      }
      wandering = on
    },
    resize(h) {
      viewport = Math.max(1, h)
    },
    step(dt) {
      if (gliding) {
        gliding.t = Math.min(1, gliding.t + dt / gliding.seconds)
        const { from, to, t } = gliding
        const k = t * t * t * (t * (t * 6 - 15) + 10)
        if (t < 1) {
          for (const i of [0, 1, 2] as const) camera.target[i] = lerp(from.target[i], to.target[i], k)
          camera.yaw = lerp(from.yaw, to.yaw, k)
          camera.pitch = lerp(from.pitch, to.pitch, k)
          camera.fov = lerp(from.fov, to.fov, k)
          camera.distance = from.distance * (to.distance / from.distance) ** k
          return
        }
        Object.assign(camera, copy(to))
        Object.assign(goal, copy(to))
        gliding = null
      }
      if (held) {
        // Speed of the hand, forgotten within a tenth of a second when it rests.
        const k = Math.exp(-18 * dt)
        const per = (1 - k) / Math.max(dt, 1e-3)
        coast.yaw = coast.yaw * k + turning.yaw * per
        coast.pitch = coast.pitch * k + turning.pitch * per
        turning = { yaw: 0, pitch: 0 }
      } else {
        const k = Math.exp(-FRICTION * dt)
        goal.yaw += (coast.yaw * (1 - k)) / FRICTION
        goal.pitch += (coast.pitch * (1 - k)) / FRICTION
        coast.yaw *= k
        coast.pitch *= k
      }
      if (wandering) {
        wandered += dt
        const rise = 1 - Math.exp(-wandered / 3)
        goal.yaw += 0.0055 * rise * dt
        goal.pitch = base.pitch + 0.022 * rise * Math.sin(wandered * 0.11)
        goal.distance = base.distance * (1 - 0.14 * rise * Math.sin(wandered * 0.073))
      }
      tidy(goal)
      for (const i of [0, 1, 2] as const) camera.target[i] = ease(camera.target[i], goal.target[i], FOLLOW_RATE, dt)
      camera.yaw = ease(camera.yaw, goal.yaw, FOLLOW_RATE, dt)
      camera.pitch = ease(camera.pitch, goal.pitch, FOLLOW_RATE, dt)
      camera.distance = ease(camera.distance, goal.distance, FOLLOW_RATE, dt)
      camera.fov = goal.fov
    },
  }
  return rig
}
