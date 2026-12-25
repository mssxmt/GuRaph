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
 *
 * What a vertex does is worked out here once, one texel for each. Every strand of colour is then the same sheet again,
 * thrown a little further; reading the relief anew for each of them took longer than everything else.
 */
export const LENS_FRAG = /* glsl */ `
#define DOME .5
#define ROUND uRound
uniform highp float uRound; // 1: the lens is as soft as the stroke was laid, 0: with the edge of a drop
${COMMON}
${WALLS}
${SKIN}
uniform int uIndex;
uniform float uBare; // how much light the bare wall lets through as it is
uniform vec2 uSoft;
uniform ivec2 uSheet;
uniform float uShelf; // where on the plate this lens is written down
uniform float uMargin; // how far the sheet runs on past the seam, in turns: light that is thrown further is cut off there
layout(location = 0) out vec4 oBend;  // how far a unit of power throws it, in turns and heights; 1: only what runs together there is to be seen
layout(location = 1) out vec4 oShine; // its colour, and which share of it went through clear clay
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
  vec2 uv = floor(gl_FragCoord.xy - vec2(0., uShelf)) / vec2(uSheet);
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
  // Blown glass throws its net as if it were still the narrow spire it was drawn from: the higher, the wider. Folds of one
  // size all over the sky look like a pattern; these open into long arcs.
  float narrow = TAU * (.04 + .19 * log(1. / clamp(uv.y, .03, 1.)));
  g += swell(uv, V4[i].w, H, layer) * vec2(circ / narrow, 1.) * max(clear, blown ? 1. - cover : 0.);
  // Gold leaf lets light through only along the crack itself. As wide as the seam laid over it, it drew soft boards across the sky.
  float seam = 0.;
  for (int k = 0; k < 4; k++) seam += textureLod(uFieldB, vec3(uv + (vec2(k & 1, k >> 1) - vec2(0., .5)) / vec2(COLS, ROWS), layer), 0.).z * .25;
  float crack = smoothstep(.38, .72, seam);
  vec3 body = LIGHT[0] * s.a.x * .95 + LIGHT[1] * s.a.y * .80 + LIGHT[2] * s.a.z * 1.0 + LIGHT[3] * s.a.w * 1.05
    + LIGHT[4] * s.b.x * .55 + LIGHT[5] * s.b.y * 1.5 + vec3(1., .66, .24) * (crack * 1.1 + s.gold * .035);
  // print lines leave faint horizontal streaks in what the bare wall lets through
  float streak = .75 + .5 * vnoise(uv.y * H * 90.) * vnoise(uv.y * H * 17. + 3.);
  vec3 bare = blown ? vec3(.011, .013, .016) * (1. - .9 * uBare) : vec3(.0057, .0058, .0063) * streak * uBare;
  float print = max(cover, s.gold);
  oBend = vec4(g * mix(blown ? 1. : 0., lens, cover) / vec2(circ, H), blown ? 1. - print : 0., 0.);
  oShine = vec4(mix(bare, body, print), clear);
}
`

export const THROW_VERT = /* glsl */ `
precision highp float;
precision highp int;
uniform highp sampler2D uBend;
uniform highp sampler2D uShine;
uniform float uPower; // slightly different per colour: dispersion
uniform vec3 uGain;
uniform vec2 uTexels;
uniform ivec2 uSheet;
uniform int uShelf;
uniform float uMargin;
out vec2 vFrom;
out vec4 vLight;
out float vFolds;
void main() {
  int row = gl_VertexID / (uSheet.x + 1);
  ivec2 id = ivec2(gl_VertexID - row * (uSheet.x + 1), row);
  vec4 bend = texelFetch(uBend, id + ivec2(0, uShelf), 0), shine = texelFetch(uShine, id + ivec2(0, uShelf), 0);
  vec2 uv = vec2(id) / vec2(uSheet);
  uv.x = uv.x * (1. + 2. * uMargin) - uMargin;
  vFrom = uv * uTexels;
  vLight = vec4(shine.rgb * uGain, shine.a);
  vFolds = bend.z;
  gl_Position = vec4((uv + bend.xy * uPower) * 2. - 1., 0., 1.);
}
`

/** Brightness as the sheets of light count it. */
const BRIGHT = 'const vec3 BRIGHT = vec3(.3, .5, .2);'

export const THROW_FRAG = /* glsl */ `
precision highp float;
in vec2 vFrom;
in vec4 vLight;
in float vFolds;
out vec4 oColor; // the light, and how bright that part of it is that went through clear clay
${BRIGHT}
void main() {
  vec2 a = dFdx(vFrom), b = dFdy(vFrom);
  float squeeze = abs(a.x * b.y - a.y * b.x);
  vec3 c = vLight.rgb * min(squeeze, 6.) * mix(1., smoothstep(.55, 3.2, squeeze), vFolds);
  // Two sheets, one for each kind of light, kept the colours apart where both meet, and cost half as much again.
  oColor = vec4(c, dot(c, BRIGHT) * vLight.a);
}
`

