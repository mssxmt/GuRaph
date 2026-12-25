import { CLAY_SPECS } from '../../core/contract.ts'
import { COMMON, WALLS, vec3 } from './common.ts'
import { SKIN } from './vessel.ts'

/** Vertices around and up of the sheets of light: one for what stays sharp, one for the wide veils. */
export const LAMP_FINE = [1280, 512] as const
export const LAMP_WIDE = [896, 320] as const

/**
 * The map of light behind a wall, seen from the core. The relief is a sheet of lenses: every vertex of a fine grid is
 * moved to where its light lands, and brightness is how much the sheet got squeezed there. Folds give true caustics,
 * with dark flanks where the light was taken from. Painting edges onto the marks looked like outlines, not like glass.
 */
export const LAMP_VERT = /* glsl */ `
#define DOME .5
${COMMON}
${WALLS}
${SKIN}
uniform int uIndex;
uniform float uPower; // slightly different per colour channel: dispersion
uniform vec3 uGain;
uniform float uBare;
uniform vec2 uTexels;
uniform vec2 uSoft;
uniform ivec2 uSheet;
out vec2 vFrom;
out vec3 vLight;
const vec3 LIGHT[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.light)).join(', ')});
void main() {
  int around = uSheet.x;
  int id = gl_VertexID;
  int row = id / (around + 1);
  vec2 uv = vec2(float(id - row * (around + 1)) / float(around), float(row) / float(uSheet.y));
  uv.x = uv.x * 1.125 - .0625;
  int i = uIndex;
  float layer = V3[i].y;
  Skin s = skinAt(uv, layer, uSoft);
  vec2 w = wallAt(i, uv.y);
  float circ = TAU * w.x, H = V0[i].z;
  float sum = max(s.a.x + s.a.y + s.a.z + s.a.w + s.b.x + s.b.y, 1e-3);
  // how strongly each clay bends light: cut glass and obsidian fold it, smoke only stains it
  float lens = (1. * s.a.x + .34 * s.a.y + .42 * s.a.z + 1.15 * s.a.w + .04 * s.b.x + .9 * s.b.y) / sum;
  vec2 g = vec2(s.slope.x / circ, s.slope.y / length(vec2(H, w.y)));
  g /= 1. + length(g) * .30;
  vec2 shift = g * lens * uPower;
  vec2 to = uv + shift / vec2(circ, H);
  vec3 body = LIGHT[0] * s.a.x * .95 + LIGHT[1] * s.a.y * .80 + LIGHT[2] * s.a.z * 1.0 + LIGHT[3] * s.a.w * 1.05
    + LIGHT[4] * s.b.x * .55 + LIGHT[5] * s.b.y * 1.5 + vec3(1., .66, .24) * s.gold * .45;
  float cover = smoothstep(.0, .35, sum);
  // print lines leave faint horizontal streaks in what the bare wall lets through
  float streak = .75 + .5 * vnoise(uv.y * H * 90.) * vnoise(uv.y * H * 17. + 3.);
  vLight = mix(vec3(.0034, .0035, .0038) * streak * uBare, body * uGain, max(cover, s.gold));
  vFrom = uv * uTexels;
  gl_Position = vec4(to * 2. - 1., 0., 1.);
}
`

export const LAMP_FRAG = /* glsl */ `
precision highp float;
in vec2 vFrom;
in vec3 vLight;
out vec4 oColor;
void main() {
  vec2 a = dFdx(vFrom), b = dFdy(vFrom);
  float squeeze = abs(a.x * b.y - a.y * b.x);
  oColor = vec4(vLight * min(squeeze, 14.), 1.);
}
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
