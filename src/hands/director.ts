import { COLS, ROWS, type Camera, type Runtime, type Vessel, type World } from '../core/contract.ts'
import { HOVER, eyeOf, radiusAt } from '../core/geometry.ts'
import { TAU, type Vec3, clamp, lerp, smoothstep, turnDelta } from '../core/math.ts'
import { createRng } from '../core/rng.ts'
import { type Chamber, WITHIN, confine, createPress, overLip, seatIn } from './chamber.ts'
import { circle, createGaze, fit, widened } from './gaze.ts'
import { combReach, swellAt } from './stance.ts'

/** The pictures it knows how to take: of the whole room, of one vessel, from close by, and from inside. */
export type Kind = 'whole' | 'far' | 'above' | 'sky' | 'portrait' | 'low' | 'mouth' | 'around' | 'comb' | 'wall' | 'within'

export interface Shot {
  readonly kind: Kind
  /** Whom it is about. Null: everybody. */
  readonly focus: number | null
  /** Seconds the camera takes to get there. 0 is a cut. */
  readonly glide: number
}

export interface Director {
  readonly shot: Shot
  step(dt: number, runtime: Runtime): Camera
}

export interface Shoot {
  world: Pick<World, 'vessels' | 'bpm' | 'seed'>
  /** Width over height. */
  aspect(): number
  /** What is on the screen when it takes over, and the shape of that screen if the picture has another one. */
  start: Readonly<Camera>
  screen?: number
  /** Seconds in which it steps back from there until the whole room is seen. */
  opening?: number
  /** The vessel somebody has their hands on. */
  touched?(): number | null
}

interface Body {
  id: number
  x: number
  z: number
  height: number
  girth: number
  /** With wheel and comb. */
  reach: number
  /** What it holds is struck, burnt or whirred: something to cut to. */
  hard: boolean
  field: Float32Array
  profile: Float32Array
  /** How far the wind has lately pressed the belly in. */
  wind: number
}

type Path = (t: number) => Camera
interface Recipe {
  /** Directions worth trying. */
  yaws: readonly number[]
  /** How far to go around from there, in turns, if it does. */
  ways?: readonly number[]
  from(yaw: number, way: number): Path
}
interface Scene {
  bodies: readonly Body[]
  /** Those that sound. */
  burning: readonly Body[]
  focus: Body
  aspect: number
  seconds: number
  dice: readonly [number, number, number]
}

const HARD_CLAYS = [3, 5]
/** Above this pace pictures are cut, below it the camera glides from one to the next. */
const CUT = 0.45
/** Seconds a hand has to stay before it is worth turning to: many only pass. */
const BUSY = 0.9
/** Metres a gliding camera covers in a second, on average and at most. */
const [STROLL, HURRY] = [2.2, 4.5]
/** Moments of a picture at which its place is judged. Hidden at all of them is worse than no picture. */
const STATIONS = [0, 0.2, 0.4, 0.6, 0.8, 1] as const
/** What stands between two pictures may be flown over by so many turns of pitch. */
const LIFTS = [0, 0.025, 0.05, 0.09, 0.14] as const
const EYE = 0.095

const ROOM: readonly Kind[] = ['whole', 'far', 'above', 'sky']
const CLOSE: readonly Kind[] = ['comb', 'wall']
/** How often each is wanted, and how long it is worth looking at. */
const TASTE: Record<Kind, readonly [weight: number, length: number]> = {
  whole: [0.9, 1.1], far: [1.1, 1.1], above: [1.1, 1.2], sky: [1.7, 1.25], portrait: [1.1, 1], low: [1.5, 1], mouth: [0.8, 0.9], around: [1, 1.2], comb: [1.3, 0.8],
  wall: [0.8, 0.65], within: [1.5, 1.1],
}
/** Metres from the middle to the wall below which there is no room inside for the star and an eye. */
const ROOMY = 0.38

