import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, test } from 'vitest'
import { createMcp } from '../../server/mcp.ts'
import { TOOLS } from '../../src/link/catalog.ts'
import { bench } from './bench.ts'

/** An AI on one side, a room without a page on the other. */
async function meet() {
  const room = bench()
  const { touch, ghost } = room
  const server = createMcp({
    async ask(tool, args) {
      const clock = setInterval(() => ghost.step(0.5), 1)
      try {
        return await touch.call(tool, args)
      } finally {
        clearInterval(clock)
      }
    },
  })
  const client = new Client({ name: 'test', version: '0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args })
    const content = r.content as { type: string; text?: string; data?: string; mimeType?: string }[]
    return { failed: r.isError === true, text: content[0]?.text ?? '', content }
  }
  return { ...room, client, call }
}

describe('an AI that has never seen GuRaph', () => {
  test('is told what it is, and is offered every tool with a full description', async () => {
    const { client } = await meet()
    expect(client.getInstructions()).toContain('GuRaph')
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name))
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(8)
      for (const [key, p] of Object.entries(t.inputSchema.properties ?? {})) expect((p as { description?: string }).description, `${t.name}.${key}`).toBeTruthy()
    }
  })

  test('can make a small piece, hear what is wrong with it, and put it right', async () => {
    const { call, world } = await meet()
    expect((await call('listen')).text).toMatch(/器がまだ一つもありません/)
    await call('world', { bpm: 72, scale: 'ritsu', root: 2, space: 0.7, title: '試し' })
    await call('raise', { clay: 'jade', name: '霧', beats: 8 })
    expect((await call('listen')).text).toMatch(/滑らかなまま/)
    await call('lay', { vessel: '霧', clay: 'jade', lines: { D3: '--------', A3: '--------', E4: '....5---' } })
    await call('raise', { clay: 'glass', name: '雫', beats: 5 })
    await call('lay', { vessel: '雫', clay: 'glass', lines: { A5: '9....|..6..', E5: '...7.|....4' } })
    const heard = await call('listen', { beats: 16, picture: true })
    expect(heard.failed).toBe(false)
    expect(heard.text).toMatch(/LUFS/)
    expect(heard.text).toMatch(/霧.*雫|雫.*霧/)
    expect(heard.text).toMatch(/A3|D3/)
    expect(heard.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' })
    expect(Buffer.from(heard.content[1]!.data!, 'base64').subarray(1, 4).toString()).toBe('PNG')
    expect((await call('look')).text).toMatch(/試し/)
    expect(world.vessels).toHaveLength(2)
    expect((await call('undo')).text).toMatch(/1 手戻しました/)
  })

  test('gets mistakes back as words, not as a broken connection', async () => {
    const { call } = await meet()
    expect(await call('look', { vessel: 'どこにもない' })).toMatchObject({ failed: true, text: expect.stringContaining('ありません') })
    expect(await call('raise', { clay: 'wood' })).toMatchObject({ failed: true })
    expect(await call('raise', { clay: 'glass' })).toMatchObject({ failed: false })
    expect(await call('lay', { vessel: 1, clay: 'glass', lines: { C9: '9' } })).toMatchObject({ failed: true, text: expect.stringContaining('壁の外') })
  })
})
