import { clamp, ease, lerp } from '../core/math.ts'

/** How bright the picture is behind any point of the screen. */
export interface Gauge {
  /** CSS pixels in, 0 black … 1 white out. Follows the picture with a short delay, so that ink on top of it never flickers. */
  at(x: number, y: number): number
  /** Has to run in the same task as the drawing: afterwards the browser may have taken the picture away. */
  read(dt: number, width: number, height: number): void
}

const [ACROSS, DOWN] = [16, 10]
/** Halvings between what is copied and what is read. */
const LEVELS = 3
const EVERY = 0.12
/** A unit the view does not use. */
const UNIT = 31

/**
 * Measures the picture itself. Working it out from the time of day was rejected: the sky is black above the horizon and
 * white on it, and a projection can light up any part of either. Reading the pixels straight back was rejected as well,
 * it makes the page wait for the GPU; here the answer is picked up a few frames later.
 */
export function createGauge(canvas: HTMLCanvasElement, start: number): Gauge {
  const gl = canvas.getContext('webgl2')
  const wanted = new Float32Array(ACROSS * DOWN).fill(start)
  const shown = Float32Array.from(wanted)
  let [width, height] = [1, 1]
  const at = (x: number, y: number): number => {
    const gx = clamp((x / width) * ACROSS - 0.5, 0, ACROSS - 1)
    const gy = clamp((1 - y / height) * DOWN - 0.5, 0, DOWN - 1)
    const [i, j] = [Math.min(ACROSS - 2, Math.floor(gx)), Math.min(DOWN - 2, Math.floor(gy))]
    const row = (r: number): number => lerp(shown[r * ACROSS + i]!, shown[r * ACROSS + i + 1]!, gx - i)
    return lerp(row(j), row(j + 1), gy - j)
  }
  if (!gl) return { at, read() {} }

  const texture = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0 + UNIT)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texStorage2D(gl.TEXTURE_2D, LEVELS + 1, gl.RGBA8, ACROSS << LEVELS, DOWN << LEVELS)
  const [copied, small] = [gl.createFramebuffer(), gl.createFramebuffer()]
  for (const [target, level] of [[copied, 0], [small, LEVELS]] as const) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, level)
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  const bytes = new Uint8Array(ACROSS * DOWN * 4)
  // A parcel is used once: Chrome drops its fast path for a buffer that is written a second time.
  let parcel: WebGLBuffer | null = null
  let onItsWay: WebGLSync | null = null
  let since = EVERY

  function collect(sync: WebGLSync): void {
    if (gl!.getSyncParameter(sync, gl!.SYNC_STATUS) !== gl!.SIGNALED) return
    gl!.deleteSync(sync)
    onItsWay = null
    gl!.bindBuffer(gl!.PIXEL_PACK_BUFFER, parcel)
    gl!.getBufferSubData(gl!.PIXEL_PACK_BUFFER, 0, bytes)
    gl!.bindBuffer(gl!.PIXEL_PACK_BUFFER, null)
    gl!.deleteBuffer(parcel)
    for (let i = 0; i < wanted.length; i++) wanted[i] = (0.2126 * bytes[4 * i]! + 0.7152 * bytes[4 * i + 1]! + 0.0722 * bytes[4 * i + 2]!) / 255
  }

  function send(): void {
    gl!.bindFramebuffer(gl!.READ_FRAMEBUFFER, null)
    gl!.bindFramebuffer(gl!.DRAW_FRAMEBUFFER, copied)
    gl!.blitFramebuffer(0, 0, gl!.drawingBufferWidth, gl!.drawingBufferHeight, 0, 0, ACROSS << LEVELS, DOWN << LEVELS, gl!.COLOR_BUFFER_BIT, gl!.LINEAR)
    gl!.activeTexture(gl!.TEXTURE0 + UNIT)
    gl!.bindTexture(gl!.TEXTURE_2D, texture)
    gl!.generateMipmap(gl!.TEXTURE_2D)
    gl!.bindFramebuffer(gl!.READ_FRAMEBUFFER, small)
    parcel = gl!.createBuffer()
    gl!.bindBuffer(gl!.PIXEL_PACK_BUFFER, parcel)
    gl!.bufferData(gl!.PIXEL_PACK_BUFFER, bytes.length, gl!.STREAM_READ)
    gl!.readPixels(0, 0, ACROSS, DOWN, gl!.RGBA, gl!.UNSIGNED_BYTE, 0)
    gl!.bindBuffer(gl!.PIXEL_PACK_BUFFER, null)
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null)
    onItsWay = gl!.fenceSync(gl!.SYNC_GPU_COMMANDS_COMPLETE, 0)
    since = 0
  }

  return {
    at,
    read(dt, w, h) {
      ;[width, height] = [w, h]
      since += dt
      if (gl.isContextLost()) return
      if (onItsWay) collect(onItsWay)
      else if (since >= EVERY) send()
      for (let i = 0; i < shown.length; i++) shown[i] = ease(shown[i]!, wanted[i]!, 6, dt)
    },
  }
}
