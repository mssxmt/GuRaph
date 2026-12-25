import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { World } from '../../src/core/contract.ts'
import { bareVessel, dab, fixtureWorld, ring } from '../../src/core/fixture.ts'
import { teethOf } from '../../src/core/pitch.ts'
import { Stems, bakeStems, bakeWav } from '../../src/kiln/audio.ts'
import { RATE, lengthOf } from '../../src/kiln/length.ts'
import { Performer } from '../../src/kiln/perform.ts'

const bytesOf = async (blob: Blob): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await blob.arrayBuffer())
/** The samples of a 24-bit stereo WAV, left channel. */
function leftOf(wav: Uint8Array<ArrayBuffer>): Float64Array {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const n = v.getUint32(40, true) / 6
  return Float64Array.from({ length: n }, (_, i) => ((v.getUint8(44 + i * 6) | (v.getUint8(45 + i * 6) << 8) | (v.getInt8(46 + i * 6) << 16)) / 8388607))
}
const power = (x: ArrayLike<number>): number => {
  let sum = 0
  for (let i = 0; i < x.length; i++) sum += x[i]! ** 2
  return sum / x.length
}
const db = (p: number): number => 10 * Math.log10(p + 1e-30)
/** A short piece in which everything that can tie two vessels together is at work. */
const tied = (): World => {
  const w = fixtureWorld()
  w.vessels.forEach((v) => (v.beats = v.id === 1 ? 4 : 2))
  return w
}

describe('a piece as a WAV', () => {
  test('is what is heard, in 24 bits, as long as it says', async () => {
    const world = tied()
    const length = lengthOf(world)
    const notes: number[] = []
    const wav = await bytesOf(bakeWav({ world, length }, (share) => notes.push(share)))
    const v = new DataView(wav.buffer)
    expect(String.fromCharCode(...wav.subarray(0, 4), ...wav.subarray(8, 16))).toBe('RIFFWAVEfmt ')
    expect(v.getUint32(4, true)).toBe(wav.length - 8)
    expect(v.getUint32(40, true)).toBe(wav.length - 44)
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)]).toEqual([2, RATE, 24])
    const left = leftOf(wav)
    expect(left.length).toBe(Math.round(length.seconds * RATE))
    const heard = new Performer(world, length).play(2 * RATE).left
    let worst = 0
    for (let i = 0; i < heard.length; i++) worst = Math.max(worst, Math.abs(heard[i]! - left[i]!))
    expect(worst).toBeLessThan(1.5 / 8388607)
    expect(notes.at(-1)).toBe(1)
    expect([...notes].sort((a, b) => a - b)).toEqual(notes)
  })
})

describe('a piece taken apart into its vessels', () => {
  const together = (world: World): { off: number; alone: number[] } => {
    const stems = new Stems(world, { ...lengthOf(world), seconds: 5 })
    const [error, whole] = [[] as number[], [] as number[]]
    const alone = world.vessels.map(() => 0)
    for (let at = 0; at < stems.samples; at += RATE) {
      const { full, parts } = stems.play(RATE)
      for (const c of [0, 1] as const) {
        const sum = new Float64Array(full[c].length)
        parts.forEach((p, i) => {
          for (let j = 0; j < sum.length; j++) sum[j]! += p[c][j]!
          alone[i]! += power(p[c])
        })
        for (let j = 0; j < sum.length; j++) sum[j]! -= full[c][j]!
        error.push(power(sum))
        whole.push(power(full[c]))
      }
    }
    return { off: db(error.reduce((a, b) => a + b, 0) / whole.reduce((a, b) => a + b, 0)), alone }
  }

  test('adds up to the finished piece again, water, wind, room and all', () => {
    expect(together(tied()).off).toBeLessThan(-70)
  })

  test('even when it is so loud that the limiter works all the time', () => {
    const world = tied()
    world.vessels.forEach((v) => {
      v.profile = v.profile.map((r) => r * 1.6)
      v.heat = 0.8
    })
    expect(together(world).off).toBeLessThan(-55)
  })

  test('a vessel that never burns is silent, and nobody else is heard in its place', () => {
    const world = { ...tied(), links: [] }
    world.vessels[1]!.kindled = false
    const { alone, off } = together(world)
    expect(alone[1]).toBeLessThan(1e-8)
    expect(alone[0]).toBeGreaterThan(1e-6)
    expect(alone[2]).toBeGreaterThan(1e-6)
    expect(off).toBeLessThan(-70)
  })

  test('each note is only in the part of the vessel it is written on', () => {
    const base = fixtureWorld()
    const [a, b] = [bareVessel(1, '低', -2, 0, 1), bareVessel(2, '高', 2, 0, 1)]
    ring(a.field, 1, teethOf(a, base).v[4]!, 0.8)
    for (const i of [0, 1, 2, 3]) dab(b.field, 3, i / 4, 0.85, 0.9, 0.01)
    const world: World = { ...base, vessels: [a, b], links: [], space: 0.3 }
    const stems = new Stems(world, lengthOf(world))
    const { parts } = stems.play(RATE)
    // The drum strikes on the beat; the choir swells slowly and has nothing sudden in it.
    const jump = (x: Float32Array, at: number): number => {
      let most = 0
      for (let i = at; i < at + 200; i++) most = Math.max(most, Math.abs(x[i + 1]! - x[i]!))
      return most
    }
    const beat = Math.round((60 / 96) * RATE)
    expect(jump(parts[1]![0], beat)).toBeGreaterThan(20 * jump(parts[0]![0], beat))
  })
})

describe.runIf(spawnSync('unzip', ['-v']).status === 0)('the parts in one file', () => {
  test('are unpacked under the names of the vessels', async () => {
    const world = tied()
    world.vessels[2]!.name = '薄氷'
    const zip = await bytesOf(await bakeStems({ world, length: { ...lengthOf(world), seconds: 2 } }, () => {}))
    const dir = mkdtempSync(join(tmpdir(), 'kiln-'))
    try {
      writeFileSync(join(dir, 'stems.zip'), zip)
      expect(execFileSync('unzip', ['-t', join(dir, 'stems.zip')]).toString()).toContain('No errors detected')
      const python = 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint("\\n".join(i.filename+" "+str(i.file_size) for i in z.infolist()))'
      const listed = execFileSync('python3', ['-I', '-c', python, join(dir, 'stems.zip')], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }).toString().trim().split('\n')
      const size = 44 + 2 * RATE * 6
      expect(listed).toEqual([`01 薄氷.wav ${size}`, `02 遠雷.wav ${size}`, `03 薄氷.wav ${size}`])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
