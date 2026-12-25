import {
  CLAYS, CLAY_SPECS, COLS, type ClayId, type Element, type LinkKind, ROWS, type ScaleId, type SoundHost, type Vessel, type Workshop, type World, type Zone,
} from '../core/contract.ts'
import { packWorld } from '../core/pack.ts'
import { octaves, teethOf } from '../core/pitch.ts'
import { grow, sow } from '../grow/grow.ts'
import { noteName } from '../trace/units.ts'
import { check, toolSpec } from './catalog.ts'
import { type Act, type Gesture, type Ghost } from './ghost.ts'
import { type Note, bandOf, parseLine, spotOf } from './notation.ts'
import { freeSpot, grooveOf } from './paths.ts'
import { linksInWords, roomInWords, teethInWords, vesselInWords, wallInWords, worldInWords } from './words.ts'

/** What the hands of an AI need from the room they work in. */
export interface Room {
  workshop: Workshop
  sound: Pick<SoundHost, 'runtime' | 'running' | 'ignite' | 'play' | 'stop'>
  /** Etch a few words into the floor. */
  say(text: string, x: number, z: number): void
  /** Put another piece on the floor and let it play. */
  open(world: World): Promise<void>
  /** Show that somebody is looking at this place. */
  glance(x: number, z: number): void
  /** What is on the screen right now, as base64 JPEG. */
  picture(): Promise<string | null>
}

export interface Answer {
  text: string
  /** Base64 JPEG. */
  picture?: string
  /** Packed world, for those who want to work on it elsewhere. */
  world?: string
}

const BRUSH = 0.09
const GLASS = 0
const OBSIDIAN = 3
/** A finger never needs longer than this for one instruction, however many notes there are. */
const LONGEST = 2.2

export interface Touch {
  call(tool: string, args: unknown): Promise<Answer>
}

