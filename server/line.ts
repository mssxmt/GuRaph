import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import type { Answer } from '../src/link/touch.ts'
import { DIST, HANDS_PATH, HELLO, HUB_PORT, type Hub, startHub } from './hub.ts'

/** The development server carries the same exchange, so the hands work there too. */
const DEV_PORT = 4600
const KNOCK = 1500
const PATIENCE = 90_000

export class NoPage extends Error {}

export interface Line {
  readonly port: number
  readonly open: boolean
  ask(tool: string, args: unknown): Promise<Answer>
  close(): void
}

/** Resolves only if a GuRaph answers at this port: something else may well be listening there. */
export function dial(port: number, patience = PATIENCE): Promise<Line | null> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${HANDS_PATH}`, { handshakeTimeout: KNOCK, maxPayload: 32 * 1024 * 1024 })
    const waiting = new Map<number, { done(a: Answer): void; failed(e: Error): void; timer: NodeJS.Timeout }>()
    let count = 0
    let known = false
    const giveUp = setTimeout(() => socket.terminate(), KNOCK)
    const settle = (id: number): { done(a: Answer): void; failed(e: Error): void } | undefined => {
      const w = waiting.get(id)
      waiting.delete(id)
      clearTimeout(w?.timer)
      return w
    }
    socket.on('error', () => {})
    socket.on('close', () => {
      clearTimeout(giveUp)
      for (const id of [...waiting.keys()]) settle(id)?.failed(new Error('GuRaph との線が切れました。もう一度試してください'))
      resolve(null)
    })
    socket.on('message', (data) => {
      let m: Record<string, unknown>
      try {
        m = JSON.parse(String(data)) as Record<string, unknown>
      } catch {
        return
      }
      if (!known) {
        if (m.hello !== HELLO.hello) return socket.terminate()
        known = true
        clearTimeout(giveUp)
        resolve(line)
        return
      }
      const w = settle(Number(m.id))
      if (!w) return
      if (m.ok === true) w.done(m.answer as Answer)
      else w.failed(m.reason === 'no-page' ? new NoPage(String(m.error)) : new Error(String(m.error)))
    })
    const line: Line = {
      port,
      get open() {
        return socket.readyState === WebSocket.OPEN
      },
      ask(tool, args) {
        return new Promise((done, failed) => {
          const id = ++count
          const timer = setTimeout(() => settle(id)?.failed(new Error('返事がありません')), patience)
          waiting.set(id, { done, failed, timer })
          socket.send(JSON.stringify({ id, tool, args }))
        })
      },
      close: () => socket.close(),
    }
  })
}

export interface Reach {
  ask(tool: string, args: unknown): Promise<Answer>
  close(): Promise<void>
}

/** Finds the open GuRaph, wherever it is served from, and serves the built one itself when there is none. */
export function reach(ports: readonly number[] = [HUB_PORT, DEV_PORT], root = DIST): Reach {
  let line: Line | null = null
  let hub: Hub | null = null

  async function connected(): Promise<Line> {
    if (line?.open) return line
    const found = (await Promise.all(ports.map((p) => dial(p)))).filter((l) => l !== null)
    line = found[0] ?? null
    for (const other of found.slice(1)) other.close()
    if (line) return line
    if (!existsSync(join(root, 'index.html')))
      throw new NoPage(`GuRaph が起動していません。人に頼んで、このプロジェクトで npm run dev を実行し、http://127.0.0.1:${DEV_PORT}/ をブラウザで開いてもらってください`)
    hub ??= await startHub({ port: ports[0]!, root })
    line = await dial(hub.port)
    if (!line) throw new Error('GuRaph を起動できませんでした')
    return line
  }

  return {
    async ask(tool, args) {
      const l = await connected()
      try {
        return await l.ask(tool, args)
      } catch (error) {
        if (error instanceof NoPage) {
          // The page may be open at the other address.
          for (const p of ports) {
            if (p === l.port) continue
            const other = await dial(p)
            if (!other) continue
            try {
              const answer = await other.ask(tool, args)
              l.close()
              line = other
              return answer
            } catch (second) {
              other.close()
              if (!(second instanceof NoPage)) throw second
            }
          }
          throw new NoPage(`GuRaph のページが開いていません。人に頼んで http://127.0.0.1:${l.port}/ をブラウザで開いてもらってください`)
        }
        throw error
      }
    },
    async close() {
      line?.close()
      await hub?.close()
    },
  }
}