/**
 * Of the light behind clear clay only the bright lines stay. The even part of it hung in the gas like grey cloth. This is
 * judged on the finished sum: a single triangle does not know whether it lies in a fold, and asking each broke the lines
 * up into coloured beads.
 *
 * A line of light keeps an eighth of its brightness when it is averaged over eight texels, a loose spark a sixty-fourth.
 * Sparks are what is left of a fold that the sheet was too coarse for; blurred by a mirror each became a coloured lamp.
 *
 * A fold thinner than the gap between two samples is hit, missed and hit again while it crosses their rows, and every colour
 * misses it somewhere else: the net of blown glass hung in the sky as strings of red, green and blue beads. What lies flat
 * enough for that is joined along its slope first. Steeper lines cross a row with each texel and need no help.
 */
export const SIFT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
uniform vec4 uPart; // the part of it that the light lies on: its size, and that of the wide strands above it, or 0
uniform float uClear;
uniform float uJoin; // 0: not worth its time while a hand is moving
in vec2 vUv;
layout(location = 0) out vec4 oMap;
layout(location = 1) out vec4 oNext;
${BRIGHT}
vec4 light(vec2 uv) {
  vec2 h = .5 / vec2(textureSize(uSource, 0));
  vec4 c = textureLod(uSource, clamp(uv * uPart.xy, h, uPart.xy - h), 0.);
  if (uPart.z > 0.) c += textureLod(uSource, vec2(0., uPart.y) + clamp(uv * uPart.zw, h, uPart.zw - h), 0.);
  return c;
}
vec4 joined(vec2 uv, vec2 t, vec4 c, out float much) {
  vec4 best = vec4(0);
  vec2 way = vec2(t.x, 0.);
  float most = 0.;
  for (int d = -4; d < 5; d++) {
    vec2 along = t * vec2(1., .02 * float(d * (1 + abs(d) * 3))) * (d == 0 ? 2.8 : 1.6);
    vec4 ahead = vec4(0), behind = vec4(0);
    for (int k = 0; k < 4; k++) {
      ahead += light(uv + along * (float(k) + .5));
      behind += light(uv - along * (float(k) + .5));
    }
    // A spark or the end of a line has nothing on at least one side, and stays what it is.
    vec4 line = min(ahead, behind) / 4.;
    float b = dot(line.rgb, BRIGHT);
    if (b > most) { most = b; best = line; way = along; }
  }
  vec4 beside = vec4(0);
  for (int k = 0; k < 6; k++) beside += light(uv + way * float(k % 3 - 1) * 2. + vec2(0., k < 3 ? 2.6 : -2.6) * t) / 6.;
  much = smoothstep(1.03, 1.3, most / max(dot(beside.rgb, BRIGHT), .001));
  return mix(c, best, much);
}
vec3 clear(vec4 c) { return c.rgb * clamp(c.a / max(dot(c.rgb, BRIGHT), 1e-5), 0., 1.); }
void main() {
  vec2 t = 1. / (vec2(textureSize(uSource, 0)) * uPart.xy);
  vec4 all = light(vUv), around = vec4(0);
  for (int k = 0; k < 9; k++) around += light(vUv + vec2(k % 3 - 1, k / 3 - 1) * 2.67 * t) / 9.;
  float much = 0.;
  vec4 whole = all;
  if (uJoin > .5 && dot(around.rgb, BRIGHT) > .0015) whole = joined(vUv, t, all, much);
  vec3 c = min(whole.rgb, around.rgb * 7.);
  if (uClear > .5) {
    vec3 k = .25 * (clear(light(vUv + .6 * t * vec2(1., .5))) + clear(light(vUv + .6 * t * vec2(-.5, 1.))) + clear(light(vUv + .6 * t * vec2(-1., -.5))) + clear(light(vUv + .6 * t * vec2(.5, -1.))));
    k = min(mix(k, clear(whole), much), clear(around) * 7.);
    k /= 1. + max(max(k.r, k.g), k.b) / 9.;
    c = max(c - clear(whole), 0.) + k * smoothstep(.5, 2.2, dot(k, BRIGHT));
  }
  oMap = oNext = vec4(c, 1.);
}
`

/** One level of a map, out of the one before it. */
export const HALVE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
in vec2 vUv;
layout(location = 0) out vec4 oMap;
layout(location = 1) out vec4 oNext;
void main() { oMap = oNext = vec4(textureLod(uSource, vUv, 0.).rgb, 1.); }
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
