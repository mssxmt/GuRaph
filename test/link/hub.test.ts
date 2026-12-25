import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { WebSocket } from 'ws'
import { type Hub, startHub } from '../../server/hub.ts'
import { NoPage, dial, reach } from '../../server/line.ts'

const open: { close(): unknown }[] = []
afterEach(async () => {
  for (const o of open.splice(0).reverse()) await o.close()
})
const keep = <T extends { close(): unknown }>(x: T): T => {
  open.push(x)
  return x
}

function site(): string {
  const home = mkdtempSync(join(tmpdir(), 'guraph-'))
  mkdirSync(join(home, 'dist', 'assets'), { recursive: true })
  writeFileSync(join(home, 'dist', 'index.html'), '<title>器</title>')
  writeFileSync(join(home, 'dist', 'assets', 'a.js'), 'export {}')
  writeFileSync(join(home, 'secret.txt'), '秘密')
  mkdirSync(join(home, 'dist-other'))
  writeFileSync(join(home, 'dist-other', 'secret.txt'), '秘密')
  symlinkSync(join(home, 'secret.txt'), join(home, 'dist', 'link.txt'))
  return join(home, 'dist')
}
const hubAt = async (root = site()): Promise<Hub> => keep(await startHub({ port: 0, root }))

/** fetch() tidies paths and headers before sending them; an attacker does not. */
const ask = (port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; body: string; type: string }> =>
  new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = ''
      res.setEncoding('utf8').on('data', (d: string) => (body += d)).on('end', () => resolve({ status: res.statusCode!, body, type: res.headers['content-type'] ?? '' }))
    })
    r.on('error', reject).end()
  })

const socketTo = (port: number, headers: Record<string, string>, path = '/hands'): Promise<WebSocket | number> =>
  new Promise((resolve) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers })
    s.on('error', () => {})
    s.once('unexpected-response', (_, res) => resolve(res.statusCode!))
    s.once('message', () => resolve(s))
  })

async function pageAt(port: number, work: (tool: string, args: unknown) => unknown | Promise<unknown>): Promise<WebSocket> {
  const s = (await socketTo(port, { origin: `http://127.0.0.1:${port}` })) as WebSocket
  s.on('message', async (data) => {
    const { id, tool, args } = JSON.parse(String(data)) as { id: number; tool: string; args: unknown }
    try {
      s.send(JSON.stringify({ id, ok: true, answer: await work(tool, args) }))
    } catch (e) {
      s.send(JSON.stringify({ id, ok: false, error: (e as Error).message }))
    }
  })
  return keep(s)
}

describe('the built page', () => {
  test('is served, and nothing outside its folder is', async () => {
    const { port } = await hubAt()
    expect(await ask(port, '/')).toMatchObject({ status: 200, body: '<title>器</title>', type: 'text/html; charset=utf-8' })
    expect(await ask(port, '/assets/a.js')).toMatchObject({ status: 200, type: 'text/javascript; charset=utf-8' })
    for (const path of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt', '/../dist-other/secret.txt', '/link.txt', '/none.js', '/assets', '//etc/passwd', '/%00', '/%zz']) {
      const { status, body } = await ask(port, path)
      expect(status, path).toBeGreaterThanOrEqual(400)
      expect(body, path).not.toContain('秘密')
    }
    expect((await ask(port, '/', {}, 'POST')).status).toBe(405)
  })
  test('is refused under any other name, so that no web site can point its own name here', async () => {
    const { port } = await hubAt()
    expect((await ask(port, '/', { host: `evil.example:${port}` })).status).toBe(403)
    expect((await ask(port, '/', { host: `localhost:${port}` })).status).toBe(200)
  })
  test('says how to build it when it has not been built', async () => {
    const { port } = await hubAt(join(tmpdir(), 'guraph-nowhere'))
    expect(await ask(port, '/')).toMatchObject({ status: 404, body: expect.stringContaining('npm run build') })
  })
})