const bodyOf = (v: Vessel, wind: number): Body => ({
  id: v.id, x: v.x, z: v.z, height: v.height, girth: Math.max(...v.profile), reach: combReach(v),
  hard: HARD_CLAYS.includes(v.body) || v.heat > 0.5 || v.speed > 4, field: v.field, profile: v.profile, wind,
})
const chamberOf = (b: Body): Chamber => ({
  x: b.x, z: b.z, foot: HOVER, lip: HOVER + b.height,
  radiusAt(y) {
    const v = clamp((y - HOVER) / b.height, 0, 1)
    return radiusAt(b.profile, v) * swellAt({ spread: 1, wind: b.wind }, v)
  },
})
const hull = (b: Body): Vec3[] => [...circle(b.x, 0, b.z, b.girth, 8), ...circle(b.x, b.height, b.z, b.girth, 8)]
const stand = (b: Body): Vec3[] => [...circle(b.x, 0, b.z, b.reach, 8), ...circle(b.x, b.height, b.z, b.girth, 8)]

/** 0 … 1 while a picture lasts, and slowly to a halt after that: the next one may still be gliding in. */
const along = (t: number, seconds: number): number => (t < seconds ? t / seconds : 1 + 0.3 * (1 - Math.exp((seconds - t) / (0.3 * seconds))))
const smoother = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)
const around = (offset: number, n = 14): number[] => Array.from({ length: n }, (_, i) => offset + i / n)

/** Layers that can be heard and seen. */
const TOLD = 7
/** Half the height of what is seen from close by, in rows. */
const WINDOW = 14
/** Where on the wall most is written, from foot to rim. Null for one that is all but blank. */
function writtenAt(field: Float32Array): number | null {
  const rows = new Float32Array(ROWS)
  for (let layer = 0; layer < TOLD; layer++)
    for (let row = 0; row < ROWS; row++)
      for (let col = 0; col < COLS; col += 8) if (field[(layer * ROWS + row) * COLS + col]! > 0.2) rows[row]!++
  let best = 0
  let at = 0
  for (let row = WINDOW; row < ROWS - WINDOW; row++) {
    const sum = rows.subarray(row - WINDOW, row + WINDOW).reduce((a, b) => a + b, 0)
    if (sum > best) [best, at] = [sum, row]
  }
  return best > (0.02 * WINDOW * 2 * COLS) / 8 ? at / ROWS : null
}

function middle(bodies: readonly Body[]): [x: number, z: number, height: number] {
  const [x0, x1] = [Math.min(...bodies.map((b) => b.x - b.reach)), Math.max(...bodies.map((b) => b.x + b.reach))]
  const [z0, z1] = [Math.min(...bodies.map((b) => b.z - b.reach)), Math.max(...bodies.map((b) => b.z + b.reach))]
  return [(x0 + x1) / 2, (z0 + z1) / 2, Math.max(...bodies.map((b) => b.height))]
}

