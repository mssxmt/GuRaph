export type GL = WebGL2RenderingContext

/** Names the shader and quotes the offending lines: a bare "0:173" is useless when sources are glued together. */
function explain(name: string, source: string, log: string): Error {
  const lines = source.split('\n')
  const quoted = new Set<number>()
  for (const m of log.matchAll(/ERROR: \d+:(\d+)/g)) quoted.add(Number(m[1]))
  const excerpt = [...quoted].slice(0, 6).map((n) =>
    lines.slice(Math.max(0, n - 3), n + 1).map((l, i) => `${String(Math.max(1, n - 2) + i).padStart(5)} | ${l}`).join('\n'))
  return new Error(`shader "${name}"\n${log.trim()}\n${excerpt.join('\n  ···\n')}`)
}

export interface Program {
  readonly handle: WebGLProgram
  /** Whether it can be used without waiting for the compiler. */
  readonly ready: boolean
  use(): void
  i(name: string, value: number): void
  f(name: string, ...values: number[]): void
}

/**
 * Compiles a program in the background and points its samplers at fixed units. Whether that went well is only asked at its
 * first use: the question makes the browser finish this program before it starts on the next, and all of them in a row
 * kept the picture black for three seconds on the first day.
 */
export function createProgram(gl: GL, name: string, vertex: string, fragment: string, samplers: Readonly<Record<string, number>> = {}): Program {
  const make = (type: number, body: string): { shader: WebGLShader; source: string } => {
    const source = `#version 300 es\n${body}`
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    return { shader, source }
  }
  const handle = gl.createProgram()
  const parts = { vert: make(gl.VERTEX_SHADER, vertex), frag: make(gl.FRAGMENT_SHADER, fragment) }
  for (const { shader } of Object.values(parts)) gl.attachShader(handle, shader)
  gl.linkProgram(handle)
  let settled = false
  const settle = (): void => {
    settled = true
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS) && !gl.isContextLost()) {
      for (const [kind, { shader, source }] of Object.entries(parts))
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw explain(`${name}.${kind}`, source, gl.getShaderInfoLog(shader) ?? '')
      throw new Error(`program "${name}": ${gl.getProgramInfoLog(handle)}`)
    }
    for (const { shader } of Object.values(parts)) gl.deleteShader(shader)
    const block = gl.getUniformBlockIndex(handle, 'Scene')
    if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(handle, block, 0)
    gl.useProgram(handle)
    for (const [key, unit] of Object.entries(samplers)) gl.uniform1i(at(key), unit)
  }
  const cache = new Map<string, WebGLUniformLocation | null>()
  const at = (key: string): WebGLUniformLocation | null => {
    let loc = cache.get(key)
    if (loc === undefined) cache.set(key, (loc = gl.getUniformLocation(handle, key)))
    return loc
  }
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  return {
    handle,
    get ready() { return settled || !parallel || gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR) === true },
    use: () => (settled ? gl.useProgram(handle) : settle()),
    i: (key, value) => gl.uniform1i(at(key), value),
    f: (key, ...v) => {
      const loc = at(key)
      if (v.length === 1) gl.uniform1f(loc, v[0]!)
      else if (v.length === 2) gl.uniform2f(loc, v[0]!, v[1]!)
      else if (v.length === 3) gl.uniform3f(loc, v[0]!, v[1]!, v[2]!)
      else gl.uniform4f(loc, v[0]!, v[1]!, v[2]!, v[3]!)
    },
  }
}

/**
 * Writes into a texture by way of a buffer; write is called with the offset to hand over instead of the pixels.
 * Pixels that are handed over themselves are copied by the CPU, and ANGLE on Metal first waits until the GPU has finished
 * every frame that reads that texture. One small upload per frame was enough to make each frame wait for the one before.
 */
export function post(gl: GL, pixels: ArrayBufferView, write: (offset: number) => void): void {
  let buffer = parcels.get(gl)
  if (!buffer) {
    parcels.set(gl, (buffer = gl.createBuffer()))
    // A context that comes back is the same object, and takes nothing out of a buffer it had before.
    gl.canvas.addEventListener('webglcontextlost', () => parcels.delete(gl), { once: true })
  }
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer)
  gl.bufferData(gl.PIXEL_UNPACK_BUFFER, pixels, gl.STREAM_DRAW)
  write(0)
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
}
const parcels = new WeakMap<GL, WebGLBuffer>()

export interface TextureOptions {
  width: number
  height: number
  depth?: number
  levels?: number
  format: number
  target?: number
  filter?: number
  mip?: number
  wrapS?: number
  wrapT?: number
  wrapR?: number
}

export function createTexture(gl: GL, o: TextureOptions): WebGLTexture {
  const target = o.target ?? gl.TEXTURE_2D
  const texture = gl.createTexture()
  gl.bindTexture(target, texture)
  if (o.depth) gl.texStorage3D(target, o.levels ?? 1, o.format, o.width, o.height, o.depth)
  else gl.texStorage2D(target, o.levels ?? 1, o.format, o.width, o.height)
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, o.filter ?? gl.LINEAR)
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, o.mip ?? o.filter ?? gl.LINEAR)
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, o.wrapS ?? gl.CLAMP_TO_EDGE)
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, o.wrapT ?? gl.CLAMP_TO_EDGE)
  if (o.depth) gl.texParameteri(target, gl.TEXTURE_WRAP_R, o.wrapR ?? gl.CLAMP_TO_EDGE)
  return texture
}

export interface Target {
  width: number
  height: number
  framebuffer: WebGLFramebuffer
  color: WebGLTexture | null
  depth: WebGLTexture | null
  dispose(): void
}

