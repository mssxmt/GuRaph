import { COLS, COMB_ANGLE, MAX_VESSELS, PROFILE_N, ROWS } from '../../core/contract.ts'
import { COLLAR, HOVER, OUTLET, RELIEF_CLAY, RELIEF_GOLD, RELIEF_PRESS, UNITS_PER_BEAT } from '../../core/geometry.ts'
import { MAX_TOUCHES } from '../fingers.ts'
import { CORE_V } from '../rays.ts'

export const float = (x: number): string => (Number.isInteger(x) ? `${x}.0` : `${x}`)
export const vec3 = (c: readonly number[]): string => `vec3(${c.map(float).join(', ')})`

/** Lamp maps: what each wall lets through, seen from the core. Halved when more than LAMP_LARGE vessels share the memory. */
export const LAMP_W = 4096
export const LAMP_H = 2048
export const LAMP_LARGE = 4
export const HISTORY = 512
export const NEAR = 0.05
export const FAR = 90
export const HISTORY_RATE = 60
/** Ground speed of the waves the sound sends out, world units per second. */
export const WAVE_SPEED = 2.4

/**
 * Everything the shaders share about one frame. Vessels are compacted into 0..count-1; V3.y says which texture
 * layer belongs to each, because layers must not move when another vessel is removed.
 */
const VESSEL_ROWS = 10
export const HEAD_FLOATS = 16 + 4 * 9
export const TOUCH_START = HEAD_FLOATS + MAX_VESSELS * 4 * VESSEL_ROWS
export const MAX_EMBERS = 8
export const MAX_SCANS = 5
export const EMBER_START = TOUCH_START + MAX_TOUCHES * 4 * 3
export const SCAN_START = EMBER_START + MAX_EMBERS * 4
export const SCENE_FLOATS = SCAN_START + MAX_SCANS * 4
/** Texels of the row that knows, for every height of a wall, where the nearest tooth of its comb is. */
export const TEETH_W = 1024

export const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler3D;

#define MAXV ${MAX_VESSELS}
#define MAXT ${MAX_TOUCHES}
const float TAU = 6.283185307179586;
const float COLS = ${float(COLS)};
const float ROWS = ${float(ROWS)};
const float COMB_ANGLE = ${float(COMB_ANGLE)};
const float HOVER = ${float(HOVER)};
const float COLLAR = ${float(COLLAR)};
const float OUTLET = ${float(OUTLET)};
const float RELIEF_CLAY = ${float(RELIEF_CLAY)};
const float RELIEF_GOLD = ${float(RELIEF_GOLD)};
const float RELIEF_PRESS = ${float(RELIEF_PRESS)};
const float BEAT_UNITS = ${float(UNITS_PER_BEAT)};
const float CORE_V = ${float(CORE_V)};
const float CORE_R = 0.0026;
const float NEAR = ${float(NEAR)};
const float FAR = ${float(FAR)};
const float WALL = 0.036;
// A far sun, low behind the vessels to the right: it draws crescents on them once the room has opened.
const vec3 SUN = vec3(.4155, .2198, -.8826);

layout(std140) uniform Scene {
  mat4 uViewProj;
  vec4 uEye;    // xyz, seconds
  vec4 uRayX;   // camera right, scaled to the edge of the picture; number of fingers
  vec4 uRayY;   // camera up; number of fires on their way
  vec4 uRayZ;   // camera forward; number of scans
  vec4 uMood;   // dusk, room light, blackness of the floor, how far space has opened
  vec4 uRoom;   // wetness of the ground, vessel count, exposure, beat
  vec4 uSize;   // width, height, 1/width, 1/height
  vec4 uMisc;   // angle of one pixel, history head, master level, mirrored
  vec4 uMound;  // ground being scooped up: x, z, height (0: none), clay
  vec4 V0[MAXV]; // x, z, height, twist
  vec4 V1[MAXV]; // phase, rate, glow, heat
  vec4 V2[MAXV]; // wheel radius, beats, wet, level
  vec4 V3[MAXV]; // body clay, texture layer, foot y, core y
  vec4 V4[MAXV]; // bend x, bend z at the rim, free, largest radius
  vec4 V5[MAXV]; // wheel x, wheel z, presence, comb distance
  vec4 V6[MAXV]; // low, mid, high, cooling
  vec4 V7[MAXV]; // how near a hand is to the mouth, the rim, the body, the foot
  vec4 V8[MAXV]; // to the comb, to the wheel; seconds since a scan reached the foot, and how strong it was
  vec4 V9[MAXV]; // the hull: plates around, octaves from foot to lip, octaves from the lowest root down to the foot, flatness
  vec4 T0[MAXT]; // fingers: vessel, world angle, v, radius in world units
  vec4 T1[MAXT]; // colour of their light, kind (fingers.ts GLEAM)
  vec4 T2[MAXT]; // press, glow, seconds on the clay, free
  vec4 E0[${MAX_EMBERS}]; // fires on their way: position, strength
  vec4 S0[${MAX_SCANS}]; // scans: x, z, radius (not above 0: still being wound up, around a foot this wide), strength
};
#define FINGERS int(uRayX.w)
#define EMBERS int(uRayY.w)
#define SCANS int(uRayZ.w)
const vec3 EMBER_LIGHT = vec3(1., .43, .13);
#define COUNT int(uRoom.y)
#define TIME uEye.w
#define SUNLIGHT smoothstep(.22, .8, uMood.w)

