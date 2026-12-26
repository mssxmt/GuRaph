import { CLAY_SPECS, SHARD_COLS, SHARD_ROWS } from '../../core/contract.ts'
import { BLOCK, PART } from '../mesh.ts'
import { MEND } from '../shards.ts'
import { COMMON, LAMPS, WALLS, float, vec3 } from './common.ts'
import { LEVELS, WELLS } from './ground.ts'
import { HEAT } from './heat.ts'
import { MATTER, STAR } from './matter.ts'
import { PROBE, PULSE } from './probe.ts'
import { SKY } from './sky.ts'
import { WITHIN } from './within.ts'

/** How stored relief becomes glass. Shared by the wall itself and by the map of light it lets through. */
export const SKIN = /* glsl */ `
uniform sampler2DArray uFieldA; // clays 0–3
uniform sampler2DArray uFieldB; // clays 4, 5, gold, press

// Strokes are stored bell-shaped. A printed bead is a lens with a definite edge, so the bell is bent into an
// ellipse that ends where the clay gets thinner than 8 %; its slope there is what draws the bright and dark rims.
// DOME: how full it is. Seen as an object a drop wants a round nose; as a lens that shape throws bars instead of rings.
#ifndef DOME
#define DOME .76
#endif
vec4 bead(vec4 a) { return sqrt(clamp(1. + log(max(a, 1e-4)) * .4, 0., 1.)) * (DOME + (1. - DOME) * a); }
vec4 beadSlope(vec4 a) {
  vec4 s = sqrt(clamp(1. + log(max(a, 1e-4)) * .4, 0., 1.));
  vec4 k = step(1e-3, s) * (.2 / (max(a, .05) * max(s, .22)) * (DOME + (1. - DOME) * a) + (1. - DOME) * s);
#ifdef ROUND
  // An ellipse is infinitely steep at its edge. Light thrown far by that edge lands as loose dots instead of a curve.
  k = mix(k, vec4(1.25), ROUND);
#endif
  return k;
}

// Strokes start within two columns; at that steepness a droplet looks chipped, so its nose is rounded a little.
const vec2 SOFT = vec2(4., 1.25);

struct Skin {
  vec4 a;     // thickness of clays 0–3, 0..1
  vec2 b;     // clays 4, 5
  float gold;
  float press;
  float h;    // height above the bare wall, world units
  vec2 slope; // dh/du per turn, dh/dv per height
  float mass; // the strongest clay before it is bent into a bead
};

float reliefOf(vec4 A, vec4 B) {
  vec4 a = bead(A);
  float volt = bead(vec4(B.y)).x;
  float smoke = .75 * smoothstep(0., .9, B.x);
  vec4 c = a * a * a;
  float sum = c.x + c.y + c.z + c.w + volt * volt * volt + smoke * smoke * smoke;
  return RELIEF_CLAY * pow(sum + 1e-9, 1. / 3.) + RELIEF_GOLD * smoothstep(.10, .34, B.z) + RELIEF_PRESS * B.w;
}

vec4 cubicWeights(float t) {
  float s = 1. - t;
  return vec4(s * s * s, 4. - 6. * t * t + 3. * t * t * t, 4. - 6. * s * s + 3. * s * s * s, t * t * t) / 6.;
}
vec4 cubicSlopes(float t) {
  float s = 1. - t;
  return vec4(-s * s, t * (3. * t - 4.), -s * (3. * s - 4.), t * t) * .5;
}

// Cubic B-spline through the relief: linear filtering would facet every bead. coarse > 1 widens the kernel for far vessels.
Skin skinAt(vec2 uv, float layer, vec2 coarse) {
  vec2 x = vec2(uv.x * COLS, uv.y * ROWS - .5) / coarse;
  vec2 i = floor(x), t = x - i;
  vec4 wx = cubicWeights(t.x), wy = cubicWeights(t.y), dx = cubicSlopes(t.x), dy = cubicSlopes(t.y);
  vec4 A = vec4(0), Au = vec4(0), Av = vec4(0), B = vec4(0), Bu = vec4(0), Bv = vec4(0);
  for (int r = 0; r < 4; r++) for (int c = 0; c < 4; c++) {
    vec3 q = vec3(((i + vec2(c - 1, r - 1)) * coarse + .5) / vec2(COLS, ROWS), layer);
    vec4 a = textureLod(uFieldA, q, 0.), b = textureLod(uFieldB, q, 0.);
    float w = wx[c] * wy[r], wu = dx[c] * wy[r], wv = wx[c] * dy[r];
    A += a * w; Au += a * wu; Av += a * wv;
    B += b * w; Bu += b * wu; Bv += b * wv;
  }
  vec2 scale = vec2(COLS, ROWS) / coarse;
  Skin s;
  s.a = bead(A);
  float volt = bead(vec4(B.y)).x;
  float smoke = .75 * smoothstep(0., .9, B.x);
  s.b = vec2(smoke, volt);
  vec4 da = beadSlope(A);
  float dVolt = beadSlope(vec4(B.y)).x;
  float dSmoke = .75 * 6. * clamp(B.x / .9, 0., 1.) * (1. - clamp(B.x / .9, 0., 1.)) / .9;
  vec4 a2 = s.a * s.a;
  float sum = dot(a2, s.a) + volt * volt * volt + smoke * smoke * smoke;
  float body = pow(sum + 1e-9, 1. / 3.);
  float k = 1. / max(body * body, 1e-3);
  vec2 g = vec2(dot(a2 * da, Au), dot(a2 * da, Av));
  g += volt * volt * dVolt * vec2(Bu.y, Bv.y) + smoke * smoke * dSmoke * vec2(Bu.x, Bv.x);
  float e = clamp((B.z - .10) / .24, 0., 1.);
  s.mass = max(max(max(A.x, A.y), max(A.z, A.w)), max(B.x * .75, B.y));
  s.gold = e * e * (3. - 2. * e);
  s.press = B.w;
  s.h = RELIEF_CLAY * body + RELIEF_GOLD * s.gold + RELIEF_PRESS * B.w;
  s.slope = (RELIEF_CLAY * g * k + RELIEF_GOLD * 6. * e * (1. - e) / .24 * vec2(Bu.z, Bv.z) + RELIEF_PRESS * vec2(Bu.w, Bv.w)) * scale;
  return s;
}
`

