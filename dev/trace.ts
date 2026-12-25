import { createSoundHost } from '../src/audio/host.ts'
import { type FrameState, SCAN_SPEED } from '../src/core/contract.ts'
import { fixtureWorld } from '../src/core/fixture.ts'
import { HOVER, radiusAt } from '../src/core/geometry.ts'
import type { Vec3 } from '../src/core/math.ts'
import { createWorkshop } from '../src/core/workshop.ts'
import { lens } from '../src/trace/project.ts'
import { createTrace } from '../src/trace/trace.ts'

// Silhouettes stand in for the view, so that the overlay can be judged by itself. ?dusk=0 shows it on white.
const query = new URLSearchParams(location.search)
const dusk = Number(query.get('dusk') ?? 1)
const workshop = createWorkshop(fixtureWorld())
const sound = createSoundHost()
sound.attach(workshop)
sound.play()
const stage = document.querySelector<HTMLCanvasElement>('#stage')!
const pen = stage.getContext('2d')!
const trace = createTrace(document.querySelector<HTMLCanvasElement>('#trace')!, workshop)
trace.density = Number(query.get('density') ?? 1)
const frame: FrameState = {
  time: 0, dt: 0, dusk, runtime: sound.runtime(), hover: null, draft: null, mound: null, poses: new Map(), tiles: [], engravings: [],
  camera: { target: [0, 0.95, 0], yaw: 0.02, pitch: 0.045, distance: 8.4, fov: 0.105 },
  contacts: query.has('touch') ? [{ vessel: 1, angle: 0.03, v: 0.62, radius: 0.12, pressure: 0.7, element: 'earth' }] : [],
  scans: [],
}
let last = performance.now()
const draw = (now: number): void => {
  frame.dt = Math.min(0.05, (now - last) / 1000)
  frame.time += frame.dt
  last = now
  frame.runtime = sound.runtime()
  for (const s of frame.scans) s.radius += SCAN_SPEED * frame.dt
  frame.scans = frame.scans.filter((s) => s.radius < 14)
  const [w, h, dpr] = [innerWidth, innerHeight, devicePixelRatio]
  stage.width = w * dpr
  stage.height = h * dpr
  pen.setTransform(dpr, 0, 0, dpr, 0, 0)
  pen.fillStyle = dusk > 0.4 ? '#05070c' : '#e9edf1'
  pen.fillRect(0, 0, w, h)
  const spot = lens(frame.camera, w, h)
  for (const v of workshop.world.vessels) {
    pen.beginPath()
    for (const side of [-1, 1])
      for (let i = 0; i <= 40; i++) {
        const t = side < 0 ? i / 40 : 1 - i / 40
        const p = spot([v.x + side * radiusAt(v.profile, t), HOVER + t * v.height, v.z] as Vec3)
        pen.lineTo(p.x, p.y)
      }
    pen.fillStyle = dusk > 0.4 ? '#141a26' : '#cdd6de'
    pen.fill()
  }
  trace.draw(frame, w, h, dpr)
  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
Object.assign(window, { frame, scan: () => frame.scans.push({ x: 0, z: 3, radius: 0, strength: 1 }), sound, workshop, trace })
