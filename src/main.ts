const canvas = document.querySelector<HTMLCanvasElement>('#stage')!
const gl = canvas.getContext('webgl2')!
const info = gl.getExtension('WEBGL_debug_renderer_info')
const probe = {
  renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown',
  halfFloatTarget: !!gl.getExtension('EXT_color_buffer_float'),
  floatLinear: !!gl.getExtension('OES_texture_float_linear'),
  layers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS),
  timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
}
document.title = JSON.stringify(probe)
Object.assign(window, { probe })
