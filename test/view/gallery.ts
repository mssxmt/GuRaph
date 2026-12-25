/**
 * Takes a set of pictures of dev/view.html in one muted headless Chrome.
 *
 *   node test/view/gallery.ts <out-dir> name="dusk=1&beat=3.2" other="dusk=0" [--size 1600x1000] [--dpr 1] [--port 4640]
 *
 * With no names it takes the standard set. Exits 1 when a page logged an error.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const STANDARD: Record<string, string> = {
  day: 'dusk=0&beat=3.2',
  evening: 'dusk=0.55&beat=3.2',
  night: 'dusk=1&beat=3.2',
}

const args = process.argv.slice(2)
const flags = new Map<string, string>()
const shots: [string, string][] = []
let dir = 'out/view'
for (let i = 0; i < args.length; i++) {
  const a = args[i]!
  if (a.startsWith('--')) flags.set(a.slice(2), args[++i] ?? '')
  else if (a.includes('=')) shots.push([a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)])
  else dir = a
}
if (!shots.length) shots.push(...Object.entries(STANDARD))
const [width, height] = (flags.get('size') ?? '1600x1000').split('x').map(Number) as [number, number]
const port = flags.get('port') ?? '4640'
mkdirSync(resolve(dir), { recursive: true })

const browser = await chromium.launch({
  channel: 'chrome', headless: true, args: ['--mute-audio', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
})
let failed = false
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(flags.get('dpr') ?? 1) })
  page.on('pageerror', (e) => { failed = true; console.error(`pageerror: ${e.message}`) })
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') { failed ||= m.type() === 'error'; console.error(`${m.type()}: ${m.text()}`) }
  })
  for (const [name, query] of shots) {
    await page.goto(`http://127.0.0.1:${port}/dev/view.html?${query}`, { waitUntil: 'load' })
    try {
      await page.waitForFunction('window.ready === true', undefined, { timeout: 20000 })
    } catch {
      failed = true
      console.error(`${name}: never became ready`)
      continue
    }
    await page.waitForTimeout(120)
    const file = join(resolve(dir), `${name}.png`)
    await page.screenshot({ path: file })
    const timing = await page.evaluate('JSON.stringify(window.view.timing)')
    console.log(file, timing === '{}' ? '' : timing)
  }
} finally {
  await browser.close()
}
if (failed) process.exit(1)
