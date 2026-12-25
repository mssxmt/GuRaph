/**
 * Screenshots from a muted headless Chrome with the real GPU.
 *
 *   node tools/shot.ts <url> <out.png> [--size 1600x1000] [--dpr 1] [--wait 1500] [--eval "js"] [--console]
 *
 * --eval runs in the page after --wait, then the page gets another 400 ms before the picture is taken.
 * Exits 1 when the page threw or logged an error, so it doubles as a smoke test.
 */
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const [url, out, ...rest] = process.argv.slice(2)
if (!url || !out) {
  console.error('usage: node tools/shot.ts <url> <out.png> [--size WxH] [--dpr n] [--wait ms] [--eval js] [--console]')
  process.exit(2)
}
const flag = (name: string): string | undefined => {
  const i = rest.indexOf(`--${name}`)
  return i < 0 ? undefined : (rest[i + 1] ?? '')
}
const [width, height] = (flag('size') ?? '1600x1000').split('x').map(Number) as [number, number]
const errors: string[] = []

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--mute-audio', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
})
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(flag('dpr') ?? 1) })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
    if (rest.includes('--console')) console.log(`[${m.type()}] ${m.text()}`)
  })
  await page.goto(url, { waitUntil: 'load' })
  await page.waitForTimeout(Number(flag('wait') ?? 1500))
  const script = flag('eval')
  if (script) {
    const value: unknown = await page.evaluate(script)
    if (value !== undefined) console.log(JSON.stringify(value))
    await page.waitForTimeout(400)
  }
  mkdirSync(dirname(resolve(out)), { recursive: true })
  await page.screenshot({ path: out })
  console.log(out)
} finally {
  await browser.close()
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