float sq(float x) { return x * x; }
/** What the depth buffer holds, back in world units along the axis of the camera. */
float reachOf(float depth) { return 2. * NEAR * FAR / (FAR + NEAR - (depth * 2. - 1.) * (FAR - NEAR)); }
float max3(vec3 c) { return max(c.r, max(c.g, c.b)); }
float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
float hash11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 hash33(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float vnoise(float x) { float i = floor(x), f = x - i; f = f * f * (3. - 2. * f); return mix(hash11(i), hash11(i + 1.), f); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}

// Same relation as geometry.ts: angle = comb + u + twist (v - 1/2) - phase.
float angleOf(float u, float v, float twist, float phase) { return fract(COMB_ANGLE + u + twist * (v - .5) - phase); }
float columnAt(float a, float v, float twist, float phase) { return fract(a - COMB_ANGLE - twist * (v - .5) + phase); }

// Bright samples would win every MSAA average and leave the edges of the glass jagged, so the scene is resolved compressed.
vec3 squash(vec3 c) { return c / (1. + max3(c)); }
vec3 unsquash(vec3 c) { return c / max(1. - max3(c), 1. / 1024.); }

// Nothing glows below a certain warmth, then it comes up fast.
float scorch(float heat) { return pow(smoothstep(.42, 1.05, heat), 1.6) * 1.25; }
vec3 ember(float t) { return vec3(1., .07 + .34 * t * t * t, .008 + .13 * t * t * t * t * t); }

// White light through strained glass between two polarisers, by the lag of one wave behind the other in nanometres:
// grey, straw, red, blue, green, then ever paler rounds of rose and green. Whatever a hand can hold or is holding shows it.
vec3 strain(float nm) { vec3 s = sin(TAU * .5 * nm / vec3(630., 540., 455.)); return s * s; }
// The same, paler: where it covers more than a fingertip the full colours would shout.
vec3 sheen(float nm) { vec3 s = strain(nm); return mix(vec3(luma(s)), s, .62); }

float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
`

export const WALLS = /* glsl */ `
uniform sampler2D uProfile;
// radius, d radius / d v
vec2 wallAt(int i, float v) {
  return texture(uProfile, vec2((clamp(v, 0., 1.) * ${float(PROFILE_N - 1)} + .5) / ${float(PROFILE_N)}, (V3[i].y + .5) / float(MAXV))).xy;
}
// Radians from the middle of the plate that column u lies on.
float askew(int i, float u) { return (fract(u * V9[i].x) - .5) / V9[i].x * TAU; }
// Factor on the round radius there (layout.ts).
float plated(int i, float u) {
  float c = cos(TAU * .5 / V9[i].x);
  return mix(1., 2. * c / ((1. + c) * cos(askew(i, u))), V9[i].w);
}
vec3 swung(vec3 n, float a) { float s = sin(a), c = cos(a); return vec3(c * n.x + s * n.z, n.y, c * n.z - s * n.x); }
// A jelly stands still at its foot (stance.ts bendAt).
vec2 axisAt(int i, float v) { return V0[i].xy + V4[i].xy * v * v; }
// How far the fingers push the wall outwards here (inwards, mostly), with the slopes of that per turn and per height.
// The clay they displace swells up around them.
float pressed(int i, float angle, float v, float r, out vec2 slope) {
  float h = 0.;
  slope = vec2(0);
  vec2 scale = vec2(TAU * r, V0[i].z);
  for (int k = 0; k < FINGERS; k++) {
    if (int(T0[k].x) != i) continue;
    vec2 d = vec2(fract(angle - T0[k].y + .5) - .5, v - T0[k].z) * scale;
    float R = T0[k].w * 1.25 + .025, q = dot(d, d) / (R * R), e = exp(-q), deep = T2[k].x * min(R * .62, .10);
    h -= deep * (1. - .42 * q) * e;
    slope += deep * (1.42 - .42 * q) * e * 2. * d / (R * R) * scale;
  }
  return h;
}
vec3 corePos(int i) { vec2 a = axisAt(i, CORE_V); return vec3(a.x, V3[i].w, a.y); }
`

/** Light of the cores after it has passed the walls. Needs WALLS. */
export const LAMPS = /* glsl */ `
uniform sampler2D uRays;
uniform sampler2DArray uLamp;

vec3 starTint(int i) { return mix(vec3(1., .965, .93), vec3(1., .80, .58), smoothstep(.2, 1., V1[i].w)); }

// Marks flare as they touch the comb and cool while they travel on. The seconds since the touch follow from the angle alone.
float struck(int i, float angle) {
  float rate = abs(V1[i].y);
  float turns = fract(COMB_ANGLE - angle);
  float attack = smoothstep(1., .988, turns);
  float since = mix(0., turns / max(rate, 1e-3), attack);
  float lit = mix(smoothstep(.988, 1., turns), exp(-since / .55), attack);
  return lit * smoothstep(.0, .03, rate);
}

// Thrown across the sky a texel of the map covers several pixels, and linear filtering would show it as a small square.
// Four taps placed between texels give the cubic B-spline.
vec3 lampMap(vec2 uv, float layer, float lod) {
  if (lod > 0.) return textureLod(uLamp, vec3(uv, layer), lod).rgb;
  vec2 size = vec2(textureSize(uLamp, 0).xy), x = uv * size - .5, i = floor(x), f = x - i, h = 1. - f;
  vec2 w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., g0 = h * h * h / 6. + w1, g1 = 1. - g0;
  vec2 a = (i - .5 + w1 / g0) / size, b = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uLamp, vec3(a.x, a.y, layer), 0.).rgb + g1.x * textureLod(uLamp, vec3(b.x, a.y, layer), 0.).rgb)
    + g1.y * (g0.x * textureLod(uLamp, vec3(a.x, b.y, layer), 0.).rgb + g1.x * textureLod(uLamp, vec3(b.x, b.y, layer), 0.).rgb);
}

