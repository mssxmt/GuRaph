import { CLAY_SPECS } from '../../core/contract.ts'
import { COMMON, WALLS, vec3 } from './common.ts'
import { SKIN } from './vessel.ts'

/** Vertices around and up of the sheets of light: one for what stays sharp, one for the wide veils. */
export const LAMP_FINE = [1280, 512] as const
export const LAMP_WIDE = [1152, 320] as const

/**
 * The map of light behind a wall, seen from the core. The relief is a sheet of lenses: every vertex of a fine grid is
 * moved to where its light lands, and brightness is how much the sheet got squeezed there. Folds give true caustics,
 * with dark flanks where the light was taken from. Painting edges onto the marks looked like outlines, not like glass.
 */
export const LAMP_VERT = /* glsl */ `
#define DOME .5
#define ROUND uRound
uniform highp float uRound; // 1: the lens is as soft as the stroke was laid, 0: with the edge of a drop
${COMMON}
${WALLS}
${SKIN}
uniform int uIndex;
uniform float uPower; // slightly different per colour channel: dispersion
uniform vec3 uGain;
uniform float uBare;
uniform float uClear; // 1: only the light that went through clear clay, 0: all the other
uniform vec2 uTexels;
uniform vec2 uSoft;
uniform ivec2 uSheet;
uniform float uMargin; // how far the sheet runs on past the seam, in turns: light that is thrown further is cut off there
out vec2 vFrom;
out vec3 vLight;
out float vFolds; // 1: only what runs together there is to be seen
const vec3 LIGHT[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.light)).join(', ')});
// Blown glass is never quite even. Its slopes are a handful of waves, so that they close around the vessel; far behind
// the wall their light runs together into the net one sees on the bottom of a pool.
vec2 swell(vec2 uv, float widest, float H, float seed) {
  vec2 g = vec2(0);
  for (int k = 0; k < 6; k++) {
    vec3 h = hash33(vec3(float(k), seed, 3.));
    float around = floor(mix(5., 19., h.x) * widest) * (k % 2 == 0 ? 1. : -1.), up = mix(4., 20., h.y);
    vec2 wave = vec2(around / widest, up);
    g += normalize(wave) * cos(uv.x * around * TAU + uv.y * H * up + h.z * TAU) * mix(.10, .26, h.z);
  }
  return g;
}

void main() {
  int around = uSheet.x;
  int id = gl_VertexID;
  int row = id / (around + 1);
  vec2 uv = vec2(float(id - row * (around + 1)) / float(around), float(row) / float(uSheet.y));
  uv.x = uv.x * (1. + 2. * uMargin) - uMargin;
  int i = uIndex;
  float layer = V3[i].y, H = V0[i].z;
  // The smoothing samples the relief on a grid of its own. Unless that closes around the vessel, the two ends of the sheet
  // see different marks and the light is cut at the seam.
  Skin s = skinAt(uv, layer, vec2(COLS / floor(COLS / uSoft.x + .5), uSoft.y));
  vec2 w = wallAt(i, uv.y);
  float circ = TAU * w.x;
  float sum = max(s.a.x + s.a.y + s.a.z + s.a.w + s.b.x + s.b.y, 1e-3);
  // how strongly each clay bends light: cut glass and obsidian fold it, smoke only stains it
  float lens = (1. * s.a.x + .34 * s.a.y + .42 * s.a.z + 1.15 * s.a.w + .04 * s.b.x + .9 * s.b.y) / sum;
  vec2 g = vec2(s.slope.x / circ, s.slope.y / length(vec2(H, w.y)));
  g /= 1. + length(g) * .30;
  float cover = smoothstep(.0, .35, sum), clear = max(s.a.x, .6 * s.a.w) / sum * cover * (1. - s.gold);
  bool blown = V3[i].x < .5;
  g += swell(uv, V4[i].w, H, layer) * max(clear, blown ? 1. - cover : 0.);
  vec2 to = uv + g * mix(blown ? 1. : 0., lens, cover) * uPower / vec2(circ, H);
  vec3 body = LIGHT[0] * s.a.x * .95 + LIGHT[1] * s.a.y * .80 + LIGHT[2] * s.a.z * 1.0 + LIGHT[3] * s.a.w * 1.05
    + LIGHT[4] * s.b.x * .55 + LIGHT[5] * s.b.y * 1.5 + vec3(1., .66, .24) * s.gold * .45;
  // print lines leave faint horizontal streaks in what the bare wall lets through
  float streak = .75 + .5 * vnoise(uv.y * H * 90.) * vnoise(uv.y * H * 17. + 3.);
  vec3 bare = blown ? vec3(.011, .013, .016) * uGain * (1. - .9 * uBare) : vec3(.0034, .0035, .0038) * streak * uBare;
  float print = max(cover, s.gold);
  vLight = uClear > .5 ? body * uGain * clear : mix(bare, body * uGain, print) * (1. - clear);
  vFolds = blown ? 1. - print : 0.;
  vFrom = uv * uTexels;
  gl_Position = vec4(to * 2. - 1., 0., 1.);
}
`

