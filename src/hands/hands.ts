import {
  type Camera, type Contact, type Element, type FrameState, type Mark, type Runtime, type SoundHost, type TileFace, type Vessel, type Workshop, CLAY_SPECS,
} from '../core/contract.ts'
import { HOVER } from '../core/geometry.ts'
import { type Vec3, clamp, ease } from '../core/math.ts'
import { type Bodies, createBodies } from './bodies.ts'
import { type Chamber, createPress } from './chamber.ts'
import { type Director, type Shot, createDirector } from './director.ts'
import { type Bench, type Finger, type Grip, closeSteps, footprintOf } from './grip.ts'
import { gripFor } from './grips/index.ts'
import { looking } from './grips/look.ts'
import { type Deed, LEARNT, deedOf, hintAt } from './hints.ts'
import { type Lens, createLens } from './lens.ts'
import { figuresAt } from './measure.ts'
import { type Hit, type Scene, pick } from './pick.ts'
import { LATE, type Rig, createRig } from './rig.ts'
import { CHARGE, type Scans, chargeOf, createScans } from './scans.ts'
import { type Stance, clearanceOf, radiusOf, stanceOf } from './stance.ts'
import { ELEMENTS, type Held, MARKS, type Tray, createTray } from './tray.ts'

export type Uses = Partial<Record<Deed, number>>

export interface HandsOptions {
  workshop: Workshop
  sound: SoundHost
  width: number
  height: number
  uses?: Uses
  /** Something has been done once more. */
  remember?(uses: Uses): void
  /** The player asked their machine for less motion: nobody else may carry the camera around. */
  still?(): boolean
}

/** One line beside the finger. */
export interface Whisper {
  x: number
  y: number
  words: string
  figures: string
  alpha: number
}

export interface KeyStroke {
  /** KeyboardEvent.code: the place on the keyboard, whatever is printed on it. */
  code: string
  down: boolean
  repeat: boolean
  shift: boolean
  /** Command or control. */
  command: boolean
}

export type Button = 'use' | 'look' | 'pan'

export interface Hands {
  readonly held: Readonly<Held>
  readonly rig: Rig
  readonly bodies: Bodies
  readonly scans: Scans
  readonly tray: Tray
  readonly uses: Uses
  /** Between the world and the pixels, as of this frame. */
  readonly lens: Lens
  stance(id: number): Stance | null
  /** What lies under a point of the screen. */
  at(x: number, y: number): Hit

  press(finger: Finger, button?: Button): void
  point(finger: Finger): void
  lift(finger: Finger): void
  /** The pointer left the window, or the window left the player. */
  lose(): void
  scroll(dx: number, dy: number): void
  /** Below 1 comes closer to whatever is under the finger. */
  zoom(factor: number, x: number, y: number): void
  /** Returns whether the key meant something here. */
  key(stroke: KeyStroke): boolean
  take(face: TileFace): void
  resize(width: number, height: number): void
  beholdAll(): void
  /** Hands off, eyes only. */
  watch(on: boolean): void
  /** Into a vessel, or out of the one the eye is in. */
  enter(id: number | null): void

  /** Once per frame, before anything is drawn. */
  step(dt: number, now: number, runtime: Runtime, dusk: number): void
  readonly contact: Contact | null
  readonly hover: FrameState['hover']
  readonly draft: FrameState['draft']
  readonly mound: FrameState['mound']
  readonly whisper: Whisper
  readonly watching: boolean
  /** The vessel the eye is in. */
  readonly within: number | null
  /** The picture that is being taken while nobody but the audience is there. */
  readonly shot: Shot | null
  /** Hints stay on even for things already learnt. */
  readonly guiding: boolean
  /** The vessel in the player's hand right now. */
  readonly touching: number | null
  readonly working: boolean
}

const CLAY_KEYS = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY']
const MARK_KEYS = ['KeyA', 'KeyS', 'KeyD', 'KeyF']
const ELEMENT_WORDS: Readonly<Record<Element, string>> = {
  hand: '手　こねる', earth: '土　音を盛る', water: '水　静める・注ぐ', fire: '火　灯す・つなぐ', wind: '風　回す・揺らす', void: '空　削る・断つ',
}
const MARK_WORDS: Readonly<Record<Mark, string>> = { line: '線　なぞる', comb: '櫛　和音', rope: '環　拍', chatter: '刻　連打' }
const LINGER = 0.9
/** The finger has to rest this long before anyone speaks to it. */
const HESITATION = 0.16

