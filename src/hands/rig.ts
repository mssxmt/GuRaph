import type { Camera } from '../core/contract.ts'
import { eyeOf } from '../core/geometry.ts'
import { TAU, type Vec3, add, clamp, dot, ease, lerp, normalize, scale, sub, turnDelta } from '../core/math.ts'
import { type Chamber, WITHIN, confine, overLip, seatIn } from './chamber.ts'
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
  /**
   * Below 1 comes closer. The point stays where it is on the screen. Returns the part of the wish that could not be
   * fulfilled, 1 when nothing is left of it.
   */
  zoom(factor: number, about: Vec3 | null): number
  /** Turn the room with a finger that moved this many CSS pixels. */
  orbit(dx: number, dy: number): void
  /** The finger that was turning the room is gone; it coasts. */
  release(): void
  /** Turn around this point from now on, without changing the picture. */
  pivot(p: Vec3): void
  behold(things: readonly Bulk[], aspect: number): void
  /** Something flies as high as this: the eye goes up with it, on top of everything else it does, and back down for null. */
  heed(top: Vec3 | null): void
  glide(to: Partial<Camera>, seconds?: number): void
  /** Into a vessel, where the eye stays however it is moved, or with null out of it, to the view that was given as the way back. */
  enter(room: (() => Chamber | null) | null, back?: Readonly<Camera>): void
  readonly isGliding: boolean
  /** Somebody else has the camera, until it is touched or sent somewhere. */
  lead(by: (dt: number) => Camera): void
  readonly isLed: boolean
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
/** Seconds in which a camera that somebody else had comes back to where a hand can hold it: a low or a long view is out of its reach. */
const HANDOVER = 1.1
const FRICTION = 3.4
const TURNS_PER_PIXEL = 0.00052
/** Shares of the picture the vessels may fill. Names stand to the right of them, the tray lies below, the sky answers above. */
const ROOM = { left: 0.11, right: 0.85, top: 0.24, bottom: 0.82 } as const
const CLOSEST = 5.2
/** How far up in the picture, from its middle to its edge, something flying may get before the eye follows. */
const CEILING = 0.84
const RISE_RATE = 9
/** Seconds by which the eye trails behind something flying. Whoever says where that is should say where it will be by then. */
export const LATE = 2 / RISE_RATE

export const HOME: Readonly<Camera> = { target: [0, 0.92, 0], yaw: -0.035, pitch: 0.052, distance: 7.4, fov: 0.095 }

/** Metres from the vessel up to which the way in leads straight through the wall. From farther off others stand in between. */
const AT_THE_WALL = 1.2

const copy = (c: Readonly<Camera>): Camera => ({ ...c, target: [...c.target] })