export const VESSEL_VERT = /* glsl */ `
${COMMON}
${WALLS}
${SKIN}
layout(location = 0) in vec4 aGrid;
uniform int uIndex;
uniform int uRows; // of the outside; 0 in the reflection, where no outline is close enough to need more than the bare wall
out vec3 vP;
out vec4 vG;
// How squarely the bare wall faces the eye: 1 in the middle, 0 on the outline, less than that behind it.
float squarely(int i, vec3 er, float v) {
  vec2 w = wallAt(i, v), a = axisAt(i, v);
  vec3 n = normalize(er * V0[i].z - vec3(0., w.y, 0.));
  return dot(n, normalize(uEye.xyz - vec3(a.x + er.x * w.x, V3[i].z + v * V0[i].z, a.y + er.z * w.x)));
}
void main() {
  int i = uIndex;
  float v = aGrid.y, k = aGrid.z, H = V0[i].z;
  int part = int(aGrid.w + .5);
  // Columns stand closer together towards the outline: only there does relief show in the shape.
  vec2 eyeward = uEye.xz - axisAt(i, .5) + 1e-5;
  float s = aGrid.x - .5, turn = atan(eyeward.x, eyeward.y) / TAU + s + .4 / (2. * TAU) * sin(2. * TAU * s), a = turn * TAU;
  vec3 er = vec3(sin(a), 0., cos(a));
  float bulk = 0.;
  if (part == ${PART.outside} && uRows > 0) {
    // For the same reason rows are folded together where the wall faces the eye. Whole blocks at a time, so that no row
    // overtakes its neighbour; the surface stays closed, as the vertices are still shared.
    float rows = float(uRows), row = floor(v * rows + .5), block = floor(row / ${BLOCK}.) * ${BLOCK}.;
    float f = squarely(i, er, min((block + ${BLOCK / 2}.) / rows, 1.));
    float fold = f > .80 || f < -.40 ? ${BLOCK}. : f > .66 ? 4. : f > .50 ? 2. : 1.;
    v = min((block + floor((row - block) / fold + .5) * fold) / rows, 1.);
    f = squarely(i, er, v);
    bulk = smoothstep(.80, .56, f) * smoothstep(-.40, -.30, f);
  }
  float u = turn - COMB_ANGLE - V0[i].w * (v - .5) + V1[i].x;
  float r = wallAt(i, v).x * plated(i, u), y = v * H;
  if (part == ${PART.outside}) {
    // The grid cannot follow the edge of a bead: it would come out serrated. It carries the bulk, the edge is drawn per
    // pixel. Seen squarely the bulk is left out as well, since rows that far apart would make the marks wobble as they pass.
    if (bulk > 0.) {
      Skin s = skinAt(vec2(u, v), V3[i].y, SOFT);
      r += (RELIEF_CLAY * smoothstep(.0, .8, s.mass) + RELIEF_GOLD * s.gold * .5 + RELIEF_PRESS * s.press) * bulk;
    }
  } else if (part == ${PART.lip}) {
    float b = k * TAU * .5;
    r += -WALL * .5 + cos(b) * WALL * .5;
    y += sin(b) * WALL * .5;
  } else if (part == ${PART.inside}) {
    r = max(r - WALL, .02);
    y = mix(WALL, H, v);
  } else if (part == ${PART.bottom}) {
    r = max(r - WALL, .02) * k;
    y = WALL;
  } else {
    y = k < .9 ? .014 : 0.;
    r *= k;
  }
  if (FINGERS > 0 && part >= ${PART.outside} && part <= ${PART.inside}) { vec2 g; r += pressed(i, turn, v, r, g); }
  // a lip that a hand is about to take flares towards it
  if (part >= ${PART.outside} && part <= ${PART.inside}) r += .016 * V7[i].y * smoothstep(.86, 1., v) + .010 * V7[i].w * smoothstep(.12, .0, v);
  vec2 axis = axisAt(i, v);
  vP = vec3(axis.x + er.x * r, V3[i].z + y, axis.y + er.z * r);
  vG = vec4(u, v, k, aGrid.w);
  gl_Position = uViewProj * vec4(vP, 1.);
}
`

/** Colour of the bare wall by the clay it is made of. */
export const SHELL = [
  [0.79, 0.805, 0.81],
  [0.72, 0.785, 0.76],
  [0.79, 0.745, 0.71],
  [0.085, 0.088, 0.1],
  [0.63, 0.665, 0.71],
  [0.64, 0.685, 0.79],
]

export const VESSEL_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
${SKY}
${SKIN}
${STAR}
${WELLS}
${LEVELS}
${MATTER}
${HEAT}
${PULSE}
${PROBE}
uniform int uIndex;
#ifdef SHARDS
// Nobody looks through a shard for long. What a whole wall shows of the room behind it is left out, and with that a good
// part of what there is to compile.
const int uPlain = 1;
#undef PROBED
#define PROBED(i) false
#undef FINGERS
#define FINGERS 0
#else
uniform int uPlain;
#endif
in vec3 vP;
in vec4 vG;
out vec4 oColor;

const vec3 SHELL[6] = vec3[6](${SHELL.map(vec3).join(', ')});
const vec3 GLAZE[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.glaze)).join(', ')});
// What the cut edge of a wall lets out of the light that runs inside it.
const vec3 TRIM[6] = vec3[6](vec3(.86, .94, 1.), vec3(.50, .89, 1.), vec3(1., .40, .14), vec3(.52, .28, 1.), vec3(.66, .80, 1.), vec3(.16, .36, 1.));
const vec3 KEY = vec3(-.735, .655, .175); // raking from the side of the comb, so that relief reads as relief

// The lamps of the room cool as they are turned down.
vec3 daylight(vec3 n, float key) {
  float up = n.y * .5 + .5;
  vec3 room = mix(vec3(.50, .515, .535), vec3(1.02, 1.05, 1.08), up * up * (3. - 2. * up));
  return (room * .47 + vec3(1., .985, .955) * key * .80) * mix(vec3(1), vec3(.62, .80, 1.12), uMood.x);
}

// Interference in a film a few hundred nanometres thick.
vec3 film(float c, float nm) {
  float path = 2. * 1.7 * nm * sqrt(1. - (1. - c * c) / 2.89);
  vec3 s = sin(TAU * .5 * path / vec3(640., 535., 455.));
  return s * s;
}

// Multisampling smooths edges, not highlights: where the surface turns within one pixel its reflection has to be blurred,
// or thin lips and small beads crawl with broken lines of light.
float calm(vec3 n) { return min(length(fwidth(n)) * .55, .6); }

// What the fingers do to the glass. light: what it gives off. tone: what daylight is multiplied by.
void handled(int i, float turn, float v, float r, float pixel, out vec3 light, out vec3 tone) {
  light = vec3(0);
  tone = vec3(1);
  float lit = .22 + .78 * V1[i].z;
  for (int k = 0; k < FINGERS; k++) {
    if (int(T0[k].x) != i) continue;
    vec3 own = T1[k].rgb;
    float glow = T2[k].y, gleam = T1[k].w;
    vec2 d = vec2(fract(turn - T0[k].y + .5) - .5, v - T0[k].z) * vec2(TAU * r, V0[i].z);
    float R = max(T0[k].w * .8, .05), x2 = dot(d, d) / (R * R);
    if (x2 > 22. && abs(d.y) > 3. * R) continue;
    // Newton's rings: two sheets of glass pressed together, flat where the finger is, with a gap that opens around it
    float lag = 210. + max(x2 - .10 - .5 * glow, 0.) * 560.;
    float reach = exp(-x2 * .34) * glow;
    float fine = smoothstep(1.6, 4., .45 * R / (sqrt(x2) + .3) / pixel);
    vec3 rings;
    if (gleam == 1.) {
      // coherent light keeps its fringes to a high order, and sparkles on anything rough
      float w = sin(TAU * .5 * lag * 1.5 / 633.);
      vec2 cell = floor(vec2(turn * r * TAU, v * V0[i].z) / max(pixel * 1.4, .003));
      rings = own * mix(.5, w * w, fine) * (.30 + 2.2 * pow(hash12(cell + floor(TIME * 10.)), 4.));
    } else {
      rings = strain(lag);
      rings = mix(vec3(.46), mix(vec3(luma(rings)), rings, .8), exp(-sq(lag / 2300.)) * fine);
    }
    // the thinned wall lets the light well up, hottest under the fingertip itself
    float middle = (.34 * exp(-x2 * 2.2) + 1.5 * exp(-x2 * 26.)) * glow;
    // The wall that has slid away under the finger is still warm.
    float since = fract(T0[k].y - turn) / max(V1[i].y, 1e-3);
    float wake = exp(-since / .22) * step(since, T2[k].z) * step(1e-3, V1[i].y) * smoothstep(0., 1.6 * R, -d.x) * exp(-sq(d.y / R) * 2.6) * glow;
    if (gleam == 2.) {
      float gone = clamp(exp(-x2 * 1.1) * glow * 1.25 + wake * .4, 0., 1.);
      float brim = exp(-sq((sqrt(x2) - 1.2) / .10)) * glow;
      tone *= (1. - .95 * gone) * (1. - .5 * brim);
      light += (own * brim * .45 + rings * reach * smoothstep(1., 2., x2) * .20) * lit;
      continue;
    }
    light += (rings * mix(vec3(1), own, .25) * reach * .30 + own * (middle * 1.3 + wake * .16)) * lit;
    tone *= mix(vec3(1), .42 + .92 * rings, clamp(reach * 1.05, 0., 1.)) * mix(vec3(1), .30 + own * .80, clamp(middle * 1.4 + wake * .4, 0., 1.));
  }
}