const RECIPES: Record<Kind, (scene: Scene) => Recipe> = {
  whole({ bodies, aspect, seconds, dice }) {
    const [x, z, height] = middle(bodies)
    // Taller than wide: from higher up the room is deep instead of flat, and what is above it is worth more than floor.
    const tall = smoothstep(1, 0.6, aspect)
    const points = bodies.flatMap(stand)
    const fov = widened(EYE, aspect, 0.5)
    const camera = (yaw: number, distance: number): Camera =>
      ({ target: [x, 0.46 * height + 0.07 * tall * distance, z], yaw, pitch: 0.035 + 0.035 * dice[0] + 0.03 * tall, distance, fov })
    return {
      yaws: around(dice[1], 8),
      from(yaw) {
        const distance = Math.max(5, fit((d) => camera(yaw, d), points, aspect, 0.9))
        return (t) => camera(yaw + (dice[2] < 0.5 ? -1 : 1) * 0.045 * along(t, seconds), distance * (1.04 - 0.08 * along(t, seconds)))
      },
    }
  },

  /** Through a long lens the vessels stand one behind the other and their glass lies over the next. */
  far({ bodies, aspect, seconds, dice }) {
    const [x, z, height] = middle(bodies)
    const points = bodies.flatMap(stand)
    const fov = widened(0.046, aspect, 1)
    return {
      yaws: around(dice[1], 10),
      from(yaw) {
        const camera = (distance: number, aside: number): Camera => ({
          target: [x + Math.cos(yaw * TAU) * aside, 0.5 * height, z - Math.sin(yaw * TAU) * aside], yaw, pitch: 0.012 + 0.012 * dice[0], distance, fov,
        })
        const distance = Math.max(9, fit((d) => camera(d, 0), points, aspect, 0.86))
        const way = (dice[2] < 0.5 ? -1 : 1) * 0.028 * distance
        return (t) => camera(distance, way * (along(t, seconds) - 0.5))
      },
    }
  },

  /** The room as a drawing of itself: who gives fire, sound and wind to whom. */
  above({ bodies, aspect, seconds, dice }) {
    const [x, z] = middle(bodies)
    const points = bodies.flatMap(stand)
    const fov = widened(EYE, aspect, 0.5)
    const camera = (yaw: number, distance: number): Camera => ({ target: [x, 0, z], yaw, pitch: 0.237, distance, fov })
    return {
      yaws: around(dice[1], 6),
      from(yaw) {
        const distance = Math.max(6.5, fit((d) => camera(yaw, d), points, aspect, 0.92))
        const spin = (dice[0] < 0.5 ? -1 : 1) * (0.05 + 0.07 * dice[2])
        return (t) => camera(yaw + spin * along(t, seconds), distance * (1.05 - 0.1 * along(t, seconds)))
      },
    }
  },

  /** From the floor, with most of the picture for what the walls throw into the sky. */
  sky({ bodies, burning, aspect, seconds, dice }) {
    const cast = bodies.length > 4 && burning.length > 0 ? burning : bodies
    const [x, z] = middle(cast)
    const points = cast.flatMap(hull)
    const camera = (yaw: number, distance: number, tilt: number): Camera =>
      ({ target: [x, 0.3 + Math.sin(tilt * TAU) * distance, z], yaw, pitch: -tilt, distance, fov: 0.17 })
    return {
      yaws: around(dice[1], 12),
      from(yaw) {
        const distance = clamp(fit((d) => camera(yaw, d, 0.045), points, aspect, 0.9), 5.5, 16)
        const turn = (dice[2] - 0.5) * 0.03
        return (t) => camera(yaw + turn * along(t, seconds), distance, 0.04 + 0.02 * along(t, seconds))
      },
    }
  },

  portrait({ focus: f, aspect, seconds, dice }) {
    const camera = (yaw: number, distance: number): Camera =>
      ({ target: [f.x, 0.52 * f.height, f.z], yaw, pitch: 0.012 + 0.04 * dice[0], distance, fov: EYE })
    return {
      yaws: around(dice[1]),
      from(yaw) {
        const distance = fit((d) => camera(yaw, d), hull(f), aspect, 0.8)
        const [far, near] = dice[2] < 0.65 ? [1.05, 0.9] : [0.9, 1.05]
        return (t) => camera(yaw + (dice[2] - 0.5) * 0.05 * along(t, seconds), distance * lerp(far, near, along(t, seconds)))
      },
    }
  },

  /** From where a small animal would look up at it. */
  low({ focus: f, aspect, seconds, dice }) {
    const height = 0.74 * f.height
    const camera = (yaw: number, distance: number): Camera =>
      ({ target: [f.x, height, f.z], yaw, pitch: Math.asin(clamp((0.2 - height) / distance, -0.6, 0)) / TAU, distance, fov: 0.13 })
    return {
      yaws: around(dice[1]),
      from(yaw) {
        const distance = fit((d) => camera(yaw, d), hull(f), aspect, 0.86)
        const turn = (dice[2] < 0.5 ? -1 : 1) * (0.025 + 0.03 * dice[0])
        return (t) => camera(yaw + turn * along(t, seconds), distance * (1.02 - 0.08 * along(t, seconds)))
      },
    }
  },

  /** Down through the lip, at the star, with the light it throws on the floor all around. */
  mouth({ focus: f, aspect, seconds, dice }) {
    const camera = (yaw: number, distance: number, pitch: number): Camera => ({ target: [f.x, 0.7 * f.height, f.z], yaw, pitch, distance, fov: 0.12 })
    return {
      yaws: around(dice[1]),
      from(yaw) {
        const distance = fit((d) => camera(yaw, d, 0.19), stand(f), aspect, 0.94)
        const turn = (dice[2] < 0.5 ? -1 : 1) * 0.07
        return (t) => camera(yaw + turn * along(t, seconds), distance, 0.205 - 0.05 * along(t, seconds))
      },
    }
  },

  around({ focus: f, aspect, seconds, dice }) {
    const camera = (yaw: number, distance: number): Camera =>
      ({ target: [f.x, 0.5 * f.height, f.z], yaw, pitch: 0.025 + 0.03 * dice[0], distance, fov: 0.1 })
    const far = (dice[2] < 0.5 ? -1 : 1) * Math.min(0.3, 0.026 * seconds)
    return {
      yaws: around(dice[1]),
      ways: [far, -far, 0.6 * far, -0.6 * far],
      from(yaw, way) {
        const distance = fit((d) => camera(yaw, d), hull(f), aspect, 0.74)
        return (t) => camera(yaw + way * along(t, seconds), distance)
      },
    }
  },

  /** Where the sound is made: the needles from the side, and the marks as they come up to them. */
  comb({ focus: f, aspect, seconds, dice }) {
    // From the spine of the comb to a good part of the wall.
    const [spine, wall] = [f.x - f.reach - 0.1, f.x - 0.4 * f.girth]
    const x = (spine + wall) / 2
    const distance = Math.max(clamp(1.05 * f.height, 1.3, 2.6), (wall - spine) / 1.7 / (Math.tan((EYE * TAU) / 2) * aspect))
    const written = writtenAt(f.field)
    const middle = clamp(written ?? 0.5, 0.36, 0.66)
    const [low, high] = dice[1] < 0.5 ? [middle - 0.18, middle + 0.18] : [middle + 0.18, middle - 0.18]
    return {
      yaws: written === null ? [] : [0.015, -0.09, 0.485, 0.59],
      from: (yaw) => (t) => ({
        target: [x, lerp(low, high, clamp(along(t, seconds), 0, 1)) * f.height, f.z],
        yaw: yaw + (dice[2] - 0.5) * 0.04 * along(t, seconds), pitch: 0.012 + 0.02 * dice[0], distance, fov: EYE,
      }),
    }
  },

  /** So close that only the wall is left, going by. */
  wall({ focus: f, seconds, dice }) {
    const written = writtenAt(f.field)
    const middle = clamp(written ?? 0.5, 0.24, 0.76)
    const [low, high] = dice[2] < 0.5 ? [middle - 0.1, middle + 0.1] : [middle + 0.1, middle - 0.1]
    return {
      yaws: written === null ? [] : around(dice[1]),
      from: (yaw) => (t) => {
        const k = along(t, seconds)
        const now = yaw + (dice[0] - 0.5) * 0.08 * k
        return {
          target: [f.x + Math.sin(now * TAU) * 0.75 * f.girth, lerp(low, high, clamp(k, 0, 1)) * f.height, f.z + Math.cos(now * TAU) * 0.75 * f.girth],
          yaw: now, pitch: 0.012, distance: Math.max(0.85, 0.25 * f.girth + 0.55), fov: 0.1,
        }
      },
    }
  },

  /** From inside, past the star, at the score on the far wall and up to the mouth. */
  within({ focus: f, burning, seconds, dice }) {
    const room = chamberOf(f)
    const seat = seatIn(room)
    const y = seat.y + lerp(-0.08, 0.04, dice[0]) * f.height
    const isWorthIt = burning.includes(f) && room.radiusAt(y) > ROOMY && writtenAt(f.field) !== null
    const sweep = seat.pitch < -0.1 ? [-0.1, -0.14] : [-0.02, -0.1]
    const [first, last] = (dice[2] < 0.6 ? sweep : sweep.reverse()) as [number, number]
    const turn = (dice[2] < 0.5 ? -1 : 1) * Math.min(0.22, 0.02 * seconds)
    return {
      yaws: isWorthIt ? around(dice[1], 8) : [],
      from: (yaw) => (t) => {
        const k = along(t, seconds)
        const camera: Camera = {
          target: [f.x, y, f.z], yaw: yaw + turn * k, pitch: lerp(first, last, clamp(k, 0, 1)), distance: WITHIN.back * f.girth, fov: WITHIN.fov,
        }
        confine(camera, room)
        return camera
      },
    }
  },
}