export function createRig(height: number, start: Readonly<Camera> = HOME): Rig {
  const camera = copy(start)
  /** The camera without the rise that something flying asks for. */
  const now = copy(start)
  const goal = copy(start)
  let flying: Vec3 | null = null
  let risen = 0
  let rising = 0
  let viewport = height
  let coast = { yaw: 0, pitch: 0 }
  let turning = { yaw: 0, pitch: 0 }
  let held = false
  /** `over` is a view it passes half way, if it does not go straight. */
  let gliding: { from: Camera; to: Camera; over: Camera | null; t: number; seconds: number } | null = null
  /** On the way into a vessel or out of one. The pinch that asked for it goes on for a moment, and would leave the eye in the wall. */
  let passing = false
  let leader: ((dt: number) => Camera) | null = null
  /** 1 right after a handover … 0. */
  let foreign = 0
  let chamber: (() => Chamber | null) | null = null
  let opening: number = WITHIN.fov
  /** The view before the eye went into a vessel. */
  let outside: Camera | null = null

  function keep(c: Camera): void {
    const room = chamber?.()
    if (room) confine(c, room)
    else tidy(c)
  }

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

  function show(): void {
    Object.assign(camera, copy(now))
    camera.target[1] += risen
  }

  /** How much higher the eye has to be for this point to come down below the ceiling. Measured without the rise, or it would chase itself. */
  function shortOf(p: Vec3): number {
    const eye = eyeOf(now)
    const forward = normalize(sub(now.target, eye))
    const level = Math.hypot(forward[0], forward[2])
    const d = sub(p, eye)
    const open = CEILING * Math.tan((now.fov * TAU) / 2)
    const above = d[1] * level - ((d[0] * forward[0] + d[2] * forward[2]) * forward[1]) / Math.max(level, 1e-6)
    return clamp((above - open * dot(d, forward)) / (level - open * forward[1]), 0, 6)
  }

  /** Critically damped. Easing would set off at full speed, and the whole picture would jerk with every throw. */
  function follow(to: number, dt: number): void {
    const off = risen - to
    const pull = (rising + RISE_RATE * off) * dt
    const fade = Math.exp(-RISE_RATE * dt)
    risen = to + (off + pull) * fade
    rising = (rising - RISE_RATE * pull) * fade
    if (to === 0 && Math.abs(risen) < 1e-4 && Math.abs(rising) < 1e-3) risen = rising = 0
  }

  /** Any touch of the camera ends a glide where it is. */
  function takeOver(): void {
    if (gliding || leader) Object.assign(goal, copy(now))
    if (leader) foreign = 1
    gliding = leader = null
    passing = false
    coast = { yaw: 0, pitch: 0 }
  }

  function wayAround(far: Camera, room: Chamber): Camera | null {
    const [x, y, z] = eyeOf(far)
    const off = Math.max(Math.hypot(x - room.x, z - room.z) - room.radiusAt(clamp(y, room.foot, room.lip)), y - room.lip)
    return off > AT_THE_WALL ? overLip(room, far.yaw) : null
  }

  const rig: Rig = {
    camera,
    pan(dx, dy) {
      if (passing) return
      takeOver()
      if (chamber) {
        goal.yaw += dx * TURNS_PER_PIXEL
        goal.target[1] += (dy * 4 * Math.tan((goal.fov * TAU) / 2) * goal.distance) / viewport
        return keep(goal)
      }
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
      if (passing) return 1
      takeOver()
      if (chamber) {
        const before = opening
        opening = clamp(opening * factor, WITHIN.narrow, WITHIN.wide)
        return (factor * before) / opening
      }
      const p = about ?? goal.target
      const eye = eyeOf(goal)
      const away = Math.hypot(eye[0] - p[0], eye[1] - p[1], eye[2] - p[2])
      const closest = Math.min(1, Math.max(NEAREST / Math.max(away, 1e-6), DISTANCE_MIN / goal.distance))
      const f = clamp(factor, closest, DISTANCE_MAX / goal.distance)
      goal.target = [lerp(p[0], goal.target[0], f), lerp(p[1], goal.target[1], f), lerp(p[2], goal.target[2], f)]
      goal.distance *= f
      tidy(goal)
      return factor / f
    },
    orbit(dx, dy) {
      if (passing) return
      if (!held) takeOver()
      held = true
      // From inside one looks past the middle: what is seen lies on the other side of what the eye turns around.
      const way = chamber ? -1 : 1
      const yaw = -dx * way * TURNS_PER_PIXEL
      const pitch = dy * way * TURNS_PER_PIXEL
      goal.yaw += yaw
      goal.pitch += pitch
      turning.yaw += yaw
      turning.pitch += pitch
      keep(goal)
    },
    release() {
      held = false
    },
    pivot(p) {
      if (chamber || passing) return
      const eye = eyeOf(now)
      const forward = normalize(sub(now.target, eye))
      const distance = clamp(dot(sub(p, eye), forward), 0.3, DISTANCE_MAX)
      takeOver()
      now.target = add(eye, scale(forward, distance))
      now.distance = distance
      Object.assign(goal, copy(now))
      tidy(goal)
      show()
    },
    behold(things, aspect) {
      if (!things.length) return rig.glide(HOME)
      const outline = things.flatMap((t) =>
        [[0, t.radius], [t.height, t.girth]].flatMap(([y, r]) =>
          Array.from({ length: 8 }, (_, i): Vec3 => [t.x + r! * Math.cos((i / 8) * TAU), y!, t.z + r! * Math.sin((i / 8) * TAU)]),
        ),
      )
      const mean = (f: (t: Bulk) => number): number => things.reduce((sum, t) => sum + f(t), 0) / things.length
      const to: Camera = { ...copy(goal), target: [mean((t) => t.x), 0.85, mean((t) => t.z)], pitch: clamp(now.pitch, 0.055, 0.09), distance: 12, fov: HOME.fov }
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
    heed(top) {
      flying = top
    },
    glide(to, seconds = 1.15) {
      chamber = outside = null
      const end = copy({ ...goal, ...to })
      tidy(end)
      end.yaw = now.yaw + turnDelta(now.yaw, end.yaw)
      gliding = { from: copy(now), to: end, over: null, t: 0, seconds }
      leader = null
      passing = false
      coast = { yaw: 0, pitch: 0 }
    },
    enter(room, back = goal) {
      const inside = room?.()
      if (!inside) {
        const room = chamber?.()
        if (!chamber) return
        rig.glide(outside ?? HOME, WITHIN.passage)
        passing = true
        if (room) gliding!.over = wayAround(gliding!.to, room)
        return
      }
      takeOver()
      outside ??= copy(back)
      chamber = room
      opening = WITHIN.fov
      const { y, pitch } = seatIn(inside)
      const to: Camera = { ...copy(now), target: [inside.x, y, inside.z], pitch, distance: 1, fov: opening }
      confine(to, inside)
      gliding = { from: copy(now), to, over: wayAround(now, inside), t: 0, seconds: WITHIN.passage }
      passing = true
    },
    lead(by) {
      takeOver()
      chamber = outside = null
      foreign = 0
      leader = by
    },
    get isLed() {
      return leader !== null
    },
    get isGliding() {
      return gliding !== null
    },
    resize(h) {
      viewport = Math.max(1, h)
    },
    step(dt) {
      move(dt)
      follow(flying ? shortOf(flying) : 0, dt)
      show()
    },
  }

  function move(dt: number): void {
    if (leader) {
      Object.assign(now, copy(leader(dt)))
      Object.assign(goal, copy(now))
      return
    }
    if (gliding) {
      gliding.t = Math.min(1, gliding.t + dt / gliding.seconds)
      const { from, to, over, t } = gliding
      const k = t * t * t * (t * (t * 6 - 15) + 10)
      if (t < 1) {
        // A parabola through all three. Two glides in a row would come to rest above the mouth.
        const mix = (a: number, b: number, c: number | undefined): number => lerp(a, b, k) + (c === undefined ? 0 : 4 * k * (1 - k) * (c - (a + b) / 2))
        for (const i of [0, 1, 2] as const) now.target[i] = mix(from.target[i], to.target[i], over?.target[i])
        now.yaw = lerp(from.yaw, to.yaw, k)
        now.pitch = mix(from.pitch, to.pitch, over?.pitch)
        now.fov = mix(from.fov, to.fov, over?.fov)
        now.distance = Math.exp(mix(Math.log(from.distance), Math.log(to.distance), over ? Math.log(over.distance) : undefined))
        return
      }
      Object.assign(now, copy(to))
      Object.assign(goal, copy(to))
      gliding = null
      passing = false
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
    keep(goal)
    foreign = Math.max(0, foreign - dt / HANDOVER)
    goal.fov = chamber ? opening : HOME.fov
    const rate = FOLLOW_RATE * (1 - 0.85 * foreign)
    for (const i of [0, 1, 2] as const) now.target[i] = ease(now.target[i], goal.target[i], rate, dt)
    now.yaw = ease(now.yaw, goal.yaw, rate, dt)
    now.pitch = ease(now.pitch, goal.pitch, rate, dt)
    now.distance = ease(now.distance, goal.distance, rate, dt)
    now.fov = ease(now.fov, goal.fov, rate, dt)
  }
  return rig
}