struct Hull {
  float gap;   // 1 where two plates part
  float light; // what comes out between them
  float line;  // what is ruled into them
  float vent;  // slats, on a few
  float tone;  // no two plates are quite alike
};
// Whether there is a joint at all. Were they all there it would be the grid of a globe; the downbeat always has one.
float parts(float k, float band, float n, float seed) { k = mod(k, n); return k < .5 ? 1. : step(.36, hash12(vec2(k * 3.1 + seed, band * 7.7))); }
// Plates are as long as a few beats and as high as an octave, so the joints are a scale one can read. Most of them are shut
// for good, and only every third opens as the body plays: with light in all of them it was a paper lantern.
Hull hullAt(int i, vec2 uv, float R, float pixel, float open) {
  vec4 p = V9[i];
  float seed = V3[i].y * 5.3 + 1., o = uv.y * p.y - p.z, band = floor(o), rise = V0[i].z / p.y, wide = TAU * R / p.x;
  float a = uv.x * p.x, k = floor(a), low = fract(o) * rise, first = k;
  float left = mix(9., fract(a) * wide, parts(k, band, p.x, seed)), right = mix(9., (1. - fract(a)) * wide, parts(k + 1., band, p.x, seed));
  for (int q = 0; q < 3; q++) first -= 1. - parts(first, band, p.x, seed);
  float ring = min(low, rise - low), side = min(left, right), d = min(side, ring), id = hash12(vec2(mod(first, p.x) * 1.7 + seed, band * 3.3 + 2.));
  float name = ring < side ? hash12(vec2(mod(k, p.x) * 2.3 + seed, (low < rise - low ? band : band + 1.) * 5.1 + 7.)) : hash12(vec2(mod(left < right ? k : k + 1., p.x) * 4.3 + seed, band * 9.1 + 4.));
  float slit = step(.66, name), w = .0019 + (.002 + .0075 * open) * slit, least = pixel * .7, eff = max(w, least), fine = max(.0011, least), thin = min(1., .0015 / fine);
  Hull h;
  h.gap = smoothstep(eff + pixel, eff - pixel, d) * min(1., w / least);
  h.light = slit * (exp(-sq(d / (eff * .8))) * min(1., w / least) + .09 * open * exp(-d / .035));
  // A second line runs around inside of some, and along the root of every octave stand the quarters of the beats.
  float beats = V2[i].y, q4 = beats * 4., tick = abs(fract(uv.x * q4 + .5) - .5) / q4 * TAU * R, whole = step(abs(fract(uv.x * beats + .5) - .5) * 8., .5);
  h.line = max(exp(-sq((d - .026) / fine)) * step(.52, id), exp(-sq(tick / fine)) * step(low, .012 + .014 * whole) * step(pixel, .006)) * thin;
  h.vent = step(.80, id) * step(.036, d) * smoothstep(.0045, .0018, pixel) * smoothstep(-.35, .35, cos(low * TAU / .0135));
  h.tone = id;
  return h;
}

float thicknessAt(vec2 uv, float layer) {
  vec3 q = vec3(uv.x + .5 / COLS, uv.y, layer);
  return reliefOf(textureLod(uFieldA, q, 0.), textureLod(uFieldB, q, 0.));
}
#ifdef WITHIN
${WITHIN}
#endif

uniform vec4 uBroken; // the last blow: u, v; seconds since; force, 0 when all is healed
#ifdef SHARDS
in vec2 vAt;
flat in vec4 vShares;
flat in vec3 vEye; // where the eye is for somebody who sits on the shard
#endif

// What the fire leaves in a wall once it has gone.
vec3 afterglow(int i, float share) { return incandescent(.33 + .36 * V6[i].w * share) * (1. - V1[i].z); }
// The glaze pings while it cools (engine.ts): one plate after another lets go of its neighbours.
vec3 pinging(int i, vec3 m, vec2 uv, float R, float pixel) {
  int clay = int(V3[i].x + .5);
  float cooling = V6[i].w, H = V0[i].z, rise = (uv.y - CORE_V) * H / max(R, .3), around = floor(TAU * V4[i].w / .17 + .5);
  vec2 plate = plates(vec2(uv.x * around, uv.y * H / .17) + (texture(uGas, m * 1.3).gb - .5) * .3, around);
  float after = plate.y * .94 - cooling, ping = after > 0. ? exp(-after * 26.) : 0.;
  float fine = max(.0012, pixel * .7), crack = exp(-sq(plate.x * TAU * R / around / fine)) * .0014 / fine;
  // Kept low: a wall that glows all over is the same orange pot whatever it is made of, and glass would turn into brick.
  vec3 warm = incandescent(.33 + ((clay == 0 || clay == 5 ? .24 : .34) / (1. + 1.4 * rise * rise) + (texture(uGas, m * .5).r - .5) * .34) * cooling);
  return (warm + vec3(.70, .89, 1.) * (crack * (3.2 * ping + .30 * cooling) + .10 * ping * exp(-plate.x * 9.))) * (1. - V1[i].z);
}