// Colour and strength of core i at p; l points back to the core. pixel = footprint at p in world units.
// wall: how far from the core the light has left the vessel, and at what height; above 1 that was through the mouth.
vec3 coreLight(int i, vec3 p, float pixel, out vec3 l, out float dist, out vec2 wall) {
  vec3 d = p - corePos(i);
  dist = max(length(d), 1e-3);
  d /= dist;
  l = -d;
  vec4 w = textureLod(uRays, vec2(d.y * .5 + .5, (V3[i].y + .5) / float(MAXV)), 0.);
  wall = w.yx;
  float angle = atan(d.x, d.z) / TAU;
  float u = angle - COMB_ANGLE - V0[i].w * (w.x - .5) + V1[i].x + .5 / COLS;
  float texel = TAU * w.z / float(textureSize(uLamp, 0).x);
  float blur = CORE_R * max(dist - w.y, 0.) / dist;
  float lod = log2(max(max(pixel * w.y / dist, blur), 1e-5) / texel);
  vec3 t = lampMap(vec2(u, w.x), V3[i].y, lod);
  t *= .55 + 2.1 * struck(i, angle);
  // straight out of the mouth: brightest along the lip, thinning towards the zenith
  t = mix(t, vec3(.17 * exp(-max(w.x - 1., 0.) * 7.)), smoothstep(.99, 1.16, w.x));
  t *= smoothstep(-.02, 0., w.x);
  return t * starTint(i) * V1[i].z;
}
vec3 coreLight(int i, vec3 p, float pixel, out vec3 l, out float dist) { vec2 wall; return coreLight(i, p, pixel, l, dist, wall); }

// Share of light that gets past vessel j on its way from c to p. One test where the ray comes closest to the axis:
// marching every light against every vessel would cost lights × vessels × steps per pixel.
float passing(int j, vec3 p, vec3 c) {
  vec2 a = p.xz - axisAt(j, .5), ab = c.xz - p.xz;
  float t = clamp(-dot(a, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
  float gap = length(a + ab * t);
  if (gap > V4[j].w + .05) return 1.;
  float y = mix(p.y, c.y, t);
  float h = (y - V3[j].z) / V0[j].z;
  float r = wallAt(j, h).x;
  float side = smoothstep(r - .03, r + .05, gap);
  float over = smoothstep(-.01, .05, max(h - 1., -h) * V0[j].z);
  return mix(1., max(side, over), V5[j].z);
}
// Share of the far sun that gets past vessel j. Not passing(): seen from the floor a vessel stands well in front of the sun,
// and an edge that sharp lay on the level lines like a black board.
float sunned(int j, vec3 p) {
  vec2 a = p.xz - axisAt(j, .5), d = SUN.xz;
  float t = max(-dot(a, d) / dot(d, d), 0.);
  float soft = .03 + .11 * t, gap = length(a + d * t);
  if (gap > V4[j].w + soft) return 1.;
  float y = p.y + SUN.y * t - V3[j].z, h = y / V0[j].z;
  float side = smoothstep(-soft, soft, gap - wallAt(j, h).x);
  float over = smoothstep(-soft, soft, max(y - V0[j].z, -y));
  return 1. - (1. - side) * (1. - over) * V5[j].z;
}
float shaded(int i, vec3 p) {
  float s = 1.;
  vec3 c = corePos(i);
  for (int j = 0; j < COUNT; j++) if (j != i) s *= passing(j, p, c);
  return s;
}
`
