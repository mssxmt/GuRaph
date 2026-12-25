import type { GL } from './gl.ts'

export const GOTHIC = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", sans-serif'
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace'

/** Where a word lies on the sheet, in texels, and how it hangs on its baseline. */
export interface Word {
  x: number
  y: number
  w: number
  h: number
  /** Texels from the top of the cell to the baseline. */
  rise: number
}

const PAD = 3

/**
 * Words set once by the browser's own typesetter and kept on one sheet. Coverage only: the colour belongs to the
 * material the word is cut into.
 */
export class Lettering {
  readonly texture: WebGLTexture
  readonly size: readonly [number, number]
  private readonly gl: GL
  private readonly unit: number
  private readonly levels: number
  private readonly pen: CanvasRenderingContext2D
  private readonly words = new Map<string, Word>()
  private x = 0
  private y = 0
  private row = 0
  private stale = false

  constructor(gl: GL, unit: number, width: number, height: number, mipmaps = false) {
    this.gl = gl
    this.unit = unit
    this.size = [width, height]
    this.levels = mipmaps ? Math.log2(Math.max(width, height)) + 1 : 1
    const sheet = document.createElement('canvas')
    sheet.width = width
    sheet.height = height
    this.pen = sheet.getContext('2d', { willReadFrequently: true })!
    this.texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texStorage2D(gl.TEXTURE_2D, this.levels, gl.R8, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.clear()
  }

  /** Takes every word off the sheet: after a change of scale, or when it is full. */
  clear(): void {
    this.words.clear()
    this.x = this.y = this.row = 0
    // An opaque ground: on a transparent one the red channel is full wherever a letter leaves any coverage at all.
    this.pen.fillStyle = '#000'
    this.pen.fillRect(0, 0, ...this.size)
    this.stale = true
  }

  word(text: string, font: string): Word {
    const key = `${font}|${text}`
    const known = this.words.get(key)
    if (known) return known
    const { pen } = this
    pen.font = font
    const m = pen.measureText(text)
    const w = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 2 * PAD
    const h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + 2 * PAD
    if (this.x + w > this.size[0]) {
      this.x = 0
      this.y += this.row
      this.row = 0
    }
    if (this.y + h > this.size[1]) this.clear()
    const word: Word = { x: this.x, y: this.y, w, h, rise: PAD + m.actualBoundingBoxAscent }
    pen.font = font
    pen.fillStyle = '#fff'
    pen.textBaseline = 'alphabetic'
    pen.fillText(text, this.x + PAD + m.actualBoundingBoxLeft, this.y + word.rise)
    this.x += w
    this.row = Math.max(this.row, h)
    this.words.set(key, word)
    this.stale = true
    return word
  }

  /** Call after the last word of a frame has been asked for. */
  upload(): void {
    if (!this.stale) return
    this.stale = false
    const { gl } = this
    gl.activeTexture(gl.TEXTURE0 + this.unit)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    const { data } = this.pen.getImageData(0, 0, ...this.size)
    const coverage = new Uint8Array(data.length / 4)
    for (let i = 0; i < coverage.length; i++) coverage[i] = data[i * 4]!
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ...this.size, gl.RED, gl.UNSIGNED_BYTE, coverage)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    if (this.levels > 1) gl.generateMipmap(gl.TEXTURE_2D)
  }
}