void main() {
  int i = uIndex;
  int part = int(vG.w + .5);
  float u = fract(vG.x), v = vG.y, H = V0[i].z, layer = V3[i].y;
  float twist = V0[i].w, phase = V1[i].x, glow = V1[i].z, heat = V1[i].w;
  int bodyId = int(V3[i].x + .5);
  vec3 shell = SHELL[bodyId];
  vec2 w = wallAt(i, v);
  float turn = angleOf(u, v, twist, phase);
  float ang = turn * TAU;
  vec3 er = vec3(sin(ang), 0., cos(ang)), ea = vec3(cos(ang), 0., -sin(ang));
#ifdef SHARDS
  // The cut runs where half of the clay belongs to somebody else.
  vec2 low = mix(vShares.xz, vShares.yw, vAt.x);
  float mine = mix(low.x, low.y, vAt.y);
  if (mine < .5) discard;
  vec2 steep = vec2(mix(vShares.y - vShares.x, vShares.w - vShares.z, vAt.y) * ${float(SHARD_COLS)} / (TAU * w.x), (low.y - low.x) * ${float(SHARD_ROWS)} / H);
  float cut = (mine - .5) / max(length(steep), 1.);
  vec3 V = vEye - vP;
#else
  vec3 V = uEye.xyz - vP;
#endif
  float away = length(V);
  V /= away;
  float pixel = uMisc.x * away;
  float day = uMood.y;
#ifdef SHARDS
  // White-hot as it breaks, a dull line while it hangs there, and bright again as it closes. Never thinner than a pixel:
  // multisampling does not smooth what is discarded, and from afar the line fell apart into dots.
  float ardour = 9. * exp(-uBroken.z * 11.) + .55 + 2.6 * smoothstep(.42, .84, uBroken.z);
  vec3 fresh = mix(vec3(1., .46, .10), vec3(1., .74, .40), clamp(ardour * .16, 0., 1.)) * ardour * (exp(-sq(cut / max(.0065, pixel * 1.3))) + .10 * exp(-cut / .022));
#endif
  vec3 core = corePos(i);
  vec3 fromCore = vP - core;
  float dw = length(fromCore);
  fromCore /= dw;
  vec3 lamp = starTint(i) * glow * 1.15 / (dw * dw + .02);
  float flare = .55 + 2.1 * struck(i, turn);
  float y = (vP.y - V3[i].z);

  // Marks that turn too fast to be followed have been smeared out before they came here (field.ts), and everything else
  // that turns with the clay has to stand still too.
  if (abs(V1[i].y) > 6.) u = turn;

  vec3 Xu = TAU * w.x * ea;
  vec3 Xv = er * w.y + vec3(0., H, 0.) + TAU * twist * w.x * ea;
  if (FINGERS > 0 && part == ${PART.outside}) {
    vec2 g;
    pressed(i, turn, v, w.x, g);
    Xu += er * g.x;
    Xv += er * g.y;
  }
  vec3 Nw = normalize(cross(Xu, Xv));

  // Layers of the print, 190 per unit, a texture for close-ups only. They are all alike: uneven ones look like wood grain.
  float py = y * 190.;
  float seen = smoothstep(.22, .05, pixel * 190.);
  float grain = cos(py * TAU) * .5 * seen;

  vec3 color;
  // A place in the clay itself: what grew in the wall turns with it.
  vec3 m = vec3(sin(u * TAU) * w.x, y, cos(u * TAU) * w.x) + layer * vec3(.37, .71, .19);
  float seed = layer * .173 + .1, level = V2[i].w, night = uMood.x;
  float hot = smoothstep(.34, .60, heat);
  vec3 star = starTint(i) * glow;
  vec3 dozing = vec3(1., .16, .035) * (1. - glow) * breath(seed) * night;
  float perColumn = pixel / (TAU * w.x / COLS);

  if (part != ${PART.outside}) {
    vec3 N;
    float open;
    if (part == ${PART.lip}) {
      float a = vG.z * TAU * .5;
      N = normalize(er * cos(a) + vec3(0., sin(a), 0.));
      open = .95;
    } else if (part == ${PART.inside}) {
      N = -Nw;
      N = normalize(N + vec3(0., (fract(py) - .5) * .5 * seen, 0.));
      float depth = H - y, wide = wallAt(i, 1.).x;
      open = wide * wide / (wide * wide + depth * depth * 1.4);
    } else if (part == ${PART.bottom}) {
      N = normalize(mix(vec3(0., 1., 0.), -Nw, smoothstep(.2, 1., vG.z)));
      open = .12;
    } else {
      N = vec3(0., -1., 0.);
      open = .25;
    }
    float key = max(dot(N, KEY), 0.) * (part == ${PART.lip} ? 1. : open * open);
    color = shell * daylight(N, key) * open * day * (bodyId == 0 ? .35 : 1.);

    float before = 1.; // how much of what one sees from outside is still there
#ifdef WITHIN
    // Glass and indigo stay as they are and only get their score from there.
    bool among = part == ${PART.inside} || part == ${PART.bottom}, walls = bodyId > 0 && bodyId < 5;
    if (among) before = 1. - uWithin;
    vec3 sun_ = star * (.75 + .9 * level) + dozing * .40;
    vec4 cave = vec4(0);
    Place p;
    if (among) {
      p.P = vP; p.N = -Nw; p.tu = ea; p.tv = normalize(Xv); p.V = V; p.uv = vec2(u, v); p.m = m; p.room = color;
      p.v = v; p.turn = turn; p.r = w.x; p.slope = length(Xv); p.away = away; p.pixel = pixel;
      if (part == ${PART.bottom}) {
        // Around the middle of the floor an angle is no place, so there the clay is measured along its own two axes.
        float by = (turn - u) * TAU;
        p.m = vec3(sin(u * TAU) * w.x * vG.z, y, cos(u * TAU) * w.x * vG.z);
        p.uv = vec2(p.m.x / (TAU * w.x), p.m.z / H);
        p.m += layer * vec3(.37, .71, .19);
        p.tu = vec3(cos(by), 0., -sin(by));
        p.tv = vec3(sin(by), 0., cos(by));
        p.N = normalize(mix(vec3(0., 1., 0.), -Nw, .7 * smoothstep(.62, 1., vG.z)));
        p.slope = H;
        p.v = 0.;
      }
      if (walls) {
        cave = walled(i, p, core, sun_, hot, seed);
        if (part == ${PART.inside}) scored(i, p, core, sun_, hot, seed, 1., cave.rgb, cave.a);
        if (V6[i].w > .004) cave.rgb += pinging(i, p.m, p.uv, w.x, pixel);
        if (uWithin > .99 && !PROBED(i)) {
          color = squash(max(cave.rgb, 0.));
          oColor = vec4(color, 1. - cave.a * (1. - max3(color)));
          return;
        }
      }
    }
#endif
    float facing = max(dot(N, -fromCore), 0.), keep = 0.;
    if (part == ${PART.lip}) {
      vec3 R = reflect(-V, N);
      float f = .05 + .95 * pow(1. - clamp(dot(N, V), 0., 1.), 5.);
      vec3 F = bodyId == 2 ? COPPER : vec3(clamp(f * 1.6 + .05, 0., 1.));
      color += shell * lamp * facing * .10;
      color = mix(color, surroundings(vP, R, max(.06, calm(N))) + strips(R, V, .12), F);
      // light runs up inside the wall and leaves at its cut edge, as in a sheet of acrylic
      color += TRIM[bodyId] * (star * (.03 + .62 * pow(max(N.y, 0.), 9.)) + (dozing * .08 + vec3(.05, .06, .08) * night) * pow(max(N.y, 0.), 3.)) * (1. - .8 * hot);
      keep = bodyId == 4 ? .80 : bodyId == 0 ? .30 : 0.;
      if (bodyId == 4) color *= .35;
    } else if (part != ${PART.base}) {
      float up = part == ${PART.inside} ? v : 0.;
      vec3 h = normalize(V - fromCore), here = lamp * (.35 + .65 * facing) + dozing * .30 / (dw * dw + .05);
      vec3 shine = vec3(1., .95, .88) * lamp * (.030 * pow(max(dot(N, h), 0.), 18.) + .10 * pow(max(dot(N, h), 0.), 240.));
      float cover;
      vec3 print = part == ${PART.inside} ? printFrom(vec2(u, up), layer, lamp * flare, glow, perColumn, cover) * before : vec3(0);
      cover *= part == ${PART.bottom} ? 0. : before;
      vec4 veins = texture(uGas, m * .42);
      if (bodyId == 0) { color += print + (shine + here * .010) * mix(.25, 1., before); keep = .84 * (1. - .85 * cover); }
      else if (bodyId == 1) color += pow(vec3(.32, .74, 1.), vec3(.6 + 1.5 * veins.r)) * here * .15 + shine + print * .5;
      else if (bodyId == 2) color += COPPER * (here * .045 + shine * 3.) + print * .4;
      else if (bodyId == 3) color += shine * 1.6 + vec3(.30, .10, .62) * here * .010 + print;
      else if (bodyId == 4) {
        // no wall to be seen in there either, only smoke with a light in it
        float tc = dot(core - vP, V), off = max(length(core - vP - V * tc), .06), out_ = (H - y) / max(V.y, .02), fog = (atan((out_ - tc) / off) + atan(tc / off)) / off;
        color += mix(vec3(.34, .55, 1.), vec3(1., .92, .82), exp(-off * 2.6)) * (star * fog * .016 + dozing * fog * .004) * (.25 + 1.3 * veins.r) + vec3(.008, .012, .019) * night + print;
        if (hot > .001) color += flames(vP - core, V, 0., out_, seed, 4) * star * hot * .34;
        keep = .42;
      }
      else { color += vec3(.03, .10, .85) * here * .085 + shine + print + (uPlain == 0 && hot < .99 ? crawling(m, glow, level) : vec3(0)); keep = .40 * (1. - .85 * cover); }
    }
    if (hot > .001 && bodyId != 4 && part != ${PART.base}) {
      float up = part == ${PART.lip} ? 1. : part == ${PART.inside} ? v : 0.;
      // In there it cannot cool. Towards the lip it can, and that is what makes the mouth look deep.
      Fire fire = kindled(i, m, vec2(u, up), w.x, 1., pixel, part == ${PART.lip} ? -.10 : .20 - .34 * smoothstep(.45, 1., up));
      color *= 1. - .88 * fire.crust;
      if (part == ${PART.lip}) color += fire.light * .5 + incandescent(fire.warmth + .12) * .35 * pow(vG.z, 3.);
      else {
        // the glow that fills the space between the star and the mouth
        vec3 toStar = core - vP;
        float tc = dot(toStar, V), off = max(length(toStar - V * tc), .06), out_ = (H - y) / max(V.y, .02);
        float fog = (atan((out_ - tc) / off) + atan(tc / off)) / off;
        color += fire.light + star * vec3(1., .50, .17) * hot * fog * .030;
      }
      keep *= 1. - min(max3(fire.light), 1.);
    }
    vec3 left = part == ${PART.base} ? vec3(0) : afterglow(i, part == ${PART.lip} ? .62 : part == ${PART.inside} ? 1. - .45 * v : 1.);
#ifdef WITHIN
    if (among && !walls && V6[i].w > .004) left = mix(left, pinging(i, p.m, p.uv, w.x, pixel), uWithin);
#endif
    color += left;
#ifdef WITHIN
    if (among && walls) {
      color = mix(color, cave.rgb, uWithin);
      keep = mix(keep, cave.a, uWithin);
    } else if (part == ${PART.inside}) scored(i, p, core, sun_, hot, seed, uWithin, color, keep);
#endif
    if (part == ${PART.lip} && V7[i].y > .003) {
      vec3 s = sheen(430. + 620. * vG.z + 260. * sin(TAU * turn * 2. - TIME * 1.6));
      float run = pow(.5 + .5 * cos(TAU * (turn - TIME * .22)), 24.);
      color = mix(color, color * (.25 + s) + (s * (.35 + glow * .5) + run * 1.6) * mix(.10, 1., uMood.x), V7[i].y);
      keep *= 1. - V7[i].y;
    }
    if (PROBED(i)) {
      // Behind an open wall there is no clay either. The far side is drawn by the wall in front of it, and here only where one looks in over the lip.
      float height = part == ${PART.lip} ? 1. : part == ${PART.inside} ? v : 0., ray = opened(i, height);
      vec3 drawn = part == ${PART.lip} ? PULSE * .7 * (hair(vG.z * WALL * 1.57, pixel * 1.4) + hair((1. - vG.z) * WALL * 1.57, pixel * 1.4)) : vec3(0);
      if (part == ${PART.inside}) drawn = drafted(i, vec2(u, v), inkAt(vec2(u, v), layer), pixel / max(abs(dot(Nw, V)), .16), passed(i, v), 0.) * .34;
      float a = min(max3(drawn), 1.) * day;
      color = mix(color, mix(drawn * night, vec3(.045, .085, .13) * a, day), ray) + PULSE * climbing(i, height, pixel) * .5 * night;
      keep = mix(keep, 1. - a, ray);
    }
#ifdef SHARDS
    // The inner face is made to be looked at over the lip, and turned to the light it was one flat colour.
    vec4 vein = texture(uGas, m * 1.3);
    color = color * (.30 + 1.25 * sq(smoothstep(.22, .74, vein.r)) + .9 * pow(vein.g, 6.)) + fresh;
#endif
    color = squash(max(color, 0.));
    oColor = vec4(color, 1. - keep * (1. - max3(color)));
    return;
  }

#ifndef WITHIN
  Skin s = skinAt(vec2(u, v), layer, max(SOFT, pixel * 1.1 / vec2(TAU * w.x / COLS, H / ROWS)));
  float hv = s.slope.y;
  float total = s.a.x + s.a.y + s.a.z + s.a.w + s.b.x + s.b.y;
  float cover = smoothstep(.02, .30, total);
  // The ceramic keeps its print lines; the beads are fire-polished, and so is clear glass, all but a trace of them: a line
  // that is mirrored in ribs comes apart into a zigzag.
  float bulge = fract(py) - .5;
  hv += -sin(bulge * TAU) * (bodyId == 0 ? .002 : .022) * H * seen * (1. - cover) * (1. - s.gold);
  vec2 slope = s.slope;
  vec3 N = normalize(cross(Xu + er * slope.x, Xv + er * hv));
  N = normalize(mix(N, Nw, .72 * s.gold)); // a seam only a few columns wide would sparkle like foil
  float bare = (1. - cover) * (1. - s.gold), level_ = smoothstep(.03, .55, level) * glow;
  Hull hull = Hull(0., 0., 0., 0., .5);
  if (uPlain == 0) {
    hull = hullAt(i, vec2(u, v), w.x, pixel, level_);
    // Flat plates lie a hair out of true, or two of them would mirror the same.
    N = normalize(N + (ea * (fract(hull.tone * 17.) - .5) + vec3(0., fract(hull.tone * 31.) - .5, 0.)) * .10 * bare);
  }
  N = swung(N, -askew(i, u) * V9[i].w);
  Nw = swung(Nw, -askew(i, u) * V9[i].w);
  float nv = clamp(dot(N, V), 1e-3, 1.);
  if (dot(N, V) < 0.) N = normalize(N - V * dot(N, V) * 1.02);

  // relief shadows: walk over the skin towards the key light
  vec3 tu = normalize(Xu), tv = normalize(Xv);
  float keyMacro = dot(Nw, KEY);
  float shade = 1.;
  if (day > .01 && uPlain == 0) {
    vec2 along = vec2(dot(KEY, tu) / (TAU * w.x), dot(KEY, tv) / length(Xv));
    float climb = max(keyMacro, .12);
    for (int k = 1; k <= 7; k++) {
      float t = .012 * float(k) + .004 * dither(gl_FragCoord.xy);
      float over = thicknessAt(vec2(u, v) + along * t, layer) - (s.h + climb * t);
      shade = min(shade, 1. - smoothstep(-.004, .016, over));
    }
  }
  float key = clamp((dot(N, KEY) + .18) / 1.18, 0., 1.) * mix(.35, 1., shade);
  float foot = smoothstep(-.1, .55, y / H);
  float ao = mix(.72, 1., foot);
  vec3 E = daylight(N, key) * ao;

  // ---- what is printed on it: shares of the clays, and the tilt of its surface against the wall
  float sum = max(total, 1e-3);
  vec4 wa = s.a / sum;
  vec2 wb = s.b / sum;
  vec3 q = N - Nw * dot(N, Nw);
  float lean = length(q), rim = smoothstep(.12, .85, lean);
  float thick = clamp(s.h / RELIEF_CLAY, 0., 1.3);

  // ---- the wall itself, and all that is seen through it
  float nv0 = max(dot(Nw, V), 0.), out_ = sqrt(max(1. - nv0 * nv0, 0.)); // 0 in the middle, 1 on the silhouette
  vec3 right = normalize(uRayX.xyz), up = normalize(uRayY.xyz);
  float lens = (1.15 * wa.x + .8 * wa.w + .8 * wb.y + .3 * wa.y) * cover;
  vec3 d = normalize(-V - q * lens - (Nw - V * nv0) * .20 * sq(out_));
  vec3 toStar = core - vP;
  float tc = dot(toStar, d);
  vec3 miss = d * tc - toStar;
  float off = max(length(miss), .035);
  float toward = max(dot(d, normalize(toStar)), 0.);
  vec3 beneath = vec3(0), bareF = vec3(.045 + .955 * pow(1. - nv, 5.));
  float bareRough = .02, keep = 0.;
  // How much of a light that falls on it the bare wall throws back to all sides. Clear glass throws back nothing: at five
  // per cent it was a bowl of grey plastic as soon as one saw it from the side of the sun.
  vec3 matt = vec3(.006);
  if (bodyId == 0 || bodyId == 4 || bodyId == 5) {
    vec3 gone = across(i, vP, d);
    float veil = 0., fog = (atan((gone.x - tc) / off) + atan(tc / off)) / off;
    vec4 disc = tc > 0. ? starFace(vec2(dot(miss, right), dot(miss, up)) / STAR_R, glow, heat, seed, level) : vec4(0);
    vec3 beyond = vec3(0);
    float cut = 0.;
    if (uPlain == 0 && gone.z > .5) {
      vec3 P2 = vP + d * gone.x, from = P2 - core;
      vec2 axis = axisAt(i, gone.y);
      float turn2 = atan(P2.x - axis.x, P2.z - axis.y) / TAU, u2 = columnAt(turn2, gone.y, twist, phase);
      beyond = printFrom(vec2(u2, gone.y), layer, star * 1.15 / (dot(from, from) + .02) * (.55 + 2.1 * struck(i, turn2)), glow, perColumn, cut);
      if (bodyId == 5 && hot < .99) {
        float r2 = wallAt(i, gone.y).x;
        beyond += crawling(vec3(sin(u2 * TAU) * r2, gone.y * H, cos(u2 * TAU) * r2) + layer * vec3(.37, .71, .19), glow, level) * .6;
      }
    }
    float clear = (1. - .85 * cut) * (1. - disc.a);
    // Towards the silhouette the wall turns into a lens and shows the room behind it upside down, split into colours.
    vec2 radius = w.x / (away * uMisc.x) * uSize.zw;
    vec2 bend = -(vec2(dot(Nw, right), dot(Nw, up)) * .95 * sq(smoothstep(.30, 1., out_)) + vec2(dot(q, right), dot(q, up)) * lens) * radius;
    float bent = max(smoothstep(.42, .72, out_), cover * step(.05, lens));
    vec3 room = vec3(0);
    if (uPlain == 0 && bent > .003) {
      vec2 at = gl_FragCoord.xy * uSize.zw;
      // The colours part by a few pixels at most: a lens this strong would tear a line up close into three bare ones.
      float split = min(.07, .0011 * uSize.y / max(length(bend * uSize.xy), 1e-3));
      room = vec3(unsquash(textureLod(uBehind, at + bend * (1. - split), 0.).rgb).r, unsquash(textureLod(uBehind, at + bend, 0.).rgb).g, unsquash(textureLod(uBehind, at + bend * (1. + split), 0.).rgb).b);
    }
    if (bodyId == 0) {
      // Where the line of sight stays inside the wall it runs a long way through glass, along light that is caught in there.
      float edge = smoothstep(.86, .94, out_) * smoothstep(1., .955, out_), line = exp(-sq((out_ - .885) / .022));
      float caught = .15 + .85 * exp(-sq((v - CORE_V) * 2.4)) * (.4 + 1.2 * vnoise(vec2(v * 26., layer)));
      vec3 tint = pow(vec3(.90, .975, .965), vec3(min(1. / max(nv0, .1), 7.))) * (1. - .55 * line);
      beneath = tint * (disc.rgb + star * fog * .0042 + dozing * fog * .0016 + beyond * (1. - disc.a) + room * clear * bent);
      beneath += (star * .17 * caught + dozing * .03 * caught + vec3(.014, .024, .042) * night) * edge;
      beneath += shell * E * day * .10;
      keep = luma(tint) * clear * (1. - bent);
    } else if (bodyId == 4) {
      // Frozen smoke has no surface. What one sees is how much of it the line of sight has crossed, so the outline dissolves.
      float puff = texture(uGas, m * .50 + vec3(0., TIME * .006, 0.)).r * .66 + texture(uGas, m * 1.7 - vec3(0., TIME * .011, 0.)).r * .34;
      float dense = .34 + 2.0 * smoothstep(.28, .78, puff);
      veil = 1. - exp(-gone.x * dense);
      vec3 blue = mix(vec3(.34, .55, 1.), vec3(1., .92, .82), exp(-off * 2.6));
      beneath = disc.rgb * exp(-max(tc, 0.) * dense * .9) + blue * (star * fog * .024 + dozing * fog * .006) * (.30 + 1.0 * puff) * smoothstep(0., .55, veil);
      if (hot > .001 && uPlain == 0) beneath += flames(-toStar, d, 0., gone.x, seed, 6) * star * hot * .34;
      beneath += beyond * (1. - veil * .8) + vec3(.020, .030, .050) * night * veil * (.5 + puff) + shell * E * day * veil;
      beneath += room * (1. - veil) * bent * .8;
      keep = (1. - veil) * clear * (1. - bent * .8);
      bareF = vec3(0);
      bareRough = .7;
      matt = vec3(.20, .27, .40) * veil * (.10 + 1.5 * sq(smoothstep(.30, .72, puff)));
    } else {
      vec3 tint = pow(vec3(.10, .26, .94), vec3(.50 / max(nv0, .16)));
      beneath = tint * (disc.rgb * 1.3 + star * fog * .010 + dozing * fog * .004 + beyond * (1. - disc.a) * 1.3 + room * clear * bent * .8);
      beneath += vec3(.012, .045, .55) * (star * (.05 + .20 * smoothstep(.80, .97, out_)) + vec3(.03) * night) + GLAZE[5] * E * day * .6;
      if (uPlain == 0) beneath += crawling(m, glow, level);
      keep = luma(tint) * clear * (1. - bent) * .8;
      bareF *= 1.3;
      matt = GLAZE[5] * .4;
    }
  } else if (bodyId == 1) {
    // It lets light in a long way and never lets it out where it went in.
    vec4 veins = texture(uGas, m * .36), fine = texture(uGas, m * 1.9);
    float path = (.55 + 2.1 * smoothstep(.28, .78, veins.r * .68 + fine.r * .32)) / max(nv0, .26);
    vec3 deep = pow(vec3(.26, .62, .92), vec3(path));
    beneath = deep * (star * (.19 / (dw * dw + .10)) * (.35 + .65 * max(dot(Nw, fromCore), 0.)) * .5 + dozing * .04 / (dw * dw + .1));
    beneath += sqrt(deep) * vec3(.94, 1., 1.) * (star * (pow(toward, 70.) * 1.2 + pow(toward, 10.) * .24) + dozing * vec3(.6, 1., 1.) * pow(toward, 26.) * .30);
    beneath += (vec3(.007, .018, .027) * (.22 + 1.6 * pow(out_, 5.)) * night + GLAZE[1] * E * day * .85) * (.6 + .8 * veins.b);
    bareRough = .13;
    bareF *= 2.2;
    matt = deep * (.16 + .30 * pow(out_, 3.));
  } else if (bodyId == 2) {
    // Cast and never polished: oxide in the hollows, bare metal where hands have been.
    float dull = smoothstep(.36, .66, texture(uGas, m * .47).r * .6 + texture(uGas, m * 2.3).b * .4);
    bareF = mix(COPPER, vec3(1.), pow(1. - nv, 5.)) * mix(1., .34, dull);
    bareRough = mix(.10, .34, dull);
    beneath = COPPER * E * day * .25 + COPPER * vec3(.010, .011, .014) * night;
    matt = COPPER * .14;
    float ends = sq(smoothstep(.78, 1., v)) + .6 * sq(smoothstep(.16, 0., v));
    beneath += ember(.62) * ends * glow * .20 * (1. - hot) * (1. - .5 * dull);
  } else {
    vec4 disc = tc > 0. ? starFace(vec2(dot(miss, right), dot(miss, up)) / STAR_R, glow, heat, seed, level) : vec4(0);
    // A black mirror. Only where it is thin does it admit that it is glass, and a violet one.
    float thin = sq(smoothstep(.72, 1., v)) + .35 * sq(smoothstep(.10, 0., v));
    // The star stands in it as it does in the filter one watches an eclipse through.
    beneath = vec3(.36, .12, .80) * (star * (.026 * pow(toward, 9.) + .10 * thin) + vec3(.020) * night * thin) + disc.rgb * vec3(.24, .13, .19);
    bareF = vec3(.085 + .915 * pow(1. - nv, 5.));
    bareRough = .006;
    matt = vec3(.008);
  }

  Fire fire = Fire(vec3(0), 0., 0.);
  // Smoke has no skin that could burn: there the fire stands in the middle of it.
  if (hot > .001 && bodyId != 4) {
    fire = kindled(i, m, vec2(u, v), w.x, nv0, pixel, 0.);
    beneath *= 1. - .90 * fire.crust * (bodyId == 0 || bodyId >= 4 ? .35 : 1.);
    // Metal that has been this hot keeps the colours of it, straw to violet to blue, away from the flame.
    if (bodyId == 2) bareF = mix(bareF, film(nv, 80. + 200. * smoothstep(.95, .30, fire.warmth)) * .30 + .03, hot * .85) * mix(.12, 1., max(fire.crust, 1. - hot));
    keep *= 1. - .6 * fire.crust * (bodyId == 0 || bodyId >= 4 ? .3 : 1.);
  }

  // a convex drop gathers the light on the side away from the lamp and stays dark at its contact line
  float gather = mix(.72, 1.85, smoothstep(-.45, .7, -dot(q, KEY) * 1.5));
  vec3 jade = GLAZE[1] * (.55 + .5 * key + .75 * gather * .5) * (.75 + .5 * thick) * day * ao
    * (.86 + .28 * vnoise(vec2(u * 900., v * 210.)));
  vec3 copper = GLAZE[2] * E * .35 * day;
  vec3 obsidian = GLAZE[3] * E * day;
  vec3 smoke = vec3(.60, .70, .82) * (.75 + .35 * key) * day * ao * .72;
  vec3 volt = (GLAZE[5] * (.5 + .7 * gather) + vec3(.02, .10, .42) * (1. - rim) * .55) * day * ao;
  vec3 body = jade * wa.y + copper * wa.z + obsidian * wa.w + smoke * wb.x + volt * wb.y;

  // Glass in the dark, as photographers light it: the body stays clear and shows the wall, the light that ran up inside
  // leaves along the steep edge, most of it on the side away from the star, and somewhere stands a small image of the star
  // itself. An even glow is what makes glass look like plastic.
  vec3 lg = lamp * (flare * .9 + .55);
  vec3 iris = film(nv, 330. + 110. * vnoise(vec2(u * 60., v * 12.)) + 60. * thick);
  float hit = struck(i, turn);
  vec3 side = fromCore - Nw * dot(fromCore, Nw) + Nw * dot(V, Nw) - V; // along the wall, away from star and eye
  side /= max(length(side), .12);
  float far = clamp(dot(q, side) / max(lean, .05) * .5 + .5, 0., 1.);
  far *= far;
  // From afar a bright rim around a clear drop is only an outline, so there the light fills the whole drop like a pearl.
  float small = smoothstep(.0014, .0046, pixel);
  float lo = mix(.73, mix(.42, .30, small), far), wide = mix(.24, .42, small);
  vec3 seam = smoothstep(vec3(lo - .025, lo, lo + .025), vec3(lo + wide - .025, lo + wide, lo + wide + .025), vec3(lean)) * mix(mix(.10, .05, small), 1.15, far);
  vec3 soft = vec3(smoothstep(.10, .95, lean) * mix(.12, 1., far));
  float aim = max(dot(normalize(-V - q * 1.35), -fromCore), 0.);
  float focus = pow(aim, 30.), spark = pow(aim, 900.);
  float halo = pow(max(dot(-V, -fromCore), 0.), 7.);
  float edge = rim * (1. - .6 * smoothstep(.75, 1., rim));
  vec3 clear = beneath * mix(1., gather, day) * pow(vec3(.74, .90, .92), vec3(thick)) * (1.15 - .75 * smoothstep(.3, .8, lean));
  float cloud = .45 + 1.1 * vnoise(vec2(u * 260., v * 60.)) * (.5 + .5 * vnoise(vec2(u * 900., v * 210.)));

  vec3 through = (clear + LIGHT[0] * lg * (small * (.035 + .05 * far) + .14 * focus + 7. * spark + .80 * seam + .30 * hit)) * wa.x;
  through += LIGHT[1] * lg * ((.018 + .20 * halo + .16 * soft) * cloud + .16 * hit + .16 * focus + 2. * spark + .34 * seam) * wa.y;
  float molten = thick * thick * thick; // the thick nose of a stroke holds its heat, the thin tail has gone dark
  through += LIGHT[2] * vec3(1., .66, .42) * lg * (.004 + .06 * focus + .13 * seam + molten * (.008 + .16 * hit)) * wa.z;
  through += mix(LIGHT[3], vec3(.30, .85, 1.), .5 * rim) * lg * mix(vec3(.85), 1.5 * iris, .5) * (.010 + .22 * edge * edge + 3. * spark + .55 * seam + .30 * hit) * wa.w;
  through += mix(LIGHT[4], vec3(1., .55, .22), clamp(thick * .9, 0., .8)) * lg * (.06 + .25 * focus) * wb.x;
  through += LIGHT[5] * lg * (.010 + .04 * soft + .09 * focus + 6. * spark + .95 * seam + .5 * hit) * wb.y;
  // what shines out of the wall also has to come through the print
  through += beneath * (vec3(.55, 1.25, .95) * wa.y + vec3(.75, .26, .10) * wa.z + vec3(.16, .10, .26) * wa.w + vec3(.72) * wb.x + vec3(.10, .24, .85) * wb.y);
  // copper never quite cools; the indigo crystal fluoresces on its own
  through += vec3(1., .085, .006) * wa.z * (.006 + .055 * molten * (1. - .6 * rim)) * mix(.55, 1.6, max(glow, heat));
  through += vec3(.02, .09, .9) * wb.y * .035;
  // While the fire is out the clays give back the light they have stored, or a piece could not be read before it plays.
  vec3 stored = LIGHT[0] * .62 * wa.x + LIGHT[1] * wa.y * .75 + LIGHT[2] * wa.z * .85 + LIGHT[3] * wa.w * .85 + vec3(.26, .46, .90) * wb.x * .48 + LIGHT[5] * wb.y * 1.3;
  // On a hot wall they are the hottest: white along the middle, their own colour where they round off.
  float ridge = pow(nv, 2.) * smoothstep(.3, .95, thick), flow = 1.;
  if (hot > .001 && abs(V1[i].y) > 6.) {
    flow = threads(turn, v, seed, pixel / H);
    ridge = clamp(ridge * (.45 + .75 * flow), 0., 1.2);
  }
  through += (stored * .55 + mix(vec3(1., .22, .03) * .5, vec3(1., .80, .50) * 3.4, ridge * ridge) * (bodyId == 5 ? vec3(.28, .52, 1.6) : vec3(1)) * min(luma(stored) * 2.6, 1.)) * (1. - .85 * wb.x) * hot * (.45 + .75 * hit) * flow * glow;
  through += stored * (.045 + .16 * soft + .24 * edge) * (.86 + .14 * sin(TIME * .8 + seed * 40. + v * 5.)) * (1. - glow) * night;

  float f5 = pow(1. - nv, 5.);
  vec3 F = (vec3(.055) + .95 * f5) * (wa.x + wa.y + wb.y)
    + mix(vec3(.93, .47, .27), vec3(1.), f5) * wa.z * .9
    + (iris * .42 + .06 + .75 * f5) * wa.w
    + vec3(.012) * wb.x;
  float rough = .045 * wa.x + .10 * wa.y + .26 * wa.z + .015 * wa.w + .7 * wb.x + .05 * wb.y;

  color = body * cover;
  // Light from inside is kept apart: metals reflect red, and taking that share off their own glow turned gold olive.
  vec3 shining = mix(beneath, through, cover);

  // gold seam: a flat trace laid into the crack
  vec3 goldF = mix(vec3(1., .61, .22), vec3(1.), f5);
  color = mix(color, vec3(.30, .17, .045) * E * day, s.gold);
  F = mix(mix(bareF, F, cover), goldF * .8, s.gold);
  rough = mix(mix(bareRough, rough, cover), .32, s.gold);
  // the crack is where the star shines through the gold leaf
  float leaf = pow(vnoise(vec2(u * 150., v * 38.)), 3.);
  shining = mix(shining, vec3(1., .42, .095) * (lg * (.035 + .22 * leaf) * (1. + 1.6 * hot) + (1. - glow) * night * (.03 + .10 * leaf)), s.gold);
  keep *= (1. - cover) * (1. - s.gold) * (1. - clamp(max3(F), 0., 1.));

  // ---- the hull: closed lines while it sleeps, and the light inside gets out between the plates as it plays
  if (uPlain == 0) {
    float shut = hull.gap * bare * (bodyId == 4 ? .35 : 1.);
    vec3 leak = TRIM[bodyId] * (star * (.12 + 1.1 * level_ + 1.6 * hit) * (1. + hot) + vec3(.07) * (1. - glow) * night);
    F *= mix(1., .55 + .9 * hull.tone, bare) * (1. - .92 * shut) * (1. - .55 * hull.vent * bare);
    rough = mix(rough, rough + .16 * fract(hull.tone * 7.), bare * step(1., float(bodyId)));
    color *= (1. - .80 * shut) * (1. - .45 * hull.vent * bare);
    shining *= mix(1., .80 + .40 * hull.tone, bare) * (1. - .85 * shut) * (1. - .60 * hull.vent * bare);
    shining += leak * hull.light * bare + TRIM[bodyId] * hull.line * bare * (.018 * night + star * .035);
    color *= 1. - .35 * hull.line * bare * day;
    keep *= 1. - .75 * shut;
    // The point it hangs on is an outlet, and the mouth sits in a collar: turned metal, whatever the rest is made of.
    float cap = (smoothstep(OUTLET, OUTLET - .006, v) + smoothstep(COLLAR, COLLAR + .006, v)) * bare * (bodyId == 4 ? 0. : 1.);
    float groove = .5 + .5 * cos(y * TAU * 46.);
    shining = mix(shining, vec3(.010, .012, .016) * night, .88 * cap);
    F = mix(F, vec3(.34, .37, .42) * (.45 + .55 * groove), cap);
    rough = mix(rough, .20, cap);
    keep *= 1. - cap;
    shining += TRIM[bodyId] * (star * (.35 + 1.6 * level_) + vec3(.05) * (1. - glow) * night) * (exp(-v * 95.) * 1.6 + exp(-sq((v - OUTLET + .003) / .0030)) + .6 * exp(-sq((v - COLLAR - .003) / .0026))) * bare;
  }

  // Water on the wall is a skin that never stops running down. It darkens the clay and mirrors whatever is around. Drops
  // would say more plainly that it is wet, but drops of glass are notes here.
  float wet = uPlain == 0 ? smoothstep(.12, 1., V2[i].z) * (1. - hot) : 0.;
  if (wet > .003) {
    vec4 run = texture(uGas, m * vec3(1.5, .30, 1.5) + vec3(0., TIME * .016, 0.)), fine = texture(uGas, m * vec3(5.2, .8, 5.2) + vec3(0., TIME * .045, 0.));
    vec3 tilt = (run.gbr - .5) * .22 + (fine.gbr - .5) * .07;
    N = normalize(N + (tilt - Nw * dot(tilt, Nw)) * wet);
    rough = mix(rough, .03, .85 * wet);
    color *= 1. - .30 * wet;
    shining *= 1. - .30 * wet * day;
    F += (1. - F) * (.016 + .30 * f5) * wet;
  }
  rough = max(rough, calm(N));

  vec3 R = reflect(-V, N);
  if (dot(R, Nw) < 0.) R = normalize(R - Nw * dot(R, Nw) * 1.4);
  vec3 seenIn = surroundings(vP, R, rough) + strips(R, V, rough);
  if (uPlain == 0 && rough < .3) seenIn += linesIn(vP, R, rough);
  color = color * (1. - clamp(F, 0., 1.)) + shining * (1. - .7 * f5) + seenIn * F * mix(1., ao, .5);

  // the far sun
  if (uMood.w > .2) {
    float s0 = 1.;
    for (int j = 0; j < COUNT; j++) if (j != i) s0 *= sunned(j, vP);
    float ns = max(dot(N, SUN), 0.) * smoothstep(-.05, .12, dot(Nw, SUN)) * s0;
    vec3 skin = mix(matt, GLAZE[0] * .18 * wa.x + GLAZE[1] * wa.y * .42 * cloud + GLAZE[2] * wa.z * .2 + vec3(.24, .33, .50) * wb.x * cloud + GLAZE[5] * wb.y, cover);
    color += skin * vec3(1., .97, .92) * ns * .95 * SUNLIGHT;
  }

  // light of the other vessels
  for (int j = 0; j < COUNT; j++) {
    if (j == i || V1[j].z < .004) continue;
    vec3 l; float dist;
    vec3 e = coreLight(j, vP, pixel, l, dist) / (.5 + dist * dist * .4);
    float nl = max(dot(N, l), 0.);
    vec3 half_ = normalize(l + V);
    color += e * nl * mix(matt, body / max(day, .02) * .5 + .04, cover * step(.02, day)) * .8;
    color += e * F * pow(max(dot(N, half_), 0.), mix(260., 24., rough)) * 6. * step(0., nl);
  }

  // fires that pass by on the floor
  for (int k = 0; k < EMBERS; k++) {
    vec3 l = E0[k].xyz - vP;
    float q = dot(l, l);
    if (q > 6.) continue;
    l /= sqrt(q);
    vec3 c = EMBER_LIGHT * E0[k].w * (1. - q / 6.) / (q + .02);
    color += c * (max(dot(N, l), 0.) * mix(matt, vec3(.10), cover) + F * pow(max(dot(N, normalize(l + V)), 0.), mix(260., 24., rough)) * 5.);
  }

  color += fire.light * (1. - cover);
  keep *= 1. - min(max3(fire.light) * 1.5, 1.);

  if (uPlain == 0 && V6[i].w > .004) {
    vec3 warm = pinging(i, m, vec2(u, v), w.x, pixel);
    color += warm;
    keep *= 1. - min(max3(warm) * 1.5, 1.);
  }

  // ---- what a hand can do here
  if (uPlain == 0) {
    // The teeth of the comb, ruled into the wall as hairlines. Always drawn they would turn the vessel into a gauge, so
    // they only come up where the comb reads and where a hand is.
    vec3 tooth = toothAt(v, layer);
    // A pixel's own size is not enough here: next to a silhouette the wall runs through many teeth within one of them.
    float up = length(Xv), foot = max(pixel, length(vec2(dFdx(vG.y), dFdy(vG.y))) * up), hair = max(foot * .62, .0013);
    float rule = exp(-sq((v - tooth.r) * up / hair)) * min(1., .0022 / hair) * mix(.5, 1., tooth.g) * smoothstep(2.5, 6., tooth.b * up / foot);
    float asked = .05 + .42 * exp(-sq((fract(turn - COMB_ANGLE + .5) - .5) / .035)) + .55 * V7[i].z * (.25 + .75 * smoothstep(.25, .9, nv));
    vec3 fl = vec3(0), ft = vec3(1);
    if (FINGERS > 0) {
      handled(i, turn, v, w.x, pixel, fl, ft);
      for (int k = 0; k < FINGERS; k++) if (int(T0[k].x) == i) {
        vec2 d = vec2(fract(turn - T0[k].y + .5) - .5, v - T0[k].z) * vec2(TAU * w.x, H) / vec2(.55, .20);
        asked += T2[k].y * 1.3 * exp(-dot(d, d));
      }
    }
    rule *= min(asked, 1.3) * (1. - cover * .7);
    color *= 1. - .62 * rule * day;
    color += vec3(.62, .78, 1.) * rule * uMood.x * (.045 + .16 * glow);
    // Rim and foot are taken by the edge: strain gathers there before anything touches it.
    float edge_ = V7[i].y * smoothstep(.90, .99, v) + V7[i].w * smoothstep(.16, .02, v);
    if (edge_ > .003) {
      vec3 s = sheen(300. + 900. * (V7[i].y > V7[i].w ? (v - .90) * 10. : (.16 - v) * 6.) + 170. * sin(TAU * turn * 2. - TIME * 1.6));
      color = mix(color, color * (.30 + 1.0 * s) + s * uMood.x * (.05 + .22 * glow), edge_);
    }
    color = color * ft + fl * mix(.10, 1., uMood.x);
  }

  if (PROBED(i)) {
    float ray = opened(i, v), through_ = 0., line_ = climbing(i, v, pixel);
    vec3 drawn = probed(i, vP, V, Nw, vec2(u, v), vec4(mix(stored * cover, GILT, s.gold), max(s.h, RELIEF_CLAY * .5 * s.gold)), pixel, through_);
    // By night the drawing is made of light, by day of ink.
    float a = min(max3(drawn), 1.) * day;
    color = mix(color, mix(drawn * night, vec3(.045, .085, .13) * a, day), ray);
    keep = mix(keep, through_ * (1. - a), ray);
    color = mix(color, vec3(.045, .085, .13), min(line_ * .5, .9) * day) + PULSE * line_ * night;
    keep *= 1. - min(line_, 1.);
  }

  // Gold that has only just been laid is still hot, and a light runs through all of it, away from the blow.
  if (uBroken.w > 0.) {
#ifdef SHARDS
    color += fresh + vec3(1., .50, .13) * s.gold * ardour * .35;
    keep *= 1. - min(max3(fresh), 1.);
#else
    float since = uBroken.z - ${float(MEND)}, run = abs(fract(u - uBroken.x + .5) - .5) * TAU * w.x + abs(v - uBroken.y) * H;
    color += vec3(1., .50, .13) * s.gold * (2.2 * exp(-since * 2.3) + 6. * exp(-sq((run - since * 2.8) / .11)) * exp(-since * .7));
#endif
  }

  color = squash(max(color, 0.));
  // What shows through straight is left to the blending: only there can other transparent vessels be seen.
  oColor = vec4(color, 1. - keep * (1. - max3(color)));
#endif
}
`

/** The inner side of a vessel for an eye that is in it. A program of its own: the outside needs so many registers that next to it the inside took half as long again. */
export const WITHIN_FRAG = `#define WITHIN\n${VESSEL_FRAG}`
