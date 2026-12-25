import { type App, createApp } from './app/app.ts'
import { createSoundHost } from './audio/host.ts'
import { createSketch } from './hands/dev/sketch.ts'
import { createTrace } from './trace/trace.ts'

declare global {
  interface Window {
    /** For the AI's hands, for tests, and for whoever opens the console. */
    guraph?: App
  }
}

const part = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

window.guraph = await createApp({
  stage: part<HTMLCanvasElement>('stage'),
  trace: part<HTMLCanvasElement>('trace'),
  words: part('words'),
  createSoundHost,
  createView: createSketch,
  createTrace,
})