/** Who has come as close as one can and goes on by this factor means to go through the wall. Seconds after which a pause ends the attempt. */
const [INSISTENCE, PAUSE] = [0.5, 0.6]
/** Metres from the nearest wall at which there is room to step back to. */
const A_STEP = 1
/** Seconds for which a camera that was touched while watching is left alone before the pictures go on. */
const REFRAIN = 6

const NOTHING: Runtime = { time: 0, beat: 0, playing: false, vessels: new Map(), embers: [], streams: new Map(), level: 0 }

export function createHands({ workshop, sound, width, height, uses = {}, remember, still = () => false }: HandsOptions): Hands {
  const held: Held = { element: 'earth', clay: 0, mark: 'line' }
  const rig = createRig(height)
  const bodies = createBodies()
  const press = createPress()
  const scans = createScans()
  const tray = createTray()
  const timers: { left: number; work: () => void }[] = []

  let size = { width, height }
  let runtime = NOTHING
  let dusk = 0
  let lens: Lens = createLens(rig.camera, width, height)
  let scene: Scene = { stances: [], links: [] }

  let pointer: Finger | null = null
  let grip: Grip | null = null
  let hit: Hit | null = null
  let watching = false
  let within: number | null = null
  /** The last view with no wall close to the eye. Whoever pressed through one would otherwise be put back against it, and drawn in again. */
  let clear: Camera = structuredClone(rig.camera)
  let insisted = 1
  let pausing = 0
  let director: Director | null = null
  let untouched = 0
  let guiding = false
  let probing: number | null = null
  let mound: FrameState['mound'] = null
  const whisper: Whisper = { x: 0, y: 0, words: '', figures: '', alpha: 0 }
  let lingering = 0
  let place = ''
  let rested = 0

  const did = (deed: Deed): void => {
    uses[deed] = (uses[deed] ?? 0) + 1
    remember?.(uses)
  }

  const standingOf = (id: number): Stance | null => scene.stances.find((s) => s.vessel.id === id) ?? null

  const bench: Bench = {
    workshop, sound, bodies, rig, scans, held,
    get lens() {
      return lens
    },
    get scene() {
      return scene
    },
    get runtime() {
      return runtime
    },
    get dusk() {
      return dusk
    },
    stance: standingOf,
    after: (seconds, work) => void timers.push({ left: seconds, work }),
    did,
  }

  workshop.subscribe((change) => {
    if (change.kind === 'vessel-removed') {
      bodies.forget(change.id)
      if (change.id === within) hands.enter(null)
    }
    if (change.kind === 'reset') {
      hands.enter(null)
      for (const id of [...bodies.poses.keys()]) bodies.forget(id)
      grip = null
    }
  })

  function survey(): void {
    lens = createLens(rig.camera, size.width, size.height)
    const { vessels, links } = workshop.world
    scene = { stances: vessels.map((v: Vessel) => stanceOf(v, runtime.vessels.get(v.id), bodies.poseOf(v.id))), links }
  }

  /** A stroke that fails must not take the workshop down with it, nor leave a step of undo open. */
  function guarded(work: () => void): void {
    try {
      work()
    } catch (error) {
      const broken = grip
      grip = null
      console.error(error)
      try {
        broken?.cancel()
      } catch (again) {
        console.error(again)
      }
      closeSteps()
    }
  }

  function work(finger: Finger, dt: number): void {
    const next = grip?.step(finger, dt)
    if (!next) return
    grip = next
    grip.step(finger, 0)
  }

  function finish(): void {
    if (grip?.shown.words || grip?.shown.figures) lingering = LINGER
    grip = null
  }

  function direct(): void {
    const made = createDirector({ world: workshop.world, aspect: () => size.width / size.height, start: rig.camera })
    director = made
    rig.lead((dt) => made.step(dt, runtime))
  }

  /** The eye is out of whatever vessel it was in, wherever it goes next. */
  function emerge(): void {
    if (within === null) return
    within = null
    sound.attend(null)
  }

  const chamberOf = (id: number) => (): Chamber | null => {
    const s = standingOf(id)
    const wall = s && { ...s, wind: Math.min(s.wind, press.of(id)) }
    return wall && { x: s.x, z: s.z, foot: s.y, lip: s.y + s.height, radiusAt: (y) => radiusOf(wall, clamp((y - s.y) / s.height, 0, 1)) }
  }

  /** Whatever is under the finger, or else whoever stands closest to the middle of the picture. */
  function nearest(): number | null {
    if (hit && 'id' in hit && hit.kind !== 'link') return hit.id
    let best: number | null = null
    let least = Infinity
    for (const s of scene.stances) {
      const { x, y, depth } = lens.spot([s.x, s.y + s.height / 2, s.z])
      const off = Math.hypot(x - size.width / 2, y - size.height / 2)
      if (depth > 0 && off < least) [best, least] = [s.vessel.id, off]
    }
    return best
  }

  function wakeSound(): void {
    if (!sound.running) void sound.start().catch(() => {})
  }

  function panning(finger: Finger): Grip {
    let last = finger
    return {
      shown: {},
      vessel: null,
      step(f) {
        rig.pan(f.x - last.x, f.y - last.y)
        last = f
      },
      end() {},
      cancel() {},
    }
  }

  /** Lights everything that no other vessel would light, when nothing at all is set to burn. */
  function lightRoots(): void {
    const { vessels, links } = workshop.world
    workshop.begin()
    for (const v of vessels)
      if (!links.some((l) => l.kind === 'fire' && l.to === v.id && l.from !== v.id)) workshop.kindle(v.id, true)
    workshop.commit()
  }

  const hands: Hands = {
    held, rig, bodies, scans, tray, uses,
    get lens() {
      return lens
    },
    stance: standingOf,
    at: (x, y) => pick(lens, scene, x, y),
    get contact() {
      return grip?.shown.contact ?? null
    },
    get hover() {
      if (grip) return grip.shown.over ?? null
      if (hit?.kind === 'vessel') return { vessel: hit.id, zone: hit.zone }
      return hit?.kind === 'comb' || hit?.kind === 'wheel' ? { vessel: hit.id, zone: hit.kind } : null
    },
    get draft() {
      return grip?.shown.draft ?? null
    },
    get mound() {
      return mound
    },
    whisper,
    get watching() {
      return watching
    },
    get within() {
      return within
    },
    get shot() {
      return rig.isLed ? (director?.shot ?? null) : null
    },
    get guiding() {
      return guiding
    },
    get touching() {
      return grip?.vessel ?? null
    },
    get working() {
      return grip !== null
    },

    press(finger, button = 'use') {
      wakeSound()
      pointer = finger
      if (grip) return
      if (button === 'pan') return void (grip = panning(finger))
      if (button === 'look' || watching) return void (grip = looking(bench, finger))
      const tile = tray.tileAt(finger.x, finger.y)
      if (tile) return hands.take(tile.face)
      guarded(() => {
        // Something may have vanished since the last frame, and what is not there cannot be taken hold of.
        survey()
        grip = gripFor(bench, pick(lens, scene, finger.x, finger.y), finger)
      })
    },
    point(finger) {
      pointer = finger
    },
    lift(finger) {
      pointer = finger
      if (!grip) return
      wakeSound()
      guarded(() => {
        work(finger, 0)
        grip?.end(finger)
        finish()
      })
    },
    lose() {
      pointer = null
      if (grip) guarded(() => grip?.cancel())
      grip = null
      probing = null
      scans.drop()
    },
    scroll(dx, dy) {
      if (!grip) rig.pan(-dx, -dy)
    },
    zoom(factor, x, y) {
      if (grip) return
      const under = pick(lens, scene, x, y)
      let about: Vec3 | null = null
      if (under.kind === 'vessel') about = under.point
      else if (under.kind === 'ground') about = [under.x, 0, under.z]
      else if (under.kind === 'wheel' || under.kind === 'comb') {
        const v = workshop.vessel(under.id)
        if (v) about = [v.x, 0.6, v.z]
      }
      const left = rig.zoom(factor, about)
      insisted *= within === null ? Math.min(1, left) : Math.max(1, left)
      pausing = PAUSE
      if (within === null && insisted < INSISTENCE && under.kind === 'vessel') hands.enter(under.id)
      else if (within !== null && insisted > 1 / INSISTENCE) hands.enter(null)
    },

    key({ code, down, repeat, shift, command }) {
      if (code === 'KeyP') {
        if (command) return false
        if (down && !repeat) probing = 0
        if (!down && probing !== null) {
          probing = null
          // Whoever only taps the key means it too; a finger on the floor has other things to do.
          if (!scans.send()) scans.emit(...scanFrom(), chargeOf(CHARGE.least))
          did('scan')
        }
        return true
      }
      if (!down) return false
      wakeSound()
      if (code === 'KeyZ') {
        if (grip) hands.lose()
        // Whoever sings or plays leaves a step open until there is a rest.
        closeSteps()
        if (shift) workshop.redo()
        else workshop.undo()
        return true
      }
      if (command) return false
      if (code === 'Escape') {
        if (grip) hands.lose()
        else if (watching) hands.watch(false)
        else if (within !== null) hands.enter(null)
        else return false
        return true
      }
      if (repeat) return false
      const element = /^Digit([1-6])$/.exec(code)
      if (element) hands.take({ kind: 'element', element: ELEMENTS[Number(element[1]) - 1]! })
      else if (CLAY_KEYS.includes(code)) hands.take({ kind: 'clay', clay: CLAY_SPECS[CLAY_KEYS.indexOf(code)]!.id })
      else if (MARK_KEYS.includes(code)) hands.take({ kind: 'mark', mark: MARKS[MARK_KEYS.indexOf(code)]!, clay: held.clay })
      else if (code === 'Space') {
        if (runtime.playing) sound.stop()
        else {
          if (!workshop.world.vessels.some((v) => v.kindled)) lightRoots()
          sound.play()
        }
      } else if (code === 'Digit0') hands.beholdAll()
      else if (code === 'KeyV') hands.watch(!watching)
      else if (code === 'KeyN') hands.enter(within === null ? nearest() : null)
      else if (code === 'KeyH') guiding = !guiding
      else return false
      return true
    },

    take(face) {
      if (grip) return
      if (face.kind === 'element') held.element = face.element
      else if (face.kind === 'clay' || face.kind === 'mark') {
        held.element = 'earth'
        if (face.kind === 'clay') held.clay = face.clay
        else held.mark = face.mark
      }
      tray.wake()
    },
    resize(w, h) {
      size = { width: w, height: h }
      rig.resize(h)
      survey()
    },
    beholdAll() {
      emerge()
      rig.behold(
        workshop.world.vessels.map((v) => ({ x: v.x, z: v.z, radius: footprintOf(v).radius, girth: Math.max(...v.profile), height: v.height })),
        size.width / size.height,
      )
    },
    watch(on) {
      if (on === watching) return
      watching = on
      emerge()
      if (on && !still()) return direct()
      hands.beholdAll()
      if (!on) tray.wake()
    },

    enter(id) {
      insisted = 1
      if (id === null) {
        if (within !== null) rig.enter(null)
        return emerge()
      }
      if (id === within || !standingOf(id)) return
      watching = false
      within = id
      rig.enter(chamberOf(id), clear)
      sound.attend(id)
    },

    step(dt, now, live, darkness) {
      runtime = live
      dusk = darkness
      for (const t of [...timers]) {
        t.left -= dt
        if (t.left > 0) continue
        timers.splice(timers.indexOf(t), 1)
        guarded(t.work)
      }
      bodies.step(dt)
      press.step(dt, live)
      untouched = watching && !rig.isLed && !grip ? untouched + dt : 0
      if (untouched > REFRAIN && !still()) direct()
      rig.heed(within === null ? highestThrown() : null)
      rig.step(dt)
      survey()
      pausing -= dt
      if (pausing < 0) insisted = 1
      if (within === null && !watching && !rig.isGliding) {
        const near = scene.stances.reduce((least, s) => Math.min(least, clearanceOf(s, lens.eye)), Infinity)
        if (near > A_STEP) clear = structuredClone(rig.camera)
        // Down through the mouth is a way in as well.
        else if (near < 0) hands.enter(scene.stances.find((s) => clearanceOf(s, lens.eye) < 0)!.vessel.id)
      }
      scans.step(dt, workshop.world.vessels, (id, strength) => {
        sound.ping(id, strength)
        bodies.nudge(id, 0, 0, 1.4 * strength)
      })

      if (grip && pointer) {
        const finger = { ...pointer, t: now }
        guarded(() => work(finger, dt))
      }
      const tile = pointer && !grip && !watching ? tray.tileAt(pointer.x, pointer.y) : null
      hit = pointer && !grip && !tile && !watching ? pick(lens, scene, pointer.x, pointer.y) : null
      if (probing !== null) {
        probing += dt
        scans.charge(...scanFrom(), probing)
      }
      tray.step(dt, { ...size, held, pointer, busy: grip !== null, hidden: watching })

      const rising = grip?.shown.mound
      if (rising) mound = rising
      else if (mound) {
        // A lump that was let go too early sinks back; one that became a vessel is gone at once.
        const { x, z } = mound
        const born = workshop.world.vessels.some((v) => Math.hypot(v.x - x, v.z - z) < 0.5)
        const left = ease(mound.height, 0, 11, dt)
        mound = born || left < 0.015 ? null : { ...mound, height: left }
      }
      speak(dt, tile)
    },
  }

  /** A vessel is scanned from its own foot, wherever on it the finger is: the floor under that pixel may be far behind it. */
  function scanFrom(): [number, number] {
    const id = grip ? grip.vessel : hit && 'id' in hit && hit.kind !== 'link' ? hit.id : null
    const vessel = id === null ? undefined : workshop.vessel(id)
    if (vessel) return [vessel.x, vessel.z]
    return (pointer && lens.floor(pointer.x, pointer.y)) ?? [rig.camera.target[0], rig.camera.target[2]]
  }

  /** The lip of whatever flies highest, by the time the eye gets there. */
  function highestThrown(): Vec3 | null {
    let top: Vec3 | null = null
    for (const { id, x, z, height: tall } of workshop.world.vessels) {
      const lift = bodies.flight(id, LATE)
      if (lift !== null && (!top || HOVER + lift + tall > top[1])) top = [x, HOVER + lift + tall, z]
    }
    return top
  }

  function speak(dt: number, tile: ReturnType<Tray['tileAt']>): void {
    if (pointer) {
      whisper.x = pointer.x
      whisper.y = tile?.brow ?? pointer.y
    }
    let words = ''
    let figures = ''
    let wanted = 0
    if (grip) {
      words = grip.shown.words ?? ''
      figures = grip.shown.figures ?? ''
      const deed = words ? deedOf(words) : null
      if (deed && !guiding && (uses[deed] ?? 0) >= LEARNT) words = ''
      wanted = 1
      rested = 0
      place = ''
    } else if (lingering > 0) {
      lingering -= dt
      ;({ words, figures } = whisper)
      wanted = 1
    } else if (tile) {
      ;[words, figures] = nameOf(tile.face)
      wanted = 1
    } else if (hit && pointer) {
      const id = 'id' in hit ? hit.id : 0
      const here = `${hit.kind}${id}${hit.kind === 'vessel' ? hit.zone + hit.edge : ''}${held.element}${held.mark}`
      rested = here === place ? rested + dt : 0
      place = here
      const burning = runtime.vessels.get(id)?.burning ?? false
      words = hintAt(held, hit, burning, uses, guiding, pointer)?.words ?? ''
      figures = figuresAt(hit, held, workshop.world, runtime, lens)
      wanted = rested > HESITATION && hit.kind !== 'sky' ? 1 : 0
    }
    if (words || figures) {
      whisper.words = words
      whisper.figures = figures
    } else wanted = 0
    whisper.alpha = ease(whisper.alpha, pointer ? wanted : 0, wanted ? 16 : 7, dt)
  }

  function nameOf(face: TileFace): [string, string] {
    switch (face.kind) {
      case 'element':
        return [ELEMENT_WORDS[face.element], String(ELEMENTS.indexOf(face.element) + 1)]
      case 'clay':
        return [`${CLAY_SPECS[face.clay]!.name}　${CLAY_SPECS[face.clay]!.voice}`, CLAY_KEYS[face.clay]!.slice(3)]
      case 'mark':
        return [MARK_WORDS[face.mark], MARK_KEYS[MARKS.indexOf(face.mark)]!.slice(3)]
      case 'seal':
        return ['', '']
    }
  }

  survey()
  return hands
}