export function createTouch(room: Room, ghost: Ghost): Touch {
  const { workshop, sound } = room
  const { world } = workshop
  /** Steps of undo that are the machine's own, since anybody else last changed anything. */
  let mine = 0
  let undoing = false
  // A camera writes for as long as it looks and leaves no step behind. A change does not say that it is one of those, and
  // to guess it from its shape would one day take back what the player has done.
  let exposing = false
  const { expose } = workshop
  workshop.expose = (...columns) => {
    exposing = true
    try {
      expose(...columns)
    } finally {
      exposing = false
    }
  }
  workshop.subscribe(() => {
    if (!ghost.acting && !undoing && !exposing) mine = 0
  })

  function find(key: unknown): Vessel {
    const text = String(key).replace(/^#/, '')
    const vessel = world.vessels.find((v) => String(v.id) === text) ?? world.vessels.find((v) => v.name === key)
    if (!vessel)
      throw new Error(`「${String(key)}」という器はありません。いまあるのは ${world.vessels.map((v) => `#${v.id} ${v.name}`).join('、') || '（一つもありません）'}`)
    return vessel
  }
  const silentStill = (before = ''): string =>
    sound.running ? '' : `${before}（音はまだ出ていません。人がページのどこかに一度触れると鳴り始めます）`
  const clayOf = (key: unknown): ClayId => CLAY_SPECS.find((c) => c.key === key)!.id

  async function perform(element: Element, acts: readonly Act[], radius = BRUSH): Promise<void> {
    const gesture: Gesture = { element, radius, acts }
    if (await ghost.perform(gesture)) mine++
  }
  /** Spread over a time that grows with the work but never becomes a wait. */
  const paced = (acts: Omit<Act, 'after'>[]): Act[] => {
    const each = Math.min(0.11, LONGEST / Math.max(1, acts.length))
    return acts.map((a) => ({ ...a, after: each }))
  }
  /** Slide values from where they are to where they should be. */
  const slide = (at: Act['at'], steps: number, seconds: number, set: (t: number) => void): Act[] =>
    Array.from({ length: steps }, (_, i) => {
      const t = (i + 1) / steps
      return { after: seconds / steps, ...(at ? { at } : {}), run: () => set(t * t * (3 - 2 * t)) }
    })

  /** One note as a finger would leave it. Struck clays want a front and a tail, sung ones an even ridge. */
  function put(id: number, clay: ClayId, v: number, note: Note, to = v): Omit<Act, 'after'>[] {
    const amount = Math.min(1, note.force)
    if ((clay === GLASS || clay === OBSIDIAN) && !note.ring && to === v) {
      const at = { u: note.u, v }
      return [{ at: { vessel: id, ...at }, run: () => workshop.lay(id, clay, at, at, { amount, width: note.length * 0.9, tail: 1 }) }]
    }
    const pieces = Math.max(1, Math.ceil(note.length / 0.07))
    const length = note.ring ? 1 : note.length * 0.9
    return Array.from({ length: pieces }, (_, i) => {
      const [a, b] = [i / pieces, (i + 1) / pieces]
      // Whole turns are added so that long strokes are never taken for the short way round.
      const from = { u: 1 + note.u + length * a, v: v + (to - v) * a }
      const end = { u: 1 + note.u + length * b, v: v + (to - v) * b }
      return { at: { vessel: id, u: note.u + length * b, v: end.v }, run: () => workshop.lay(id, clay, from, end, { amount, tail: 0 }) }
    })
  }

  function wipe(id: number, clays: readonly number[], u0: number, u1: number, v0: number, v1: number): void {
    const blank = { data: new Float32Array(1), cols: 1, rows: 1, mode: 'replace' as const, area: { u0, u1, v0, v1 } }
    for (const c of clays) workshop.imprint(id, c as ClayId, blank)
  }

  /**
   * Take one tooth's ridge off the wall together with its flanks, down to the valleys on either side. Clearing only
   * the tooth's own rows leaves the flanks standing, and the teeth next to it would start to play them.
   */
  function liftRidge(vessel: Vessel, clay: ClayId, v0: number, v1: number): void {
    const [low, high] = [Math.round(v0 * ROWS), Math.round(v1 * ROWS)]
    const [r0, r1] = [Math.max(0, low - 6), Math.min(ROWS, high + 6)]
    const from = (clay * ROWS + r0) * COLS
    const data = vessel.field.slice(from, from + (r1 - r0) * COLS)
    for (let c = 0; c < COLS; c++)
      for (const [edge, step, end] of [[low - r0, -1, -1], [high - r0 - 1, 1, r1 - r0]] as const) {
        let before = data[edge * COLS + c]!
        for (let r = edge + step; r !== end; r += step) {
          const x = data[r * COLS + c]!
          if (x === 0 || x > before) break
          before = x
          data[r * COLS + c] = 0
        }
      }
    data.fill(0, (low - r0) * COLS, (high - r0) * COLS)
    workshop.imprint(vessel.id, clay, { data, cols: COLS, rows: r1 - r0, mode: 'replace', area: { u0: 0, u1: 1, v0: r0 / ROWS, v1: r1 / ROWS } })
  }

  const tools: Record<string, (a: Record<string, unknown>) => Promise<Answer | string>> = {
    async look(a) {
      const runtime = sound.runtime()
      const picture = a.picture ? await room.picture() : null
      let text: string
      if (a.vessel !== undefined) {
        const v = find(a.vessel)
        room.glance(v.x, v.z)
        text = `${vesselInWords(v, world, runtime)}\n${teethInWords(v, world)}`
      } else {
        room.glance(0, 0)
        text = worldInWords(world, runtime)
      }
      text += silentStill('\n\n')
      if (a.picture && !picture) text += '\n\n（画面が隠れているので、画像は撮れませんでした）'
      return { text, ...(picture ? { picture } : {}) }
    },

    async raise(a) {
      const beats = (a.beats as number | undefined) ?? 8
      const [fx, fz] = freeSpot(world, beats)
      const x = (a.x as number | undefined) ?? fx
      const z = (a.z as number | undefined) ?? fz
      let made: Vessel | null = null
      await perform('earth', [{
        after: 0,
        run() {
          made = workshop.raise(x, z, clayOf(a.clay), (a.height as number | undefined) ?? 2)
          if (!made) return
          if (a.name) workshop.rename(made.id, a.name as string)
          workshop.setBeats(made.id, beats)
          if (a.lit !== false) {
            workshop.kindle(made.id, true)
            sound.ignite(made.id, true)
          }
        },
      }])
      const v = made as Vessel | null
      if (!v) throw new Error('これ以上は置けません。sink で一つ床に還すか、merge で重ねてください')
      return `すくい上げました。\n${vesselInWords(v, world, sound.runtime())}\n${teethInWords(v, world)}`
    },

    async lay(a) {
      const v = find(a.vessel)
      const clay = clayOf(a.clay)
      const teeth = teethOf(v, world)
      const lines = Object.entries((a.lines as Record<string, string> | undefined) ?? {})
      const notes = (a.notes as Record<string, unknown>[] | undefined) ?? []
      if (lines.length === 0 && notes.length === 0) throw new Error('lines か notes のどちらかに、盛る音を書いてください')
      const acts: Omit<Act, 'after'>[] = []
      const moved: string[] = []
      for (const [pitch, text] of lines) {
        const spot = spotOf(/^\d+$/.test(pitch) ? Number(pitch) : pitch, v, world, teeth)
        if (spot.moved) moved.push(`${pitch}→${noteName(spot.hz)}`)
        const parsed = parseLine(text)
        const { v0, v1 } = bandOf(teeth, spot.v)
        acts.push({ at: { vessel: v.id, u: parsed[0]?.u ?? 0, v: spot.v }, run: () => liftRidge(v, clay, v0, v1) })
        for (const n of parsed) acts.push(...put(v.id, clay, spot.v, n))
      }
      for (const n of notes) {
        const spot = spotOf(n.pitch as string | number, v, world, teeth)
        const to = n.to === undefined ? spot : spotOf(n.to as string | number, v, world, teeth)
        if (spot.moved) moved.push(`${String(n.pitch)}→${noteName(spot.hz)}`)
        const length = Math.min(1, ((n.beats as number | undefined) ?? 0.25) / v.beats)
        acts.push(...put(v.id, clay, spot.v, { u: (n.at as number) / v.beats % 1, length, force: (n.force as number | undefined) ?? 0.8, ring: false }, to.v))
      }
      await perform('earth', paced(acts))
      const shift = moved.length ? `\n音階に無い音を寄せました: ${[...new Set(moved)].slice(0, 12).join('、')}` : ''
      return `盛りました。${shift}\n#${v.id} ${v.name}（${v.beats} 拍）\n${wallInWords(v, world, clay).join('\n')}`
    },

    async rope(a) {
      const v = find(a.vessel)
      const clay = clayOf(a.clay)
      const spot = spotOf(a.pitch as string | number, v, world)
      const options = { amount: (a.force as number | undefined) ?? 0.8 }
      const { pulses, steps, rotate = 0, accent = 0.35 } = a as { pulses: number; steps: number; rotate?: number; accent?: number }
      // The cord goes once around under the finger, but its marks appear together: they are one pattern.
      const turn = slide(undefined, 8, 0.5, () => {}).map((act, i) => ({ ...act, at: { vessel: v.id, u: (i + 1) / 8.001, v: spot.v } }))
      await perform('earth', [
        ...turn,
        { after: 0, run: () => workshop.rope(v.id, clay, spot.v, { pulses: Math.min(pulses, steps), steps, rotate, accent }, options) },
      ])
      return `縄を転がしました。\n#${v.id} ${v.name}（${v.beats} 拍）\n${wallInWords(v, world, clay).join('\n')}`
    },

    async chatter(a) {
      const v = find(a.vessel)
      const clay = clayOf(a.clay)
      const spot = spotOf(a.pitch as string | number, v, world)
      const u = (a.at as number) / v.beats % 1
      const length = Math.min(1, (a.beats as number) / v.beats)
      const climb = ((a.climb as number | undefined) ?? 0) / 12 / octaves(v.height)
      await perform('earth', [
        { after: 0, at: { vessel: v.id, u, v: spot.v }, run: () => {} },
        {
          after: 0.35, at: { vessel: v.id, u: u + length, v: Math.max(0, Math.min(1, spot.v + climb)) },
          run: () => workshop.chatter(v.id, clay, { u, v: spot.v }, { count: a.count as number, length, ratio: (a.ratio as number | undefined) ?? 0.88, climb }, { amount: (a.force as number | undefined) ?? 0.8 }),
        },
      ])
      return `刻みました。\n#${v.id} ${v.name}（${v.beats} 拍）\n${wallInWords(v, world, clay).join('\n')}`
    },

    async draw(a) {
      const v = find(a.vessel)
      const clay = clayOf(a.clay)
      const rows = (a.rows as string[]).map((r) => r.replaceAll('|', ''))
      const cols = Math.max(...rows.map((r) => r.length))
      if (cols === 0) throw new Error('rows が空です')
      const data = new Float32Array(cols * rows.length)
      rows.forEach((row, j) => [...row].forEach((ch, i) => {
        const value = ch >= '1' && ch <= '9' ? Number(ch) / 9 : ch === '-' ? 0.5 : 0
        data[(rows.length - 1 - j) * cols + i] = value
      }))
      const teeth = teethOf(v, world)
      const v0 = a.low === undefined ? 0 : bandOf(teeth, spotOf(a.low as string | number, v, world, teeth).v).v0
      const v1 = a.high === undefined ? 1 : bandOf(teeth, spotOf(a.high as string | number, v, world, teeth).v).v1
      if (v1 <= v0) throw new Error('high は low より高い音にしてください')
      const u0 = ((a.at as number | undefined) ?? 0) / v.beats
      const width = Math.min(1, ((a.beats as number | undefined) ?? v.beats) / v.beats)
      // Pressed in strips from left to right, the way a seal is rolled.
      const strips = Math.min(cols, 12)
      const acts = Array.from({ length: strips }, (_, s) => {
        const [c0, c1] = [Math.round((s / strips) * cols), Math.round(((s + 1) / strips) * cols)]
        const part = new Float32Array((c1 - c0) * rows.length)
        for (let j = 0; j < rows.length; j++) for (let i = c0; i < c1; i++) part[j * (c1 - c0) + i - c0] = data[j * cols + i]!
        const area = { u0: u0 + (width * c0) / cols, u1: u0 + (width * c1) / cols, v0, v1 }
        return { at: { vessel: v.id, u: area.u1, v: (v0 + v1) / 2 }, run: () => workshop.imprint(v.id, clay, { data: part, cols: c1 - c0, rows: rows.length, area }) }
      })
      await perform('earth', paced(acts), 0.2)
      return `押しました。\n#${v.id} ${v.name}（${v.beats} 拍）\n${wallInWords(v, world, clay).join('\n')}`
    },

    async shape(a) {
      const v = find(a.vessel)
      const start = { height: v.height, twist: v.twist, lean: v.lean, wet: v.wet, heat: v.heat, speed: v.speed, profile: Array.from(v.profile) }
      const radii = a.profile as number[] | undefined
      const grows = (['height', 'twist', 'lean', 'wet', 'heat'] as const).filter((k) => a[k] !== undefined)
      const set = { height: workshop.setHeight, twist: workshop.setTwist, lean: workshop.setLean, wet: workshop.dampen, heat: workshop.heat }
      const goal = radii && Array.from({ length: 64 }, (_, i) => {
        const x = (i / 63) * (radii.length - 1)
        const k = Math.min(radii.length - 2, Math.floor(x))
        return radii[k]! + (radii[k + 1]! - radii[k]!) * (x - k)
      })
      const acts: Act[] = [{
        after: 0, at: { vessel: v.id, u: 0, v: 0.5 },
        run() {
          if (a.name) workshop.rename(v.id, a.name as string)
          if (a.beats !== undefined) workshop.setBeats(v.id, a.beats as number)
          if (a.offset !== undefined) workshop.setOffset(v.id, (a.offset as number) / v.beats)
          if (a.transpose !== undefined) workshop.transpose(v.id, a.transpose as number)
        },
      }]
      if (grows.length > 0 || goal || a.speed !== undefined)
        acts.push(...slide({ vessel: v.id, u: 0, v: 0.5 }, 16, 0.7, (t) => {
          for (const k of grows) set[k](v.id, start[k] + ((a[k] as number) - start[k]) * t)
          if (goal) workshop.setProfile(v.id, t === 1 ? radii! : start.profile.map((r, i) => r + (goal[i]! - r) * t))
          // Speed is heard as pitch, so it glides in octaves.
          if (a.speed !== undefined) {
            const to = a.speed as number
            workshop.spin(v.id, t === 1 || start.speed <= 0 || to <= 0 ? to : start.speed * (to / start.speed) ** t)
          }
        }))
      await perform(a.heat !== undefined ? 'fire' : a.wet !== undefined ? 'water' : 'hand', acts, 0.16)
      return `形を変えました。\n${vesselInWords(v, world, sound.runtime())}`
    },

    async grow(a) {
      const seed = (a.seed as number | undefined) ?? Math.floor(Math.random() * 2 ** 31)
      const mood = a.mood as number
      if (a.vessel === undefined) {
        await room.open(grow(seed, mood))
        return `種 ${seed} から「${world.title}」が生えました。${silentStill()}\n${worldInWords(world, sound.runtime())}`
      }
      const v = find(a.vessel)
      const around = slide(undefined, 10, 0.8, () => {}).map((act, i) => ({ ...act, at: { vessel: v.id, u: (i + 1) / 10.001, v: 0.15 + 0.07 * i } }))
      await perform('earth', [...around, { after: 0, run: () => sow(workshop, v, seed, mood) }])
      return `種 ${seed} から書き直しました。\n${vesselInWords(v, world, sound.runtime())}`
    },

    async knead(a) {
      const v = find(a.vessel)
      const how = a.how as 'smooth' | 'scrape' | 'push' | 'fold' | 'shatter'
      const u = ((a.at as number | undefined) ?? 0) / v.beats
      const radius = (a.radius as number | undefined) ?? 0.12
      const amount = (a.amount as number | undefined) ?? 0.6
      const spot = a.pitch === undefined ? null : spotOf(a.pitch as string | number, v, world).v
      const length = Math.min(1, ((a.beats as number | undefined) ?? v.beats) / v.beats)
      if (how === 'fold') await perform('hand', [{ after: 0.2, at: { vessel: v.id, u, v: 0.5 }, run: () => workshop.fold(v.id) }], 0.3)
      else if (how === 'shatter') {
        const at = { u: u % 1, v: spot ?? 0.45 }
        await perform('hand', [{ after: 0.2, at: { vessel: v.id, ...at }, run: () => void workshop.shatter(v.id, amount, at) }], 0.3)
      } else if (how === 'push') {
        const du = ((a.by_beats as number | undefined) ?? 0) / v.beats
        const dv = ((a.by_semitones as number | undefined) ?? 0) / 12 / octaves(v.height)
        if (du === 0 && dv === 0) throw new Error('by_beats か by_semitones で、どちらへ動かすかを書いてください')
        const from = { u: u % 1, v: spot ?? 0.5 }
        await perform('hand', Array.from({ length: 14 }, (_, i) => ({
          after: 0.045, at: { vessel: v.id, u: from.u + (du * (i + 1)) / 14, v: Math.max(0, Math.min(1, from.v + (dv * (i + 1)) / 14)) },
          run: () => workshop.push(v.id, { u: from.u + (du * i) / 14, v: Math.max(0, Math.min(1, from.v + (dv * i) / 14)) }, du / 14, dv / 14, radius),
        })), radius * v.height)
      } else if (how === 'scrape' && spot === null) {
        // Straight edges: a rest should be silent from the first to the last moment.
        const pieces = Math.max(1, Math.ceil(length * 12))
        await perform('void', Array.from({ length: pieces }, (_, i) => ({
          after: 0.05, at: { vessel: v.id, u: u + (length * (i + 1)) / pieces, v: 0.2 + 0.6 * ((i % 4) / 3) },
          run: () => wipe(v.id, Array.from({ length: CLAYS }, (_, c) => c), u + (length * i) / pieces, u + (length * (i + 1)) / pieces, 0, 1),
        })), 0.2)
      } else {
        const heights = spot === null ? [0.12, 0.37, 0.62, 0.87] : [spot]
        const r = spot === null ? Math.max(radius, 0.16) : radius
        const pieces = Math.max(1, Math.ceil(length * 24))
        const acts = heights.flatMap((h) => Array.from({ length: pieces }, (_, i) => {
          const at = { u: (u + (length * (i + 0.5)) / pieces) % 1, v: h }
          return {
            at: { vessel: v.id, ...at },
            run: () => (how === 'smooth' ? workshop.smooth(v.id, at, r, amount) : workshop.scrape(v.id, at, r, amount)),
          }
        }))
        await perform(how === 'smooth' ? 'water' : 'void', paced(acts), r * v.height)
      }
      return `こねました。\n${vesselInWords(v, world, sound.runtime())}`
    },

    async fire(a) {
      const v = find(a.vessel)
      const lit = a.lit as boolean
      await perform('fire', [{
        after: 0, at: { vessel: v.id, u: 0, v: 0.95 },
        run() {
          if (a.burn !== undefined) workshop.setBurn(v.id, a.burn as number)
          workshop.kindle(v.id, lit)
          sound.ignite(v.id, lit)
        },
      }])
      return `${v.name}${lit ? 'に火を入れました' : 'の火を消しました'}。${v.burn > 0 ? `${v.burn} 周で燃え尽きます。` : ''}`
    },

    async connect(a) {
      const [from, to] = [find(a.from), find(a.to)]
      const kind = a.kind as LinkKind
      if (from === to && kind !== 'fire') throw new Error('自分自身へ結べるのは火だけです')
      let made = false
      await perform(kind, [{
        after: 0.2, at: { vessel: from.id, u: 0, v: 0.9 },
        run() {
          const amount = a.amount as number | undefined
          const link = kind === 'fire'
            ? workshop.trail(from.id, to.id, from === to || a.beats === undefined ? undefined : grooveOf(from, to, a.beats as number))
            : kind === 'water' ? workshop.pour(from.id, to.id, amount) : workshop.blow(from.id, to.id, (a.zone as Zone | undefined) ?? 'rim', amount)
          made = link !== null
          if (link && kind === 'fire' && amount !== undefined) workshop.setLinkAmount(link.id, amount)
        },
      }])
      if (!made) throw new Error('結び目が多すぎます。cut でどれかを切ってください')
      const note = kind === 'fire' ? `\n${from.name}は ${from.burn} 周で燃え尽きて、火が移ります。` : ''
      return `結びました。${note}\n${linksInWords(world)}`
    },

    async cut(a) {
      const [from, to] = [find(a.from), find(a.to)]
      const link = world.links.find((l) => l.kind === a.kind && l.from === from.id && l.to === to.id)
      if (!link) throw new Error(`その結び目はありません。\n${linksInWords(world)}`)
      await perform('void', [{ after: 0, at: { vessel: from.id, u: 0, v: 0.5 }, run: () => workshop.cut(link.id) }])
      return `切りました。\n${linksInWords(world)}`
    },

    async tear(a) {
      const v = find(a.vessel)
      const at = { u: (a.at as number) / v.beats % 1, v: spotOf(a.pitch as string | number, v, world).v }
      const [fx, fz] = freeSpot(world, 2)
      const radius = (a.radius as number | undefined) ?? 0.15
      let piece: Vessel | null = null
      await perform('earth', [{
        after: 0.15, at: { vessel: v.id, ...at },
        run() {
          piece = workshop.tear(v.id, at, radius, (a.x as number | undefined) ?? fx, (a.z as number | undefined) ?? fz)
          if (piece && a.name) workshop.rename(piece.id, a.name as string)
          if (piece && v.kindled) sound.ignite(piece.id, true)
        },
      }], radius * v.height)
      const made = piece as Vessel | null
      if (!made) throw new Error('これ以上は置けません')
      return `ちぎりました。\n${vesselInWords(made, world, sound.runtime())}`
    },

    async copy(a) {
      const v = find(a.vessel)
      const [fx, fz] = freeSpot(world, v.beats)
      let twin: Vessel | null = null
      await perform('hand', [{
        after: 0.15, at: { vessel: v.id, u: 0, v: 0.05 },
        run() {
          twin = workshop.copy(v.id, (a.x as number | undefined) ?? fx, (a.z as number | undefined) ?? fz)
          if (!twin) return
          if (a.name) workshop.rename(twin.id, a.name as string)
          const lit = (a.lit as boolean | undefined) ?? v.kindled
          workshop.kindle(twin.id, lit)
          if (lit) sound.ignite(twin.id, true)
        },
      }], 0.3)
      const made = twin as Vessel | null
      if (!made) throw new Error('これ以上は置けません。sink で一つ床に還すか、merge で重ねてください')
      return `写しました。\n${vesselInWords(made, world, sound.runtime())}`
    },

    async merge(a) {
      const [into, other] = [find(a.into), find(a.other)]
      if (into === other) throw new Error('同じ器どうしは重ねられません')
      await perform('hand', [{ after: 0.2, at: { vessel: into.id, u: 0, v: 0.5 }, run: () => workshop.merge(into.id, other.id) }], 0.3)
      return `重ねました。\n${vesselInWords(into, world, sound.runtime())}`
    },

    async move(a) {
      const v = find(a.vessel)
      const [x, z] = [v.x, v.z]
      await perform('hand', slide({ vessel: v.id, u: 0, v: 0.05 }, 24, 0.6, (t) =>
        workshop.move(v.id, x + ((a.x as number) - x) * t, z + ((a.z as number) - z) * t)))
      return `${v.name}を x ${v.x.toFixed(2)}、z ${v.z.toFixed(2)} に置きました。`
    },

    async sink(a) {
      const v = find(a.vessel)
      await perform('void', [{ after: 0.2, at: { vessel: v.id, u: 0, v: 0.05 }, run: () => workshop.sink(v.id) }])
      return `${v.name}を床に還しました。undo で戻せます。`
    },

    async world(a) {
      const { bpm, space, dusk } = world
      await perform('wind', [
        {
          after: 0,
          run() {
            if (a.title !== undefined) workshop.retitle(a.title as string)
            if (a.scale !== undefined || a.root !== undefined) workshop.tune((a.scale as ScaleId | undefined) ?? world.scale, a.root as number | undefined)
            if (a.dusk_follows_fire) workshop.setDusk(null)
          },
        },
        ...slide(undefined, 12, 0.6, (t) => {
          if (a.bpm !== undefined) workshop.setTempo(bpm + ((a.bpm as number) - bpm) * t)
          if (a.space !== undefined) workshop.setSpace(space + ((a.space as number) - space) * t)
          if (a.dusk !== undefined && !a.dusk_follows_fire) workshop.setDusk((dusk ?? 0.5) + ((a.dusk as number) - (dusk ?? 0.5)) * t)
        }),
      ])
      return `部屋を変えました。\n${roomInWords(world, sound.runtime())}`
    },

    async play(a) {
      if (a.on) sound.play()
      else sound.stop()
      const unlit = a.on && !world.vessels.some((v) => v.kindled) ? '（始めに燃える器がありません。fire で一つ灯してください）' : ''
      return `${a.on ? '頭から始めました' : '火を消して止めました'}。${unlit}${a.on ? silentStill() : ''}`
    },

    async say(a) {
      const [x, z] = freeSpot(world, 1)
      room.say(a.text as string, x, z)
      return '床に刻みました。'
    },

    async undo(a) {
      const wanted = (a.steps as number | undefined) ?? 1
      // Whatever is still under way belongs to the past that is being undone.
      ghost.yield()
      ghost.resume()
      let done = 0
      undoing = true
      while (done < wanted && mine > 0 && workshop.undo()) {
        mine--
        done++
      }
      undoing = false
      if (done === 0) throw new Error('戻せる手がありません。これより前は人の手なので、戻すなら人に頼んでください')
      return `${done} 手戻しました。${done < wanted ? 'これより前は人の手なので、戻していません。' : ''}\n${worldInWords(world, sound.runtime())}`
    },

    /** Not announced: the server fetches the piece with this to listen to it. */
    async world_file() {
      return { text: '', world: await packWorld(world) }
    },
  }

  return {
    async call(name, args) {
      const tool = Object.hasOwn(tools, name) ? tools[name] : undefined
      if (!tool) throw new Error(`「${name.slice(0, 40)}」という道具はありません`)
      const spec = toolSpec(name)
      const answer = await tool(spec ? check(spec, args) : {})
      return typeof answer === 'string' ? { text: answer } : answer
    },
  }
}
