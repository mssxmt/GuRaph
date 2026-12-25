import { createSoundHost } from '../src/audio/host.ts'
import { fixtureWorld } from '../src/core/fixture.ts'
import { createWorkshop } from '../src/core/workshop.ts'

const workshop = createWorkshop(fixtureWorld())
const sound = createSoundHost()
sound.attach(workshop)
sound.play()
document.querySelector('#start')!.addEventListener('click', () => void sound.start())
const state = document.querySelector('#state')!
const frame = (): void => {
  const r = sound.runtime()
  state.textContent = [
    `running ${sound.running} · beat ${r.beat.toFixed(2)} · level ${r.level.toFixed(2)}`,
    ...[...r.vessels].map(([id, v]) =>
      `${workshop.vessel(id)?.name} phase ${v.phase.toFixed(3)} glow ${v.glow.toFixed(2)} level ${v.level.toFixed(2)} [${v.low.toFixed(2)} ${v.mid.toFixed(2)} ${v.high.toFixed(2)}]`),
  ].join('\n')
  requestAnimationFrame(frame)
}
frame()
Object.assign(window, { workshop, sound })
