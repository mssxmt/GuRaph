/**
 * The hands of an AI: an MCP server on stdio.
 *
 *   claude mcp add guraph -- node /path/to/GuRaph/server/mcp.ts
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { unpackWorld } from '../src/core/pack.ts'
import { INSTRUCTIONS, type Param, TOOLS } from '../src/link/catalog.ts'
import { spectrogram } from '../src/link/ear.ts'
import { inWords, measure, perform } from '../src/link/hear.ts'
import type { Answer } from '../src/link/touch.ts'
import { type Reach, reach } from './line.ts'
import { toPng } from './png.ts'

function schemaOf(param: Param): z.ZodType {
  const make = (): z.ZodType => {
    switch (param.type) {
      case 'number': {
        const n = z.number().min(param.min).max(param.max)
        return param.whole ? n.int() : n
      }
      case 'text': return z.string().max(param.max)
      case 'choice': return z.enum(param.of as [string, ...string[]])
      case 'flag': return z.boolean()
      case 'pitch':
      case 'vessel': return z.union([z.string(), z.number().int()])
      case 'list': return z.array(schemaOf(param.of)).min(param.min).max(param.max)
      case 'record': return z.record(z.string(), schemaOf(param.of))
      case 'group': return z.object(Object.fromEntries(Object.entries(param.fields).map(([k, p]) => [k, schemaOf(p)])))
    }
  }
  const schema = make().describe(param.about)
  return param.optional ? schema.optional() : schema
}

const PICTURE = { width: 1000, height: 420 }
/** Longer takes say little more and keep everybody waiting. */
const LONGEST_SECONDS = 45

async function listen(hands: Pick<Reach, 'ask'>, args: Record<string, unknown>): Promise<CallToolResult> {
  const { world: packed } = await hands.ask('world_file', {})
  const world = await unpackWorld(packed ?? '')
  if (args.vessel !== undefined) {
    const key = String(args.vessel).replace(/^#/, '')
    const alone = world.vessels.find((v) => String(v.id) === key || v.name === args.vessel)
    if (!alone) throw new Error(`「${String(args.vessel)}」という器はありません`)
    alone.kindled = true
    alone.burn = 0
    world.vessels = [alone]
    world.links = []
  }
  const seconds = Math.min(LONGEST_SECONDS, (((args.beats as number | undefined) ?? 32) * 60) / world.bpm)
  const take = perform(world, seconds)
  const content: CallToolResult['content'] = [{ type: 'text', text: inWords(world, take, measure(take, world.bpm)) }]
  if (args.picture) {
    const rgb = spectrogram(take.left.map((l, i) => (l + take.right[i]!) / 2), take.rate, PICTURE.width, PICTURE.height)
    content.push({ type: 'image', mimeType: 'image/png', data: toPng(rgb, PICTURE.width, PICTURE.height).toString('base64') })
  }
  return { content }
}

const shown = ({ text, picture }: Answer): CallToolResult => ({
  content: [{ type: 'text', text }, ...(picture ? [{ type: 'image' as const, mimeType: 'image/jpeg', data: picture }] : [])],
})

export function createMcp(hands: Pick<Reach, 'ask'>): McpServer {
  const server = new McpServer({ name: 'guraph', title: 'GuRaph', version: '1.0.0' }, { instructions: INSTRUCTIONS })
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title, description: tool.about,
        inputSchema: Object.fromEntries(Object.entries(tool.params).map(([key, param]) => [key, schemaOf(param)])),
        annotations: { readOnlyHint: !tool.changes, destructiveHint: tool.name === 'sink' || tool.name === 'merge', openWorldHint: false },
      },
      async (args: Record<string, unknown>): Promise<CallToolResult> => {
        try {
          return tool.name === 'listen' ? await listen(hands, args) : shown(await hands.ask(tool.name, args))
        } catch (error) {
          return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    )
  }
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.GURAPH_PORT)
  const hands = port ? reach([port]) : reach()
  const server = createMcp(hands)
  // The client closes the pipe when it is done; without this a hub of our own would keep the process alive.
  process.stdin.on('close', () => void hands.close().then(() => process.exit(0)))
  await server.connect(new StdioServerTransport())
}
