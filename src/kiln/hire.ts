import type { Answer, Note, Order, Reply, Works } from './worker.ts'

/** Somebody who works in the next room, so that the wheels here keep turning. */
export interface Helper {
  ask<K extends keyof Works>(kind: K, order: Order<K>, note?: Note): Promise<Answer<K>>
  /** At once, in the middle of whatever it is doing. */
  dismiss(): void
}

export function hire(signal?: AbortSignal): Helper {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting: { resolve(answer: unknown): void; reject(error: unknown): void; note: Note | undefined }[] = []
  const fail = (error: unknown): void => waiting.splice(0).forEach((w) => w.reject(error))
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if ('note' in data) return waiting[0]?.note?.(data.note)
    const asked = waiting.shift()
    if ('error' in data) asked?.reject(new Error(data.error))
    else asked?.resolve(data.answer)
  }
  worker.onerror = (event) => fail(new Error(event.message || 'worker'))
  const helper: Helper = {
    ask: (kind, order, note) => new Promise((resolve, reject) => {
      signal?.throwIfAborted()
      waiting.push({ resolve: resolve as (answer: unknown) => void, reject, note })
      worker.postMessage({ kind, order })
    }),
    dismiss() {
      worker.terminate()
      fail(signal?.reason ?? new DOMException('dismissed', 'AbortError'))
    },
  }
  signal?.addEventListener('abort', () => helper.dismiss(), { once: true })
  return helper
}