export const LAMP_FRAG = /* glsl */ `
precision highp float;
in vec2 vFrom;
in vec3 vLight;
in float vFolds;
out vec4 oColor;
void main() {
  vec2 a = dFdx(vFrom), b = dFdy(vFrom);
  float squeeze = abs(a.x * b.y - a.y * b.x);
  oColor = vec4(vLight * min(squeeze, 6.) * mix(1., smoothstep(.55, 3.2, squeeze), vFolds), 1.);
}
`

// A line of light keeps an eighth of its brightness when it is averaged over eight texels, a loose spark a sixty-fourth. Sparks
// are what is left of a fold that the sheet was too coarse for; blurred by a mirror each of them became a coloured lamp.
const STEADY = `
vec3 steady(sampler2D map, vec2 uv, float level) {
  return min(textureLod(map, uv, level).rgb, textureLod(map, uv, level + 3.).rgb * 7.);
}
`

/**
 * Of the light behind clear clay only the bright lines stay. The even part of it hung in the gas like grey cloth. This is
 * judged on the finished sum: a single triangle does not know whether it lies in a fold, and asking each broke the lines
 * up into coloured beads.
 */
export const SIFT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
in vec2 vUv;
out vec4 oColor;
${STEADY}
void main() {
  vec2 t = .6 / vec2(textureSize(uSource, 0));
  vec3 c = .25 * (steady(uSource, vUv + t * vec2(1., .5), 0.) + steady(uSource, vUv + t * vec2(-.5, 1.), 0.)
    + steady(uSource, vUv + t * vec2(-1., -.5), 0.) + steady(uSource, vUv + t * vec2(.5, -1.), 0.));
  c /= 1. + max(max(c.r, c.g), c.b) / 9.;
  oColor = vec4(c * smoothstep(.5, 2.2, dot(c, vec3(.3, .5, .2))), 1.);
}
`

/** Files one level of a finished map. */
export const COPY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
uniform float uLevel;
in vec2 vUv;
out vec4 oColor;
${STEADY}
void main() { oColor = vec4(steady(uSource, vUv, uLevel), 1.); }
`

/** One slice of a tileable volume of noise: r, b = clouds, g = ridges, a = cells. */
export const GAS_FRAG = /* glsl */ `
precision highp float;
uniform float uSlice;
in vec2 vUv;
out vec4 oColor;
vec3 hash(vec3 p) {
  uvec3 q = uvec3(ivec3(p) + 1024) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = q.x ^ q.y ^ q.z;
  uvec3 r = n * uvec3(1597334673u, 3812015801u, 2798796415u);
  return vec3(r ^ (r >> 15u)) / 4294967295.;
}
float grad(vec3 p, float period) {
  vec3 i = floor(p), f = p - i, w = f * f * f * (f * (f * 6. - 15.) + 10.);
  float v[8];
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    v[k] = dot(hash(mod(i + o, period)) * 2. - 1., f - o);
  }
  return mix(mix(mix(v[0], v[1], w.x), mix(v[2], v[3], w.x), w.y), mix(mix(v[4], v[5], w.x), mix(v[6], v[7], w.x), w.y), w.z);
}
float cells(vec3 p, float period) {
  vec3 i = floor(p), f = p - i;
  float d = 9.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 o = vec3(x, y, z);
    vec3 r = o + hash(mod(i + o, period) + 7.) - f;
    d = min(d, dot(r, r));
  }
  return sqrt(d);
}
void main() {
  vec3 p = vec3(vUv, uSlice);
  float cloud = 0., ridge = 0., other = 0., cell = 0., amp = .5, sumA = 0.;
  for (int o = 0; o < 5; o++) {
    float period = 4. * exp2(float(o));
    float n = grad(p * period, period);
    cloud += n * amp;
    ridge += (1. - abs(grad(p * period + 17., period)) * 2.4) * amp;
    other += grad(p.zxy * period + 5., period) * amp;
    if (o < 3) cell += (1. - cells(p * period, period)) * amp;
    sumA += amp;
    amp *= .55;
  }
  oColor = vec4(cloud * 1.15 + .5, ridge / sumA, other * 1.15 + .5, cell * 1.05);
}
`
