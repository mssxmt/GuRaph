import { CLAY_SPECS } from '../../core/contract.ts'
import { PART } from '../mesh.ts'
import { COMMON, LAMPS, TEETH_W, WALLS, vec3 } from './common.ts'
import { SKY } from './sky.ts'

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
uniform int uPlain; // 1 in the reflection: skip what a blurred mirror cannot show
out vec3 vP;
out vec4 vG;
void main() {
  int i = uIndex;
  float u = aGrid.x, v = aGrid.y, k = aGrid.z;
  int part = int(aGrid.w + .5);
  float H = V0[i].z;
  float r = wallAt(i, v).x, y = v * H;
  if (part == ${PART.outside} && uPlain == 0) {
    // The grid cannot follow the edge of a bead: it would come out serrated. It carries the bulk, the edge is drawn per pixel.
    Skin s = skinAt(vec2(u, v), V3[i].y, SOFT);
    r += RELIEF_CLAY * smoothstep(.0, .8, s.mass) + RELIEF_GOLD * s.gold * .5 + RELIEF_PRESS * s.press;
  } else if (part == ${PART.outside}) {
  } else if (part == ${PART.lip}) {
    float a = k * TAU * .5;
    r += -WALL * .5 + cos(a) * WALL * .5;
    y += sin(a) * WALL * .5;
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
  float turn = angleOf(u, v, V0[i].w, V1[i].x), a = turn * TAU;
  if (FINGERS > 0 && part >= ${PART.outside} && part <= ${PART.inside}) { vec2 g; r += pressed(i, turn, v, r, g); }
  // a lip that a hand is about to take flares towards it
  if (part >= ${PART.outside} && part <= ${PART.inside}) r += .016 * V7[i].y * smoothstep(.86, 1., v) + .010 * V7[i].w * smoothstep(.12, .0, v);
  vec2 axis = axisAt(i, v);
  vP = vec3(axis.x + sin(a) * r, V3[i].z + y, axis.y + cos(a) * r);
  vG = aGrid;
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
uniform int uIndex;
uniform int uPlain;
uniform sampler2D uTeeth;
in vec3 vP;
in vec4 vG;
out vec4 oColor;

const vec3 SHELL[6] = vec3[6](${SHELL.map(vec3).join(', ')});
const vec3 GLAZE[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.glaze)).join(', ')});
const vec3 LIGHT[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.light)).join(', ')});
const vec3 KEY = vec3(-.735, .655, .175); // raking from the side of the comb, so that relief reads as relief

// The lamps of the room cool as they are turned down.
vec3 daylight(vec3 n, float key) {
  float up = n.y * .5 + .5;
  vec3 room = mix(vec3(.50, .515, .535), vec3(1.02, 1.05, 1.08), up * up * (3. - 2. * up));
  return (room * .47 + vec3(1., .985, .955) * key * .80) * mix(vec3(1), vec3(.62, .80, 1.12), uMood.x);
}

