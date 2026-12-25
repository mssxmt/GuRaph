/**
 * Serves the built page to this machine only, and carries messages between AI hands and the open page.
 *
 *   node server/hub.ts            http://127.0.0.1:4661/
 */
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import type { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { type RawData, type WebSocket, WebSocketServer } from 'ws'

export const HUB_PORT = 4661
export const HANDS_PATH = '/hands'
export const HELLO = { hello: 'guraph', version: 1 } as const

/** Pictures and whole pieces travel through here; nothing larger does. */
const MOST_BYTES = 24 * 1024 * 1024
const PATIENCE = 60_000
const HEARTBEAT = 20_000

export interface Hub {
  readonly port: number
  close(): Promise<void>
}

/** Only this machine, and only by names that cannot be pointed here from outside (DNS rebinding). */
function isLocal(host: string | undefined): boolean {
  const name = host?.replace(/:\d+$/, '')
  return name === '127.0.0.1' || name === 'localhost'
}

/**
 * Browsers always say where a page comes from, so a missing origin means a program on this machine.
 * Any web site may try to open a socket to localhost; only the page served from this very address is let in.
 */
function roleOf(request: IncomingMessage): 'page' | 'ai' | null {
  const { host, origin } = request.headers
  if (!isLocal(host)) return null
  if (origin === undefined) return 'ai'
  return origin === `http://${host}` ? 'page' : null
}

/** Compared as it was sent: a URL parser throws on some of what may be asked for, and that would end the process. */
const isForHands = ({ url = '' }: IncomingMessage): boolean => url.split('?', 1)[0] === HANDS_PATH

interface Waiting {
  page: WebSocket
  answer(message: object): void
  timer: NodeJS.Timeout
}

/** Adds the message exchange to a server that already listens, be it our own or the development server. */
export function attachHub(server: Pick<Server, 'on' | 'off'>, patience = PATIENCE): { close(): void } {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MOST_BYTES })
  /** The page used last comes first. */
  const pages: WebSocket[] = []
  const waiting = new Map<number, Waiting>()
  const alive = new WeakMap<WebSocket, boolean>()
  let count = 0

  const send = (socket: WebSocket, message: object): void => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
  }
  const finish = (id: number, message: object): void => {
    const w = waiting.get(id)
    if (!w) return
    waiting.delete(id)
    clearTimeout(w.timer)
    w.answer(message)
  }

  function onPage(socket: WebSocket): void {
    pages.unshift(socket)
    socket.on('message', (data) => {
      const m = parse(data)
      if (!m) return
      if (m.awake === true) {
        pages.splice(pages.indexOf(socket), 1)
        pages.unshift(socket)
      }
      if (typeof m.id === 'number' && waiting.get(m.id)?.page === socket)
        finish(m.id, m.ok === true ? { ok: true, answer: m.answer } : { ok: false, error: String(m.error ?? '').slice(0, 2000) })
    })
    socket.on('close', () => {
      pages.splice(pages.indexOf(socket), 1)
      for (const [id, w] of waiting) if (w.page === socket) finish(id, { ok: false, reason: 'no-page', error: 'ページが閉じられました' })
    })
  }

  function onAi(socket: WebSocket): void {
    socket.on('message', (data) => {
      const m = parse(data)
      if (!m || (typeof m.id !== 'number' && typeof m.id !== 'string')) return
      const answer = (message: object): void => send(socket, { ...message, id: m.id })
      if (typeof m.tool !== 'string') return answer({ ok: false, error: '道具の名前がありません' })
      const page = pages[0]
      if (!page) return answer({ ok: false, reason: 'no-page', error: 'GuRaph のページが開いていません' })
      const id = ++count
      const timer = setTimeout(() => finish(id, { ok: false, error: '返事がありません。人が器に触っているか、ページが隠れています' }), patience)
      waiting.set(id, { page, answer, timer })
      send(page, { id, tool: m.tool, args: m.args ?? {} })
    })
  }

  const upgrade = (request: IncomingMessage, stream: Duplex, head: Buffer): void => {
    // Other sockets on the same server, such as the development server's own, are none of our business.
    if (!isForHands(request)) return
    stream.on('error', () => stream.destroy())
    const role = roleOf(request)
    if (!role) {
      stream.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, stream, head, (socket) => {
      alive.set(socket, true)
      socket.on('pong', () => alive.set(socket, true))
      // Without a listener a malformed frame would take the whole process down.
      socket.on('error', () => socket.terminate())
      if (role === 'page') onPage(socket)
      else onAi(socket)
      send(socket, HELLO)
    })
  }
  server.on('upgrade', upgrade)

  const beat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!alive.get(socket)) {
        socket.terminate()
        continue
      }
      alive.set(socket, false)
      socket.ping()
    }
  }, HEARTBEAT)
  beat.unref()

  return {
    close() {
      clearInterval(beat)
      server.off('upgrade', upgrade)
      for (const id of [...waiting.keys()]) finish(id, { ok: false, error: '閉じました' })
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
    },
  }
}

function parse(data: RawData): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(String(data))
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.guraph': 'application/json', '.wasm': 'application/wasm', '.map': 'application/json',
}
const POLICY = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "media-src 'self' blob:",
  "worker-src 'self' blob:", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ')

async function serve(root: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const refuse = (status: number, text: string): void => {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text)
  }
  if (!isLocal(request.headers.host)) return refuse(403, 'forbidden')
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'method not allowed')
  let path: string
  try {
    path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
  } catch {
    return refuse(400, 'bad request')
  }
  if (path.includes('\0')) return refuse(400, 'bad request')
  const base = await realpath(root).catch(() => null)
  if (!base) return refuse(404, 'まだ組み立てられていません。npm run build のあとで開き直してください')
  // Links inside the folder may point outside it, so the real place is what counts.
  const file = await realpath(join(base, path.endsWith('/') ? `${path}index.html` : path)).catch(() => null)
  if (!file || !file.startsWith(base + sep)) return refuse(404, 'not found')
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return refuse(404, 'not found')
  response.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': info.size, 'content-security-policy': POLICY,
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'cache-control': path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (request.method === 'HEAD') return void response.end()
  createReadStream(file).on('error', () => response.destroy()).pipe(response)
}

export const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)))

export async function startHub({ port = HUB_PORT, root = DIST } = {}): Promise<Hub> {
  const server = createServer((request, response) => {
    serve(root, request, response).catch(() => response.destroy())
  })
  const hands = attachHub(server)
  server.on('upgrade', (request, stream) => {
    if (isForHands(request)) return
    stream.on('error', () => stream.destroy())
    stream.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
  })
  await new Promise<void>((done, failed) => {
    server.once('error', failed)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', failed)
      done()
    })
  })
  return {
    port: (server.address() as AddressInfo).port,
    close() {
      hands.close()
      server.closeAllConnections()
      return new Promise((done) => server.close(() => done()))
    },
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.GURAPH_PORT ?? HUB_PORT)
  try {
    const hub = await startHub({ port })
    console.log(`GuRaph  http://127.0.0.1:${hub.port}/`)
  } catch (error) {
    const busy = (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
    console.error(busy ? `ポート ${port} は使われています。もう起動しているなら http://127.0.0.1:${port}/ を開いてください` : error)
    process.exitCode = 1
  }
}