/**
 * Films a piece while it plays. It hears what everybody hears — the beat, the fires, who is loud — and knows nothing of what
 * comes next, so the same one serves a player who only wants to watch and a film that is worked out frame by frame.
 * A list of prepared camera moves was not an option: no two rooms are alike, and vessels stand in each other's way.
 */
export function createDirector({ world, aspect, start, screen = aspect(), opening = 4.5, touched = () => null }: Shoot): Director {
  const rng = createRng(world.seed * 53 + 19)
  let time = 0
  let beat = 0
  let began = 0
  /** Beat at which the next picture is due. */
  let until = 0
  let shot: Shot = { kind: 'whole', focus: null, glide: 0 }
  let burning = new Set<number>()
  let recent: Kind[] = ['whole']
  let lastFocus: number | null = null
  /** Whom the camera is in, or on its way into or out of. */
  let entered: number | null = null
  /** When to look again, if no picture was to be had. */
  let again = 0
  let lastYaw = start.yaw
  /** Who is being worked on, for how long, and whether that has been answered with a picture. */
  let hand = { on: null as number | null, seconds: 0, seen: false }
  /** A handful of pictures in quick succession. */
  let burst = { left: 0, beats: 1, rest: 3 }
  const press = createPress()
  let bodies = world.vessels.map((v) => bodyOf(v, 0))

  const first = createGaze({ start, world, screen, film: aspect(), seconds: opening / 0.45 })
  let path: Path = first

  const onBar = (b: number): number => Math.round(b / 4) * 4
  const gapTo = (b: Body, [x, y, z]: Vec3): number => (y > b.height + 0.2 ? Infinity : Math.hypot(x - b.x, z - b.z) - b.girth)
  const isIn = (b: Body, [x, y, z]: Vec3): boolean => y < HOVER + b.height && Math.hypot(x - b.x, z - b.z) < radiusAt(b.profile, clamp((y - HOVER) / b.height, 0, 1))

  /** How bad a place it is to stand. */
  function cost(view: Path, seconds: number, focus: Body | null, isWithin: boolean): number {
    let sum = 0
    for (const k of STATIONS) {
      const camera = view(k * seconds)
      const [eye, target] = [eyeOf(camera), camera.target]
      if (eye[1] < 0.12) sum += 20
      for (const b of bodies) {
        const gap = gapTo(b, eye)
        if (gap < 0.3 && !(isWithin && b.id === focus?.id)) sum += 10 + 60 * (0.3 - gap)
        if (!focus || b.id === focus.id) continue
        const [dx, dz] = [target[0] - eye[0], target[2] - eye[2]]
        const long = Math.hypot(dx, dz) || 1e-6
        const s = ((b.x - eye[0]) * dx + (b.z - eye[2]) * dz) / (long * long)
        if (s < 0.05 || s > 0.95) continue
        const aside = Math.abs((b.x - eye[0]) * dz - (b.z - eye[2]) * dx) / long
        // Seen from here, a vessel half way hides twice its own width, and reaches twice as far up from the eye.
        const broad = clamp((b.girth / s + 0.8 * focus.girth - aside / s) / (1.6 * focus.girth), 0, 1)
        const half = Math.tan((camera.fov * TAU) / 2) * camera.distance
        const [foot, top] = [clamp(target[1] - half, 0, 0.9 * focus.height), Math.min(target[1] + half, focus.height)]
        const tall = (eye[1] + (b.height - eye[1]) / s - foot) / (top - foot)
        // A foot that stands behind somebody's shoulder gives the room its depth.
        sum += 2 * broad * smoothstep(0.1, 0.45, tall)
      }
    }
    return sum
  }

  function paceOf(alight: readonly Body[]): number {
    if (alight.length === 0) return 0
    return clamp((world.bpm - 80) / 110, 0, 0.6) + (0.65 * alight.filter((b) => b.hard).length) / alight.length
  }

  function chooseFocus(alight: readonly Body[], fresh: readonly number[], runtime: Runtime): Body {
    const pool = alight.length > 0 ? bodies.filter((b) => alight.includes(b) || b.id === hand.on) : bodies
    const wish = pool.map((b) => (b.id === hand.on ? 12
      : (0.12 + (runtime.vessels.get(b.id)?.level ?? 0)) * (fresh.includes(b.id) ? 12 : 1) * (b.id === lastFocus && pool.length > 1 ? 0.25 : 1)))
    let left = rng() * wish.reduce((a, b) => a + b, 0)
    return pool.find((_, i) => (left -= wish[i]!) <= 0) ?? pool.at(-1)!
  }

  function wanted(kind: Kind, alight: readonly Body[], fresh: boolean, pace: number): number {
    if (kind === recent[0]) return 0
    const isRoom = ROOM.includes(kind)
    if (alight.length === 0 && hand.on === null) return kind === 'whole' || kind === 'above' || kind === 'far' ? 1 : 0
    if ((fresh || burst.left > 0) && isRoom) return 0
    let w = TASTE[kind][0] * (isRoom && hand.on !== null ? 0.4 : 1)
    if (recent.slice(1, 4).includes(kind)) w *= 0.3
    // Never long away from the room, and never long in it.
    if (recent.length > 1 && ROOM.includes(recent[0]!) === isRoom && ROOM.includes(recent[1]!) === isRoom) w *= 0.25
    if (CLOSE.includes(kind)) w *= CLOSE.includes(recent[0]!) ? 0.2 : fresh ? 0.5 : 1
    if (bodies.length === 1 && kind === 'far') return 0
    if (pace < CUT && kind === 'wall') w *= 0.6
    return w
  }

  /** The best place for one kind of picture, or null when there is none. */
  function compose(kind: Kind, scene: Scene, cuts: boolean): Path | null {
    const { yaws, ways = [0], from } = RECIPES[kind](scene)
    const focus = ROOM.includes(kind) ? null : scene.focus
    let best: Path | null = null
    let least = 5
    for (const [yaw, way] of yaws.flatMap((y) => ways.map((w) => [y, w] as const))) {
      const view = from(yaw, way)
      const turned = Math.abs(turnDelta(lastYaw, yaw))
      // After a cut from nearly the same place the picture seems to stumble; a glide half way around the room is a journey.
      const jump = cuts ? (turned < 0.07 ? 0.8 : 0) : 5 * turned
      // A room is rarely as deep as it is broad: from the right side it fills the picture.
      const back = focus ? 0 : 0.06 * view(0).distance
      const c = cost(view, scene.seconds, focus, kind === 'within') + jump + back
      if (c >= least) continue
      least = c
      best = view
    }
    return best
  }

  /** From one path to another, through the mouth of whoever has to be entered or left. Null when there is no way around those who stand between. */
  function bridge(from: Path, to: Path, base: number, inside: Body | null): { path: Path; glide: number } | null {
    const at = time
    const shift = from(at).yaw + turnDelta(from(at).yaw, to(0).yaw) - to(0).yaw
    const turned: Path = (t) => {
      const c = to(t)
      return { ...c, yaw: c.yaw + shift }
    }
    const over = inside && overLip(chamberOf(inside), 0)
    const between = (glide: number, lift: number): Path => (t) => {
      const k = smoother(clamp((t - at) / glide, 0, 1))
      const b = turned(t - at)
      if (k >= 1) return b
      const a = from(t)
      const mix = (p: number, q: number, half: number | undefined): number => lerp(p, q, k) + (half === undefined ? 0 : 4 * k * (1 - k) * (half - (p + q) / 2))
      return {
        target: [0, 1, 2].map((i) => mix(a.target[i]!, b.target[i]!, over?.target[i])) as Vec3,
        yaw: lerp(a.yaw, b.yaw, k), pitch: mix(a.pitch, b.pitch, over?.pitch) + lift * Math.sin(Math.PI * k),
        distance: Math.exp(mix(Math.log(a.distance), Math.log(b.distance), over ? Math.log(over.distance) : undefined)), fov: mix(a.fov, b.fov, over?.fov),
      }
    }
    // Over a mouth the camera looks almost straight down: any lift would tip it over backwards.
    for (const lift of inside ? [0] : LIFTS) {
      let long = 0
      let longest = 0
      let free = true
      const trial = between(base, lift)
      let last = eyeOf(trial(at))
      for (let i = 1; i <= 32 && free; i++) {
        const eye = eyeOf(trial(at + (base * i) / 32))
        const step = Math.hypot(eye[0] - last[0], eye[1] - last[1], eye[2] - last[2])
        long += step
        longest = Math.max(longest, step)
        const isThroughWall = inside && isIn(inside, eye) !== isIn(inside, last) && Math.max(eye[1], last[1]) < HOVER + inside.height
        last = eye
        free = eye[1] > 0.1 && !isThroughWall && bodies.every((b) => b.id === inside?.id || gapTo(b, eye) > 0.15)
      }
      if (!free) continue
      // The way into a mouth is long outside and short inside: an average would let the camera race up to the lip.
      const glide = clamp(Math.max(long / STROLL, (32 * longest) / HURRY), base, 2.4 * base)
      return { path: between(glide, lift), glide }
    }
    return null
  }

  /** Walled in, the camera is where somebody else has come to stand. */
  function change(fresh: readonly number[], runtime: Runtime, isWalledIn: boolean): void {
    const alight = bodies.filter((b) => burning.has(b.id))
    const pace = paceOf(alight)
    // To rise out through the mouth was tried: in a calm piece that shows the wall from too near for eight seconds.
    const cuts = pace > CUT || isWalledIn
    if (fresh.length > 0) burst.left = 0
    if (burst.left > 0) burst.left--
    else if (pace > 0.75 && fresh.length === 0 && burst.rest <= 0 && rng() < 0.4) burst = { left: 3 + Math.floor(rng() * 2), beats: world.bpm > 110 ? 2 : 1, rest: 4 }
    else burst.rest--

    const usual = lerp(15, 6, clamp(pace, 0, 1))
    const base = lerp(8.5, 4.5, clamp(pace / CUT, 0, 1))
    let found: { kind: Kind; focus: Body; view: Path; bridge: ReturnType<typeof bridge>; seconds: number } | null = null
    const refused = new Set<Kind>()
    const called = bodies.find((b) => b.id === hand.on && fresh.includes(b.id))
    for (let tries = 0; tries < 9 && !found; tries++) {
      const focus = (tries < 6 && called) || chooseFocus(alight, fresh, runtime)
      const kinds = (Object.keys(RECIPES) as Kind[]).map((kind) => [kind, refused.has(kind) ? 0 : wanted(kind, alight, fresh.length > 0 && tries < 6, pace)] as const)
      let left = rng() * kinds.reduce((sum, [, w]) => sum + w, 0)
      const kind = kinds.find(([, w]) => (left -= w) < 0)?.[0]
      if (!kind) continue
      const seconds = burst.left > 0 ? (burst.beats * 60) / world.bpm : usual * TASTE[kind][1] + (cuts ? 0 : base)
      const view = compose(kind, { bodies, burning: alight, focus, aspect: aspect(), seconds, dice: [rng(), rng(), rng()] }, cuts)
      const wasWithin = shot.kind === 'within' ? (bodies.find((b) => b.id === shot.focus) ?? null) : null
      const way = view && !cuts ? bridge(path, view, base, kind === 'within' ? focus : wasWithin) : null
      if (!view || (!cuts && !way)) refused.add(kind)
      else found = { kind, focus, view, bridge: way, seconds }
    }
    if (!found) {
      again = time + 0.5
      return void (until = beat + 4)
    }

    const { kind, focus, view, bridge: way } = found
    const at = time
    path = way?.path ?? ((t) => view(t - at))
    began = time
    entered = kind === 'within' ? focus.id : way && shot.kind === 'within' ? shot.focus : null
    shot = { kind, focus: ROOM.includes(kind) ? null : focus.id, glide: way?.glide ?? 0 }
    recent = [kind, ...recent].slice(0, 6)
    if (shot.focus !== null) lastFocus = shot.focus
    lastYaw = view(0).yaw
    if (burst.left > 0) return void (until = Math.round(beat) + burst.beats)
    const seconds = Math.max(found.seconds, shot.glide + 4)
    // Whole phrases: four beats, or eight, sixteen, thirty-two.
    until = onBar(beat) + 4 * 2 ** Math.max(0, Math.round(Math.log2((seconds * world.bpm) / 240)))
  }

  until = onBar((opening * world.bpm) / 60) + 4

  return {
    get shot() {
      return shot
    },
    step(dt, runtime) {
      time += dt
      // From the top again.
      if (runtime.beat < beat - 1) until += runtime.beat - beat
      beat = runtime.beat
      press.step(dt, runtime)
      bodies = world.vessels.map((v) => bodyOf(v, press.of(v.id)))
      if (bodies.length === 0) return path(time)

      const on = touched()
      if (on !== hand.on) hand = { on, seconds: 0, seen: false }
      hand.seconds += dt
      if (on !== null && on === shot.focus) hand.seen = true

      const now = new Set(bodies.filter((b) => runtime.vessels.get(b.id)?.burning).map((b) => b.id))
      const fresh = [...now].filter((id) => !burning.has(id))
      const begins = burning.size === 0 && time < 1
      burning = now
      const age = time - began
      const cuts = paceOf(bodies.filter((b) => now.has(b.id))) > CUT
      const isLost = shot.focus !== null && !bodies.some((b) => b.id === shot.focus)
      if (shot.kind !== 'within' && age > shot.glide) entered = null
      const eye = eyeOf(path(time))
      const isWalledIn = bodies.some((b) => b.id !== entered && gapTo(b, eye) < 0.02)
      // What burns when the piece begins is part of the first picture.
      const isWork = on !== null && !hand.seen && hand.seconds > BUSY && bodies.some((b) => b.id === on)
      const isNews = (isWork || (fresh.length > 0 && !begins && on === null)) && age > (cuts ? 0.6 : Math.max(6, shot.glide))
      if (isNews && isWork) hand.seen = true
      if (isNews || ((isLost || isWalledIn) && time >= again) || beat >= until - 1e-6) change(isNews ? (isWork ? [on] : fresh) : [], runtime, isWalledIn)
      const camera = path(time)
      const inside = shot.kind === 'within' && time - began >= shot.glide && bodies.find((b) => b.id === shot.focus)
      // The path was laid with the walls as they were; hands and wind have moved them since.
      if (inside) confine(camera, chamberOf(inside))
      return camera
    },
  }
}