// The star through thin alumina, by the cosine between line of sight and star: white, gold, rose, violet.
vec3 sunset(float c) {
  return vec3(1., .985, .96) * 2.4 * pow(c, 420.) + vec3(1., .86, .67) * .46 * pow(c, 64.)
    + vec3(1., .69, .55) * .115 * pow(c, 14.) + vec3(.58, .56, .82) * .052 * pow(c, 3.4);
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

float thicknessAt(vec2 uv, float layer) {
  vec3 q = vec3(uv.x + .5 / COLS, uv.y, layer);
  return reliefOf(textureLod(uFieldA, q, 0.), textureLod(uFieldB, q, 0.));
}

void main() {
  int i = uIndex;
  int part = int(vG.w + .5);
  float u = vG.x, v = vG.y, H = V0[i].z, layer = V3[i].y;
  float twist = V0[i].w, phase = V1[i].x, glow = V1[i].z, heat = V1[i].w;
  int bodyId = int(V3[i].x + .5);
  vec3 shell = SHELL[bodyId];
  vec2 w = wallAt(i, v);
  float turn = angleOf(u, v, twist, phase);
  float ang = turn * TAU;
  vec3 er = vec3(sin(ang), 0., cos(ang)), ea = vec3(cos(ang), 0., -sin(ang));
  vec3 V = uEye.xyz - vP;
  float away = length(V);
  V /= away;
  float pixel = uMisc.x * away;
  float day = uMood.y;
  vec3 core = corePos(i);
  vec3 fromCore = vP - core;
  float dw = length(fromCore);
  fromCore /= dw;
  vec3 lamp = starTint(i) * glow * 1.15 / (dw * dw + .02);
  float flare = .55 + 2.1 * struck(i, turn);
  float y = (vP.y - V3[i].z);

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
      float depth = H - y, m = wallAt(i, 1.).x;
      open = m * m / (m * m + depth * depth * 1.4);
    } else if (part == ${PART.bottom}) {
      N = normalize(mix(vec3(0., 1., 0.), -Nw, smoothstep(.2, 1., vG.z)));
      open = .12;
    } else {
      N = vec3(0., -1., 0.);
      open = .25;
    }
    float key = max(dot(N, KEY), 0.) * (part == ${PART.lip} ? 1. : open * open);
    color = shell * daylight(N, key) * open * day;
    float facing = max(dot(N, -fromCore), 0.);
    if (part == ${PART.lip}) color += shell * lamp * facing * .10;
    else if (part != ${PART.base}) {
      // The inside is dark lustre: a white one turned into a flat bright disc from above. The light of the marks shows
      // through it, so that the score can also be read by looking in.
      float up = part == ${PART.inside} ? v : 0.;
      vec3 h = normalize(V - fromCore);
      color += vec3(.40, .60, 1.) * lamp * lamp * facing * .0032;
      color += vec3(1., .95, .88) * lamp * (.030 * pow(max(dot(N, h), 0.), 18.) + .10 * pow(max(dot(N, h), 0.), 240.));
      if (part == ${PART.inside}) color += textureLod(uLamp, vec3(u + .5 / COLS, up, layer), 3.).rgb * lamp * (.35 + .65 * flare) * .16;
    }
    float f = .05 + .95 * pow(1. - max(dot(N, V), 0.), 5.);
    if (part == ${PART.lip}) {
      color = mix(color, surroundings(vP, reflect(-V, N), max(.06, calm(N))), clamp(f * 1.6 + .05, 0., 1.));
      // light runs up inside the wall and leaves at its cut edge, as in a sheet of acrylic
      color += vec3(.86, .94, 1.) * starTint(i) * glow * (.03 + .62 * pow(max(N.y, 0.), 9.));
    }
    color += ember(heat) * scorch(heat) * (part == ${PART.lip} ? .5 : 1.2);
    if (part == ${PART.lip} && V7[i].y > .003) {
      vec3 s = sheen(430. + 620. * vG.z + 260. * sin(TAU * turn * 2. - TIME * 1.6));
      float run = pow(.5 + .5 * cos(TAU * (turn - TIME * .22)), 24.);
      color = mix(color, color * (.25 + s) + (s * (.35 + glow * .5) + run * 1.6) * mix(.10, 1., uMood.x), V7[i].y);
    }
    oColor = vec4(squash(color), 1.);
    return;
  }

  Skin s = skinAt(vec2(u, v), layer, max(SOFT, pixel * 1.1 / vec2(TAU * w.x / COLS, H / ROWS)));
  float hv = s.slope.y;
  float total = s.a.x + s.a.y + s.a.z + s.a.w + s.b.x + s.b.y;
  float cover = smoothstep(.02, .30, total);
  // the ceramic keeps its print lines; the beads are fire-polished
  float bulge = fract(py) - .5;
  hv += -sin(bulge * TAU) * .022 * H * seen * (1. - cover) * (1. - s.gold);
  vec2 slope = s.slope;
  vec3 N = normalize(cross(Xu + er * slope.x, Xv + er * hv));
  N = normalize(mix(N, Nw, .72 * s.gold)); // a seam only a few columns wide would sparkle like foil
  float nv = max(dot(N, V), 1e-3);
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

  // ---- the bare ceramic
  vec3 bare = shell * (1. + grain * .030) * E * day;
  float straight = max(dot(-V, -fromCore), 0.);
  // Thin alumina, like the tube of a sodium lamp, and as opalescent as a thin sky: around the star it is a sunset, white to
  // gold to rose, and what is scattered sideways comes out blue. With warm tones alone the vessels looked like varnished wood.
  // A bolder pattern in the wall (a printed lattice was tried) competed with the marks and read as folk pottery.
  float reach = pow(.80 / dw, 3.) * (.25 + .75 * max(dot(Nw, fromCore), 0.));
  vec3 bareGlow = mix(vec3(1.), shell / max3(shell), .5) * starTint(i) * glow * (1. + grain * .10) * (vec3(.24, .38, .80) * .017 * reach + sunset(straight));
  if (bodyId == 3) bareGlow *= .34;

  // ---- what is printed on it
  float sum = max(total, 1e-3);
  vec4 wa = s.a / sum;
  vec2 wb = s.b / sum;
  vec3 q = N - Nw * dot(N, Nw);
  float rim = smoothstep(.12, .85, length(q));
  float thick = clamp(s.h / RELIEF_CLAY, 0., 1.3);
  // a convex drop gathers the light on the side away from the lamp and stays dark at its contact line
  float gather = mix(.72, 1.85, smoothstep(-.45, .7, -dot(q, KEY) * 1.5));
  vec3 under = shell * daylight(Nw, clamp((keyMacro + .18) / 1.18, 0., 1.)) * ao * day;

  vec3 glass = under * gather * pow(vec3(.60, .845, .875), vec3(thick * 1.2)) * mix(1., .42, smoothstep(.55, 1., rim));
  vec3 jade = GLAZE[1] * (.55 + .5 * key + .75 * gather * .5) * (.75 + .5 * thick) * day * ao
    * (.86 + .28 * vnoise(vec2(u * 900., v * 210.)));
  vec3 copper = GLAZE[2] * E * .35 * day;
  vec3 obsidian = GLAZE[3] * E * day;
  vec3 smoke = mix(under, vec3(.60, .70, .82) * (.75 + .35 * key) * day * ao, .72);
  vec3 volt = (GLAZE[5] * (.5 + .7 * gather) + vec3(.02, .10, .42) * (1. - rim) * .55) * day * ao;
  vec3 body = glass * wa.x + jade * wa.y + copper * wa.z + obsidian * wa.w + smoke * wb.x + volt * wb.y;

  // Glass in the dark, as photographers light it: the body stays clear and shows the wall, the light that ran up inside
  // leaves along the steep edge, most of it on the side away from the star, and somewhere stands a small image of the star
  // itself. An even glow is what makes glass look like plastic.
  vec3 lg = lamp * (flare * .9 + .55);
  vec3 iris = film(nv, 330. + 110. * vnoise(vec2(u * 60., v * 12.)) + 60. * thick);
  float hit = struck(i, turn);
  vec3 side = fromCore - Nw * dot(fromCore, Nw) + Nw * dot(V, Nw) - V; // along the wall, away from star and eye
  side /= max(length(side), .12);
  float lean = length(q);
  float far = clamp(dot(q, side) / max(lean, .05) * .5 + .5, 0., 1.);
  far *= far;
  // From afar a bright rim around a clear drop is only an outline, so there the light fills the whole drop like a pearl.
  float small = smoothstep(.0014, .0046, pixel);
  float lo = mix(.73, mix(.42, .30, small), far), wide = mix(.24, .42, small);
  vec3 seam = smoothstep(vec3(lo - .025, lo, lo + .025), vec3(lo + wide - .025, lo + wide, lo + wide + .025), vec3(lean)) * mix(mix(.10, .05, small), 1.15, far);
  vec3 soft = vec3(smoothstep(.10, .95, lean) * mix(.12, 1., far));
  float aim = max(dot(normalize(-V - q * 1.35), -fromCore), 0.);
  float focus = pow(aim, 30.), spark = pow(aim, 900.);
  float halo = pow(straight, 7.);
  float edge = rim * (1. - .6 * smoothstep(.75, 1., rim));
  vec3 clear = bareGlow * (1.15 - .75 * smoothstep(.3, .8, lean));
  float cloud = .45 + 1.1 * vnoise(vec2(u * 260., v * 60.)) * (.5 + .5 * vnoise(vec2(u * 900., v * 210.)));

  vec3 through = (clear + LIGHT[0] * lg * (small * (.035 + .05 * far) + .14 * focus + 7. * spark + .80 * seam + .30 * hit)) * wa.x;
  through += LIGHT[1] * lg * ((.018 + .20 * halo + .16 * soft) * cloud + .16 * hit + .16 * focus + 2. * spark + .34 * seam) * wa.y;
  float molten = thick * thick * thick; // the thick nose of a stroke holds its heat, the thin tail has gone dark
  through += LIGHT[2] * vec3(1., .66, .42) * lg * (.004 + .06 * focus + .13 * seam + molten * (.008 + .16 * hit)) * wa.z;
  through += mix(LIGHT[3], vec3(.30, .85, 1.), .5 * rim) * lg * mix(vec3(.85), 1.5 * iris, .5) * (.010 + .22 * edge * edge + 3. * spark + .55 * seam + .30 * hit) * wa.w;
  through += mix(LIGHT[4], vec3(1., .55, .22), clamp(thick * .9, 0., .8)) * lg * (.06 + .25 * focus) * wb.x;
  through += LIGHT[5] * lg * (.010 + .04 * soft + .09 * focus + 6. * spark + .95 * seam + .5 * hit) * wb.y;
  // copper never quite cools; the indigo crystal fluoresces on its own
  through += vec3(1., .085, .006) * wa.z * (.006 + .055 * molten * (1. - .6 * rim)) * mix(.55, 1.6, max(glow, heat));
  through += vec3(.02, .09, .9) * wb.y * .035;

  float f5 = pow(1. - nv, 5.);
  vec3 F = (vec3(.055) + .95 * f5) * (wa.x + wa.y + wb.y)
    + mix(vec3(.93, .47, .27), vec3(1.), f5) * wa.z * .9
    + (iris * .42 + .06 + .75 * f5) * wa.w
    + vec3(.012) * wb.x;
  float rough = .045 * wa.x + .10 * wa.y + .26 * wa.z + .015 * wa.w + .7 * wb.x + .05 * wb.y;

  color = mix(bare, body, cover);
  // Light from inside is kept apart: metals reflect red, and taking that share off their own glow turned gold olive.
  vec3 shining = mix(bareGlow, through, cover);

  // gold seam: a flat trace laid into the crack
  vec3 goldF = mix(vec3(1., .61, .22), vec3(1.), f5);
  color = mix(color, vec3(.30, .17, .045) * E * day, s.gold);
  F = mix(F * cover + (vec3(.045) + .70 * f5) * (1. - cover), goldF * .8, s.gold);
  rough = mix(mix(.24, rough, cover), .32, s.gold);
  // the crack is where the star shines through the gold leaf
  shining = mix(shining, vec3(1., .42, .095) * lg * (.035 + .22 * pow(vnoise(vec2(u * 150., v * 38.)), 3.)), s.gold);

  rough = max(rough, calm(N));

  vec3 R = reflect(-V, N);
  if (dot(R, Nw) < 0.) R = normalize(R - Nw * dot(R, Nw) * 1.4);
  vec3 seenIn = surroundings(vP, R, rough);
  color = color * (1. - clamp(F, 0., 1.)) + shining * (1. - .7 * f5) + seenIn * F * mix(1., ao, .5);

  // the far sun
  if (uMood.w > .2) {
    float s0 = 1.;
    for (int j = 0; j < COUNT; j++) if (j != i) s0 *= sunned(j, vP);
    float ns = max(dot(N, SUN), 0.) * smoothstep(-.05, .12, dot(Nw, SUN)) * s0;
    vec3 skin = mix(shell, GLAZE[0] * .25 * wa.x + GLAZE[1] * wa.y * .8 + GLAZE[2] * wa.z * .2 + GLAZE[4] * wb.x + GLAZE[5] * wb.y, cover);
    color += skin * vec3(1., .97, .92) * ns * .95 * SUNLIGHT;
  }

  // light of the other vessels
  for (int j = 0; j < COUNT; j++) {
    if (j == i || V1[j].z < .004) continue;
    vec3 l; float dist;
    vec3 e = coreLight(j, vP, pixel, l, dist) / (.5 + dist * dist * .4);
    float nl = max(dot(N, l), 0.);
    vec3 half_ = normalize(l + V);
    color += e * nl * mix(shell, body / max(day, .02) * .5 + .04, cover * step(.02, day)) * .55;
    color += e * F * pow(max(dot(N, half_), 0.), mix(260., 24., rough)) * 6. * step(0., nl);
  }

  // fires that pass by on the floor
  for (int k = 0; k < EMBERS; k++) {
    vec3 l = E0[k].xyz - vP;
    float q = dot(l, l);
    if (q > 6.) continue;
    l /= sqrt(q);
    vec3 c = EMBER_LIGHT * E0[k].w * (1. - q / 6.) / (q + .02);
    color += c * (max(dot(N, l), 0.) * mix(shell, vec3(.10), cover) * .8 + F * pow(max(dot(N, normalize(l + V)), 0.), mix(260., 24., rough)) * 5.);
  }

  // incandescence, strongest where the wall is closest to the star
  float near = exp(-sq((v - CORE_V) * 2.6));
  float veins = texture(uGas, vec3(u * 2., v * .55, layer * .13 + TIME * .002)).g;
  float burn = scorch(heat) * (.16 + .84 * near) * (.10 + .90 * pow(nv, 1.5)) * (.35 + 1.5 * pow(veins, 2.5));
  color += ember(clamp(heat * (.72 + .36 * near) * (.75 + .25 * nv), 0., 1.)) * burn * (1. - cover * .8) * (1. + grain * .3);

  // ---- what a hand can do here
  if (uPlain == 0) {
    // The teeth of the comb, ruled into the wall as hairlines. Always drawn they would turn the vessel into a gauge, so
    // they only come up where the comb reads and where a hand is.
    vec3 tooth = texelFetch(uTeeth, ivec2(clamp(v, 0., .9999) * ${TEETH_W}., int(layer + .5)), 0).rgb;
    float up = length(Xv), hair = max(pixel * .62, .0013);
    float rule = exp(-sq((v - tooth.r) * up / hair)) * min(1., .0022 / hair) * mix(.5, 1., tooth.g) * smoothstep(2.5, 6., tooth.b * up / pixel);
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

  oColor = vec4(squash(max(color, 0.)), 1.);
}
`
