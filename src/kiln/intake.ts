import type { App } from '../app/app.ts'
import type { Vessel } from '../core/contract.ts'
import { columnAt, eyeOf } from '../core/geometry.ts'
import { TAU } from '../core/math.ts'
import { LIMITS } from '../core/workshop.ts'
import type { Hit } from '../hands/pick.ts'
import type { Sound } from './engrave-audio.ts'
import { FINE, type Picture, SLOW } from './engrave-image.ts'
import { type Relief, type Wall, nameOf, press, vesselAt, wallOf } from './engrave.ts'
import { type Helper, hire } from './hire.ts'
import { RATE } from './length.ts'

/** Bytes. More than this is neither a loop nor a picture. */
const LARGEST = 3e8
/** Seconds. Of what lasts longer only so much is opened: enough for a loop, however late it begins. */
const LONG = 600
/** Milliseconds after which silence would look like nothing is happening. */
const PATIENCE = 500

/** One kind of thing that can be made into relief. */
interface Craft {
  takes(file: File): boolean
  /** What is said while it takes a while. */
  busy: string
  /** What is said when there is nothing in it. */
  empty: string
  work(file: File, wall: Wall, at: Hit, helper: Helper, app: App): Promise<(Relief & { remark?: string }) | null>
}

const SOUNDS: Craft = {
  takes: ({ type, name }) => /^(audio|video)\//.test(type) || /\.(wav|aiff?|caf|flac|mp3|m4a|aac|ogg|opus|weba)$/i.test(name),
  busy: '聴いています',
  empty: '音が見つかりませんでした',
  async work(file, wall, _at, helper) {
    const longest = (LIMITS.beats[1] * 60) / wall.bpm
    const engraving = await helper.ask('sound', { sound: await decode(file, 1.2 * longest + 1), wall })
    if (!engraving) return null
    const { beats, cut, tempo } = engraving
    return { ...engraving, remark: cut ? `長いので、はじめの ${beats} 拍を刻みました` : tempo ? `${Number(tempo.toFixed(1))} BPM の ${beats} 拍として刻みました` : undefined }
  },
}
const PICTURES: Craft = {
  takes: ({ type }) => type.startsWith('image/'),
  busy: '見ています',
  empty: '線が見つかりませんでした',
  // On a wall that is there already it goes where it was dropped, on a new one where it can be seen.
  work: async (file, wall, at, helper, app) => helper.ask('picture', { picture: await see(file), wall, u: at.kind === 'vessel' ? at.u : facing(app, at) }),
}
const CRAFTS: readonly Craft[] = [PICTURES, SOUNDS]

/** Files that are dropped into the room go into the wall they fall on, or raise a new one. */
export function plugIntake(app: App): void {
  app.receivers.push(async (file, at) => {
    const craft = CRAFTS.find((c) => c.takes(file))
    if (!craft) return false
    if (file.size > LARGEST) throw new Error('大きすぎて器に入りません')
    const slow = setTimeout(() => app.menu.remark(craft.busy), PATIENCE)
    const helper = hire()
    try {
      const { world } = app.workshop
      const relief = await craft.work(file, wallOf(world, vesselAt(world, at)), at, helper, app)
      if (!relief) throw new Error(craft.empty)
      // Looked for again: while it was being worked on, the vessel may have been moved, marked or sunk.
      if (!settle(app, vesselAt(world, at), at, relief, nameOf(file.name))) throw new Error('これ以上は置けません')
      if (relief.remark) app.menu.remark(relief.remark)
    } finally {
      clearTimeout(slow)
      helper.dismiss()
    }
    return true
  })
}

/** The column of a new vessel that will be turned towards the camera. All wheels turn, whether they burn or not. */
function facing({ camera, frame: { runtime } }: App, at: Hit): number {
  const [x, , z] = eyeOf(camera)
  const [fromX, fromZ] = at.kind === 'ground' ? [at.x, at.z] : [0, 0]
  return columnAt(Math.atan2(x - fromX, z - fromZ) / TAU, 0.5, 0, runtime.beat / SLOW)
}

/** Puts it into the room and, if anything burns there, sets it going. */
export function settle(app: App, vessel: Vessel | null, at: Hit, relief: Relief, name: string): Vessel | null {
  const { workshop, sound, hands, frame: { runtime } } = app
  const burns = runtime.playing || [...runtime.vessels.values()].some((v) => v.burning)
  workshop.begin()
  let pot: Vessel | null
  try {
    pot = press(workshop, vessel, at, relief, name)
    if (pot && !vessel && burns) workshop.kindle(pot.id, true)
  } finally {
    workshop.commit()
  }
  if (!pot || vessel) return pot
  if (burns) sound.ignite(pot.id, true)
  // Dropped into the air, it stands wherever there was room, which may be out of sight.
  if (at.kind !== 'ground') hands.beholdAll()
  return pot
}

/** The beginning of the sound, and no more of it than fits around a wall: an hour of music would be a gigabyte. */
async function decode(file: File, seconds: number): Promise<Sound> {
  const open = async (part: Blob): Promise<AudioBuffer> => new OfflineAudioContext(1, 1, RATE).decodeAudioData(await part.arrayBuffer())
  const whole = await lengthOf(file)
  // Most files can be cut anywhere. Those that keep their table of contents at the end have to be opened as they are.
  const buffer = await (whole > LONG ? open(file.slice(0, Math.ceil((file.size * LONG) / whole))).catch(() => open(file)) : open(file)).catch(() => {
    throw new Error('この音は開けませんでした')
  })
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i))
  const begins = Math.min(...channels.map((c) => c.findIndex((x) => Math.abs(x) > 1e-3)).map((i) => (i < 0 ? Infinity : i)))
  const [left, right = null] = channels.map((c) => c.slice(0, begins + seconds * RATE)) as [Float32Array, Float32Array?]
  return { left, right, rate: RATE }
}

/** Seconds, or NaN for what an element cannot play. Decoding alone would tell, but only once all of it lies in memory. */
function lengthOf(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const probe = new Audio()
    probe.preload = 'metadata'
    probe.onloadedmetadata = probe.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(probe.duration)
    }
    probe.src = url
  })
}

/** An element instead of `createImageBitmap`: only that one can draw SVG, and it turns photographs the right way up. */
async function see(file: File): Promise<Picture> {
  const image = new Image()
  const url = URL.createObjectURL(file)
  try {
    image.src = url
    await image.decode()
    const [high, broad] = [image.naturalHeight || FINE[0], image.naturalWidth || FINE[0]]
    const scale = Math.min(FINE[0] / high, FINE[1] / broad)
    const [width, height] = [Math.max(1, Math.round(broad * scale)), Math.max(1, Math.round(high * scale))]
    const pen = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
    pen.imageSmoothingQuality = 'high'
    pen.drawImage(image, 0, 0, width, height)
    return { data: pen.getImageData(0, 0, width, height).data, width, height }
  } catch {
    throw new Error('この絵は開けませんでした')
  } finally {
    URL.revokeObjectURL(url)
  }
}