describe('who may talk', () => {
  test('pages of other origins may not', async () => {
    const { port } = await hubAt()
    const refused: Record<string, string>[] = [
      { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `http://127.0.0.1:${port + 1}` }, { origin: '' },
      { origin: `http://evil.example:${port}`, host: `evil.example:${port}` },
    ]
    for (const headers of refused) expect(await socketTo(port, headers), JSON.stringify(headers)).toBe(403)
  })
  test('the page from here and programs on this machine may', async () => {
    const { port } = await hubAt()
    expect(keep((await socketTo(port, { origin: `http://127.0.0.1:${port}` })) as WebSocket)).toBeInstanceOf(WebSocket)
    expect(keep((await socketTo(port, {})) as WebSocket)).toBeInstanceOf(WebSocket)
  })
  test('at one address only; anywhere else they are turned away instead of being left waiting', async () => {
    const { port } = await hubAt()
    expect(await socketTo(port, {}, '/')).toBe(404)
    expect(await socketTo(port, {}, '//')).toBe(404)
  })
  test('and whoever hangs up while being turned away takes nobody down with him', async () => {
    const { port } = await hubAt()
    for (const path of ['/hands', '/elsewhere'])
      for (let i = 0; i < 30; i++)
        await new Promise<void>((done) => {
          const s = connect(port, '127.0.0.1', () => {
            const head = [`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'Origin: http://evil.example', 'Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==']
            s.write(`${head.join('\r\n')}\r\n\r\n`, () => done(void s.resetAndDestroy()))
          })
          s.on('error', () => {})
        })
    await new Promise((r) => setTimeout(r, 80))
    expect((await ask(port, '/')).status).toBe(200)
  })
})

describe('messages', () => {
  test('go to the page that was used last, and its answers come back to whoever asked', async () => {
    const { port } = await hubAt()
    const first = await pageAt(port, (tool) => ({ text: `一枚目 ${tool}` }))
    await pageAt(port, async (tool, args) => ({ text: `二枚目 ${tool} ${JSON.stringify(args)}` }))
    const [a, b] = [keep((await dial(port))!), keep((await dial(port))!)]
    const answers = await Promise.all([a.ask('look', { x: 1 }), b.ask('listen', {}), a.ask('say', { text: 'あ' })])
    expect(answers.map((r) => r.text)).toEqual(['二枚目 look {"x":1}', '二枚目 listen {}', '二枚目 say {"text":"あ"}'])
    first.send('{"awake":true}')
    await new Promise((r) => setTimeout(r, 30))
    expect((await a.ask('look', {})).text).toBe('一枚目 look')
  })
  test('that fail on the page fail for the one who asked, in the same words', async () => {
    const { port } = await hubAt()
    await pageAt(port, () => {
      throw new Error('その器はありません')
    })
    await expect(keep((await dial(port))!).ask('look', {})).rejects.toThrow('その器はありません')
  })
  test('without a page, or with a page that goes away, are answered at once', async () => {
    const { port } = await hubAt()
    const line = keep((await dial(port))!)
    await expect(line.ask('look', {})).rejects.toBeInstanceOf(NoPage)
    const page = await pageAt(port, () => new Promise(() => {}))
    const asked = line.ask('look', {})
    setTimeout(() => page.terminate(), 30)
    await expect(asked).rejects.toBeInstanceOf(NoPage)
  })
  test('that are broken or enormous hurt nobody else', async () => {
    const { port } = await hubAt()
    await pageAt(port, () => ({ text: '生きている' }))
    const rude = keep((await socketTo(port, {})) as WebSocket)
    for (const junk of ['', '{', 'null', '[]', '"x"', '{"id":{}}', '{"id":1}', '{"id":2,"tool":5}', JSON.stringify({ id: 3, tool: 'x'.repeat(1000) })]) rude.send(junk)
    rude.send(Buffer.alloc(25 * 1024 * 1024))
    await new Promise((r) => rude.once('close', r))
    // Bytes that are no WebSocket frame at all.
    const raw = keep(Object.assign(connect(port, '127.0.0.1'), { close() { raw.destroy() } }))
    raw.on('error', () => {})
    raw.write(`GET /hands HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
    raw.write(Buffer.from([0xff, 0xff, 0xff, 0xff, 1, 2, 3]))
    await new Promise((r) => setTimeout(r, 50))
    expect((await keep((await dial(port))!).ask('look', {})).text).toBe('生きている')
  })
})

describe('finding the room', () => {
  test('goes to the address where a page is open', async () => {
    const [empty, used] = [await hubAt(), await hubAt()]
    await pageAt(used.port, () => ({ text: 'ここ' }))
    const hands = keep(reach([empty.port, used.port]))
    expect((await hands.ask('look', {})).text).toBe('ここ')
    expect((await hands.ask('look', {})).text).toBe('ここ')
  })
  test('serves the built page itself when nobody does, and says where to open it', async () => {
    const taken = await startHub({ port: 0 })
    const { port } = taken
    await taken.close()
    const hands = keep(reach([port], site()))
    await expect(hands.ask('look', {})).rejects.toThrow(`http://127.0.0.1:${port}/`)
    await pageAt(port, () => ({ text: '開いた' }))
    expect((await hands.ask('look', {})).text).toBe('開いた')
  })
  test('says how to start when nothing has been built', async () => {
    await expect(keep(reach([1], join(tmpdir(), 'guraph-nowhere'))).ask('look', {})).rejects.toThrow(/npm run dev/)
  })
})
