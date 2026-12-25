import { type App, createApp } from './app/app.ts'
import { plugAudience } from './app/audience.ts'
import { createSoundHost } from './audio/host.ts'
import { plugGrow } from './grow/plug.ts'
import { plugKiln } from './kiln/plug.ts'
import { connectHands } from './link/client.ts'
import { plugPieces } from './pieces/plug.ts'
import { createTrace } from './trace/trace.ts'
import { createView } from './view/view.ts'

declare global {
  interface Window {
    /** For the AI's hands, for tests, and for whoever opens the console. */
    guraph?: App
  }
}

const part = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const app = await createApp({
  stage: part<HTMLCanvasElement>('stage'),
  trace: part<HTMLCanvasElement>('trace'),
  words: part('words'),
  createSoundHost,
  createView,
  createTrace,
})
plugGrow(app)
plugPieces(app)
plugKiln(app)
plugAudience(app, { createView, createTrace })
connectHands(app, part<HTMLCanvasElement>('trace'))
window.guraph = app