export interface TargetOptions {
  width: number
  height: number
  format: number
  levels?: number
  samples?: number
  depth?: 'texture' | 'buffer'
  filter?: number
}

export function createTarget(gl: GL, o: TargetOptions): Target {
  const framebuffer = gl.createFramebuffer()
  const buffers: WebGLRenderbuffer[] = []
  let color: WebGLTexture | null = null
  let depth: WebGLTexture | null = null
  if (!o.samples) {
    color = createTexture(gl, {
      width: o.width, height: o.height, format: o.format, levels: o.levels ?? 1,
      filter: o.filter ?? gl.LINEAR, mip: (o.levels ?? 1) > 1 ? gl.LINEAR_MIPMAP_LINEAR : (o.filter ?? gl.LINEAR),
    })
    if (o.depth === 'texture')
      depth = createTexture(gl, { width: o.width, height: o.height, format: gl.DEPTH_COMPONENT24, filter: gl.NEAREST })
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  const buffer = (attachment: number, format: number): void => {
    const rb = gl.createRenderbuffer()
    buffers.push(rb)
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb)
    if (o.samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, o.samples, format, o.width, o.height)
    else gl.renderbufferStorage(gl.RENDERBUFFER, format, o.width, o.height)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, rb)
  }
  if (color) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0)
  else buffer(gl.COLOR_ATTACHMENT0, o.format)
  if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
  else if (o.depth) buffer(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24)
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
  if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`framebuffer incomplete: 0x${status.toString(16)}`)
  return {
    width: o.width, height: o.height, framebuffer, color, depth,
    dispose() {
      gl.deleteFramebuffer(framebuffer)
      if (color) gl.deleteTexture(color)
      if (depth) gl.deleteTexture(depth)
      for (const rb of buffers) gl.deleteRenderbuffer(rb)
    },
  }
}

/** Instances gathered anew every frame. */
export class Batch {
  data: Float32Array
  count = 0
  readonly stride: number
  readonly buffer: WebGLBuffer
  constructor(gl: GL, stride: number, capacity: number) {
    this.stride = stride
    this.data = new Float32Array(stride * capacity)
    this.buffer = gl.createBuffer()
  }
  push(...values: number[]): void {
    const o = this.count * this.stride
    if (o + this.stride > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2)
      bigger.set(this.data)
      this.data = bigger
    }
    this.data.set(values, o)
    this.count++
  }
  upload(gl: GL): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.count * this.stride), gl.DYNAMIC_DRAW)
  }
  /** Room for one instance of nothing, for a draw that only has to happen. */
  blank(gl: GL): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.stride * 4, gl.DYNAMIC_DRAW)
  }
}

/** A vertex array whose attributes advance once per instance. */
export function instanced(gl: GL, batch: Batch, sizes: readonly number[], first = 0, vao = gl.createVertexArray()): WebGLVertexArrayObject {
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer)
  let offset = 0
  sizes.forEach((size, k) => {
    gl.enableVertexAttribArray(first + k)
    gl.vertexAttribPointer(first + k, size, gl.FLOAT, false, batch.stride * 4, offset * 4)
    gl.vertexAttribDivisor(first + k, 1)
    offset += size
  })
  gl.bindVertexArray(null)
  return vao
}

/** Results arrive a few frames late; querying synchronously would stall the pipeline it is supposed to measure. */
export class GpuTimer {
  private readonly gl: GL
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null
  private readonly pending: { query: WebGLQuery; name: string }[] = []
  private open = false
  private readonly drain: () => void
  private readonly samples = new Map<string, number[]>()
  enabled = false

  constructor(gl: GL) {
    this.gl = gl
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    const dot = gl.createFramebuffer()
    const texture = gl.createTexture()
    const pixel = new Uint8Array(4)
    let ready = false
    // Passes overlap on a tiled GPU: the vertices of one are worked on during the pixels of another, and the time of each
    // would reach back to the start of the frame. Only an idle GPU between two passes keeps them apart.
    this.drain = () => {
      const [draw, read] = [gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)]
      gl.bindFramebuffer(gl.FRAMEBUFFER, dot)
      if (!ready) {
        const [unit, bound] = [gl.getParameter(gl.ACTIVE_TEXTURE), gl.getParameter(gl.TEXTURE_BINDING_2D)]
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
        gl.activeTexture(unit)
        gl.bindTexture(gl.TEXTURE_2D, bound)
        ready = true
      }
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
    }
  }

  clear(): void {
    this.samples.clear()
  }

  /** Milliseconds of everything timed since `clear`. The lower quartile: other programs on the same GPU only ever add to it. */
  get ms(): Record<string, number> {
    return Object.fromEntries([...this.samples].map(([name, all]) => [name, [...all].sort((a, b) => a - b)[all.length >> 2]!]))
  }

  /** Ends what was timed before: two of these queries cannot be open at once. */
  begin(name: string): void {
    this.end()
    if (!this.enabled || !this.ext || this.pending.length > 4096) return
    this.drain()
    const query = this.gl.createQuery()!
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query)
    this.pending.push({ query, name })
    this.open = true
  }

  end(): void {
    if (!this.open || !this.ext) return
    this.gl.flush()
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
    this.open = false
    this.drain()
  }

  poll(): void {
    const { gl, ext } = this
    if (!ext) return
    while (this.pending.length) {
      const { query, name } = this.pending[0]!
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break
      const ms = (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        const all = this.samples.get(name)
        if (all) all.push(ms)
        else this.samples.set(name, [ms])
      }
      gl.deleteQuery(query)
      this.pending.shift()
    }
  }
}
