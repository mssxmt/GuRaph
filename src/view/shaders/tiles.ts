import { CLAY_SPECS } from '../../core/contract.ts'
import { COMMON, LAMPS, WALLS, vec3 } from './common.ts'
import { FILM, PICTURE } from './post.ts'
import { SKY } from './sky.ts'

/** What floats at the bottom of the picture. The hands name them; the shader only knows the numbers. */
export const SPECIMEN = {
  hand: 0, earth: 1, water: 2, fire: 3, wind: 4, void: 5, clay: 6, line: 7, comb: 8, rope: 9, chatter: 10, seal: 11,
} as const

/** Height of the piece itself, as a share of the tile's width: what is left below it belongs to the letters. */
const PIECE = 0.5

export const TILE_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec4 aRect;   // CSS pixels from the top left: x, y, width, height
layout(location = 1) in vec4 aState;  // specimen, clay, selected, hover
layout(location = 2) in vec2 aMore;   // alpha, seed
uniform vec2 uCss;
out vec2 vAt;       // from the middle of the piece, 1 = half the width of the tile
out vec2 vStray;    // how far the tile stands from the middle of the row, for the parallax
flat out vec4 vState;
flat out vec2 vMore;
void main() {
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float unit = aRect.z * .5;
  vec2 mid = aRect.xy + vec2(unit, aRect.z * ${PIECE});
  vAt = k * vec2(2.5, 2.7);
  vStray = (mid - uCss * vec2(.5, 1.)) / unit;
  vState = aState;
  vMore = aMore;
  vec2 css = mid + vec2(vAt.x, -vAt.y) * unit;
  gl_Position = vec4(css.x / uCss.x * 2. - 1., 1. - css.y / uCss.y * 2., 0., 1.);
}
`

/**
 * Every tile is the thing itself, ray-marched in a small box of its own: a pebble with a thumb print, a lump of the clay
 * in hand, a ball of water, a star, a ring of wind, a hole in space. They stand in the same light as the vessels and show
 * the room behind them, so nothing here needs a frame.
 */
export const TILE_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
${SKY}
${FILM}
${PICTURE}
in vec2 vAt;
in vec2 vStray;
flat in vec4 vState;
flat in vec2 vMore;
uniform vec4 uCanvas;
uniform float uPixel; // one pixel of the canvas in units of half a tile
out vec4 oColor;

const vec3 GLAZE[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.glaze)).join(', ')});
const vec3 LIGHT[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.light)).join(', ')});
const vec3 KEY = vec3(-.5530, .6240, .5522);
const float EYE = 6.;

int kind, clayId;
float selected, hovered, seed;
mat3 pose;

float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float ell(vec3 p, vec3 r) { float k = length(p / r); return k * (k - 1.) / max(length(p / (r * r)), 1e-4); }
mat2 spin(float a) { float s = sin(a), c = cos(a); return mat2(c, s, -s, c); }

// One touch of clay: a round front and a tail that thins out in reading order.
float stroke(vec3 p, float r, float len) {
  float t = clamp(p.x / len, 0., 1.);
  return (length(p - vec3(t * len, 0., 0.)) - r * pow(1. - t, 1.15) - .012 * (1. - t)) * .82;
}

// Flats struck off a lump of glass.
float knapped(vec3 q, float size) {
  float d = -9.;
  for (int k = 0; k < 11; k++) {
    vec3 n = normalize(hash33(vec3(float(k) * 7.3 + 1.7, 4.1, 9.2)) * 2. - 1.);
    d = max(d, dot(q, n) - size * (.80 + .16 * hash11(float(k) + 3.)));
  }
  return d;
}

float field(vec3 p) {
  if (kind == ${SPECIMEN.hand}) {
    float deep = .10 + .05 * hovered + .03 * selected;
    float d = ell(p, vec3(.84, .56, .60));
    return smax(d, -ell(p - vec3(-.05, .52 - deep, .58 - deep * .4), vec3(.50, .36, .46)), .13);
  }
  if (kind == ${SPECIMEN.earth}) {
    float t = TIME * .6 + seed;
    float d = length(p - vec3(-.20, -.12, 0.)) - .50;
    d = smin(d, length(p - vec3(.36 + .03 * sin(t), .08 + .04 * cos(t * 1.3), .08)) - .36, .30);
    return smin(d, length(p - vec3(-.02, .42 + .03 * sin(t * .8), -.08)) - .25, .28) * .95;
  }
  if (kind == ${SPECIMEN.water}) {
    float t = TIME, stir = .035 + .03 * hovered;
    float d = length(p) - .66 - stir * sin(p.x * 5.2 + t * 1.7) * sin(p.y * 4.6 - t * 1.3) * sin(p.z * 4.9 + t * 1.1);
    float a = t * .55;
    return smin(d, length(p - vec3(cos(a) * .88, .34 + .10 * sin(a * 1.7), sin(a) * .88)) - .11, .14) * .8;
  }
  if (kind == ${SPECIMEN.clay}) {
    if (clayId == 3) return knapped(p / vec3(.60, .98, .46), .80) * .46;
    if (clayId == 5) {
      // a crystal of five sides, cut to a point at both ends
      float d = -9.;
      for (int k = 0; k < 5; k++) {
        float a = float(k) * TAU / 5.;
        vec2 n = vec2(sin(a), cos(a));
        d = max(d, dot(p.xz, n) - .40);
        d = max(d, dot(vec3(p.x, p.y - .30, p.z), normalize(vec3(n.x, .62, n.y))) - .36);
        d = max(d, dot(vec3(p.x, p.y + .42, p.z), normalize(vec3(n.x, -.9, n.y))) - .34);
      }
      return d;
    }
    if (clayId == 4) return length(p * vec3(1., .86, 1.)) - .80;
    // a drop that fell into water while it was still liquid
    float t = clamp((p.y + .26) / 1.16, 0., 1.);
    vec3 q = p - vec3(.12 * t * t, -.26 + t * 1.16, 0.);
    return (length(q) - .50 * pow(1. - t, 1.7) - .018 * (1. - t)) * .75;
  }
  if (kind == ${SPECIMEN.line}) return stroke(p - vec3(-.58, -.10 * sin(p.x * 2.2), 0.), .27, 1.45);
  if (kind == ${SPECIMEN.comb}) {
    float d = stroke(p - vec3(-.58, .46, 0.), .145, 1.35);
    d = min(d, stroke(p - vec3(-.58, 0., 0.), .145, 1.35));
    return min(d, stroke(p - vec3(-.58, -.46, 0.), .145, 1.35));
  }
  if (kind == ${SPECIMEN.rope}) {
    // five beats in eight, once around
    float d = 9.;
    float a = atan(p.x, p.z);
    float ring = length(vec2(length(p.xz) - .70, p.y)) - .022;
    for (int k = 0; k < 5; k++) {
      float b = floor(float(k) * 8. / 5. + .001) / 8. * TAU;
      d = min(d, length(p - vec3(sin(b) * .70, 0., cos(b) * .70)) - (k == 0 ? .215 : .17));
    }
    return min(d, ring) * .9;
  }
  if (kind == ${SPECIMEN.chatter}) {
    float d = 9., x = -.80, gap = .40;
    for (int k = 0; k < 8; k++) {
      d = min(d, ell(p - vec3(x, .30 - .075 * float(k), 0.), vec3(.055 + gap * .10, .17 + gap * .35, .10)));
      x += gap;
      gap *= .74;
    }
    return d * .8;
  }
  return length(p) - .6;
}

vec3 normalAt(vec3 p) {
  const vec2 e = vec2(.004, -.004);
  return normalize(e.xyy * field(p + e.xyy) + e.yyx * field(p + e.yyx) + e.yxy * field(p + e.yxy) + e.xxx * field(p + e.xxx));
}

// d is given in the space of the camera: right, up, towards the eye.
vec3 toWorld(vec3 d) { return normalize(uRayX.xyz) * d.x + normalize(uRayY.xyz) * d.y - uRayZ.xyz * d.z; }

// The lamps of the room, near enough to be seen as shapes in something the size of a coin.
vec3 room(vec3 d, float rough) {
  vec3 c = mix(vec3(.40, .43, .46), vec3(.84, .885, .93), smoothstep(-.30 - rough, .75 + rough, d.y));
  float w = .035 + rough * .7;
  c += slot(d.x + .28, .34, w) * slot(d.z - .15, .36, w) * smoothstep(.05, .30 + rough, d.y) * vec3(1.9, 1.95, 2.);
  c += slot(d.x - .50, .020, w * .5) * smoothstep(.05, .30 + rough, d.y) * vec3(7., 7.3, 7.6) * .1 / (.1 + rough);
  return c;
}

// What stands around the pieces. By day the lamps of the room between two dark cards, or clear glass would vanish
// against the white; by night two narrow soft boxes and what the vessels throw about.
vec3 around(vec3 d, float rough) {
  vec3 c = room(toWorld(d), rough) * uMood.y * mix(vec3(1), vec3(.62, .80, 1.12), uMood.x);
  c *= 1. - .86 * smoothstep(.52, .90, abs(d.x)) * smoothstep(-.95, -.3, -abs(d.y));
  float w = .03 + rough * .35;
  float boxes = slot(d.x + .60, .085, w) * slot(d.y - .18, .55, w * 2.) + .45 * slot(d.x - .72, .045, w) * slot(d.y - .05, .62, w * 2.);
  float night = uMood.x;
  c += vec3(.80, .90, 1.05) * boxes * mix(.0, .62, night);
  c += textureLod(uBloom, clamp(.5 + d.xy * .5, .02, .98), 0.).rgb * .16 * night;
  return c;
}

// Through a piece, along d.
vec3 behind(vec2 at, vec3 d, float rough) {
  vec2 q = at + d.xy / max(-d.z, .3) * .20 * vec2(uSize.y / uSize.x, 1.);
  vec3 c = mix(textureLod(uImage, q, 0.).rgb, textureLod(uBloom, q, 0.).rgb * .28, rough);
  return mix(around(d, max(rough, .06)), c, smoothstep(.28, .62, -d.z));
}

vec3 lightOn(vec3 n, float ao) {
  float up = n.y * .5 + .5, key = clamp((dot(n, KEY) + .15) / 1.15, 0., 1.);
  vec3 room = mix(vec3(.50, .515, .535), vec3(1.02, 1.05, 1.08), up * up * (3. - 2. * up));
  vec3 day = (room * .50 * ao + vec3(1., .985, .955) * key * .80) * uMood.y * mix(vec3(1), vec3(.62, .80, 1.12), uMood.x);
  return day + vec3(.80, .90, 1.05) * (key * .045 + .012 * up * ao) * uMood.x;
}

vec3 rainbow(float c, float nm) {
  float path = 2. * 1.7 * nm * sqrt(1. - (1. - c * c) / 2.89);
  vec3 s = sin(TAU * .5 * path / vec3(640., 535., 455.));
  return s * s;
}

struct Passage { vec3 way; float len; vec3 inner; };

// A ray through a solid piece: bent on the way in, bent again on the way out.
Passage passage(vec3 p, vec3 rd, vec3 n, float ior) {
  Passage s;
  s.inner = refract(rd, n, 1. / ior);
  vec3 q = p + s.inner * .03;
  float t = .03;
  for (int k = 0; k < 22; k++) {
    float d = -field(q);
    if (d < .004) break;
    float step_ = max(d, .02);
    q += s.inner * step_;
    t += step_;
  }
  vec3 m = -normalAt(q);
  vec3 o = refract(s.inner, m, ior);
  if (dot(o, o) < .1) o = reflect(s.inner, m);
  s.way = o;
  s.len = t;
  return s;
}

vec3 material(int c, vec3 p, vec3 rd, vec3 n, vec2 at, float ao) {
  float nv = clamp(-dot(n, rd), 0., 1.), f5 = pow(1. - nv, 5.);
  vec3 R = reflect(rd, n);
  vec3 toStar = normalize(-p + 1e-4);
  vec3 L = LIGHT[c] * (selected * 1.15 + hovered * .12);
  vec3 back = transpose(pose) * vec3(0., 0., 1.);
  vec3 E = lightOn(pose * n, ao);
  float hot = pow(max(dot(pose * R, KEY), 0.), 420.) * (5. * uMood.y + 1.2 * uMood.x);
  if (c == 2) {
    float rough = .16;
    float nose = smoothstep(.95, .1, length(p + vec3(0., .2, 0.)));
    float vein = pow(texture(uGas, p * .35 + vec3(0., TIME * .01, seed)).g, 3.);
    vec3 metal = around(pose * R, rough) * mix(vec3(.93, .47, .27), vec3(1.), f5) * mix(.6, 1., ao) + GLAZE[2] * E * .22;
    // a skin of slag that cracks where the melt moves underneath
    float crack = smoothstep(.10, .55, vein);
    float melt = (.05 + .12 * uMood.x) * nose + selected * (.16 + .84 * crack) * (.45 + .55 * nose);
    return metal * (1. - .72 * selected) + vec3(1., .13 + .42 * melt * melt, .012 + .22 * melt * melt * melt) * melt * (.30 + .70 * nv) * mix(1.5, 2.6, uMood.x);
  }
  if (c == 3) {
    // volcanic glass: black, with the colours of a thin skin only where a flat catches the lamp
    vec3 iris = rainbow(nv, 300. + 60. * vnoise(p.xy * 4.));
    vec3 seen = around(pose * R, .05);
    vec3 F = mix(vec3(.05), iris * .30, .55 * smoothstep(.35, .95, nv)) + .80 * f5;
    vec3 o = min(seen, vec3(6.)) * F + GLAZE[3] * E + hot * .6;
    // By night black glass on a black floor was two thin lines. Each flat takes a little of the sky, or nobody finds it in the tray.
    float flat_ = max(dot(pose * n, KEY), 0.);
    o += mix(vec3(.010, .012, .020), vec3(.030, .020, .052), 1. - nv) * (.06 + 1.1 * flat_ * flat_ + .40 * (1. - nv)) * uMood.x;
    // light that is caught inside leaves where the flake is thin; the body stays black
    Passage s = passage(p, rd, n, 1.5);
    float thin = exp(-s.len * 5.) + .55 * pow(1. - nv, 3.);
    float core = pow(max(dot(s.inner, toStar), 0.), 60.);
    return o + mix(LIGHT[3], vec3(.35, .75, 1.), .4 * (1. - nv)) * ((thin * 1.3 + .10 * core) * (selected * 1.5 + .12 * hovered) + .04 * uMood.x * thin);
  }
  Passage s = passage(p, rd, n, c == 0 ? 1.45 : 1.5);
  vec3 way = pose * s.way;
  float aim = max(dot(s.inner, toStar), 0.);
  float edge = smoothstep(.75, .25, nv);
  if (c == 1) {
    float cloud = .55 + .75 * texture(uGas, p * .55 + seed).r;
    vec3 body = GLAZE[1] * (E * .95 + .30 * uMood.y * exp(-s.len * 1.1)) * (.72 + .5 * cloud);
    body += around(pose * R, .10) * (.045 + .80 * f5) + hot * .5;
    return body + LIGHT[1] * ((selected * 1.25 + hovered * .14) * (exp(-s.len * .55) * .9 * cloud + .55 * pow(aim, 14.) + .7 * edge) + .035 * uMood.x * (cloud + edge));
  }
  if (c == 5) {
    vec3 thick = pow(vec3(.030, .115, .70), vec3(s.len * 1.25));
    vec3 body = behind(at, way, .15) * thick * 1.25 + GLAZE[5] * E * .30;
    body += around(pose * R, .03) * (.06 + .86 * f5) + hot;
    // the crystal fluoresces on its own
    return body + vec3(.06, .22, 1.) * (.05 + .10 * uMood.x + selected * .9) * (.35 + 1.3 * edge) + LIGHT[5] * selected * 3. * pow(aim, 20.);
  }
  // clear glass: each colour is bent a little more than the last
  vec3 T;
  for (int k = 0; k < 3; k++) {
    float bend = 1. + (float(k) - 1.) * .07;
    T[k] = behind(at, normalize(vec3(way.xy * bend, way.z)), 0.)[k];
  }
  T *= pow(vec3(.80, .93, .945), vec3(s.len));
  vec3 o = T * (1. - f5) + around(pose * R, .03) * (.045 + .9 * f5) + hot;
  return o * (1. - .25 * selected * uMood.y) + L * (.02 + .16 * edge + .55 * pow(aim, 30.) + 7. * pow(aim, 700.)) * mix(.7, 1., uMood.x) + LIGHT[0] * .035 * edge * uMood.x;
}

// Frozen smoke has no surface: light gets lost in it. rgb in front, a: what it hides.
vec4 aerogel(vec3 ro, vec3 rd, float t0, float t1) {
  vec3 sum = vec3(0);
  float T = 1.;
  const int N = 20;
  float dt = (t1 - t0) / float(N);
  float j = dither(gl_FragCoord.xy);
  for (int k = 0; k < N; k++) {
    vec3 p = ro + rd * (t0 + dt * (float(k) + j));
    vec4 swirl = texture(uGas, p * .30 + vec3(seed, -TIME * .010, 0.));
    float puff = swirl.r * .62 + texture(uGas, p * .95 + (swirl.gbr - .5) * .5).r * .38;
    float d = smoothstep(.0, .22, -field(p) - (.60 - puff) * 1.7) * (.35 + 2.4 * smoothstep(.42, .75, puff));
    if (d < .001) continue;
    float a = 1. - exp(-d * dt * 3.0);
    float up = .5 + .5 * dot(normalize(p + 1e-4), transpose(pose) * KEY);
    // blue where the light is scattered, amber where it had to come all the way through
    vec3 lit = mix(vec3(.34, .47, .70), vec3(1., 1.02, 1.05), up) * (.90 * uMood.y + .11 * uMood.x);
    lit += mix(vec3(1., .74, .48), LIGHT[4], smoothstep(.05, .5, length(p))) * (selected * .30 + hovered * .04 + .012 * uMood.x) / (dot(p, p) * 1.8 + .045);
    sum += lit * a * T;
    T *= 1. - a;
  }
  return vec4(sum, 1. - T);
}

// A ring of wind: threads that run around a torus, bright where they have just passed.
vec4 ring(vec3 ro, vec3 rd) {
  float sum = 0., lead = 0.;
  const int N = 56;
  float t0 = EYE - 1.15, dt = 2.3 / float(N), j = dither(gl_FragCoord.xy);
  for (int k = 0; k < N; k++) {
    vec3 p = ro + rd * (t0 + dt * (float(k) + j));
    float R = length(p.xz), swirl = atan(p.x, p.z) / TAU;
    vec2 q = vec2(R - .62, p.y);
    float r = length(q), curl = atan(q.y, q.x) / TAU;
    float shell = exp(-sq((r - .27) / .030));
    if (shell < .01) continue;
    float x = curl * 3. + swirl * 7.;
    float thread = exp(-sq((fract(x + .5) - .5) / (.075 + uPixel * .9)));
    float run = fract(swirl * 2. - curl + TIME * (.22 + .25 * hovered) + floor(x + .5) * .37);
    sum += shell * thread * (.35 + 1.5 * run * run) * dt;
    lead += shell * thread * smoothstep(.90, 1., run) * dt;
  }
  return vec4(vec3(sum * 13. + lead * 30.), clamp(sum * 13., 0., 1.));
}

void main() {
  kind = int(vState.x + .5);
  clayId = int(vState.y + .5);
  selected = vState.z;
  hovered = vState.w;
  seed = vMore.y;
  vec2 at = gl_FragCoord.xy * uCanvas.zw;
  float night = uMood.x, day = uMood.y;
  float r = length(vAt);

  bool strokes = kind >= ${SPECIMEN.line};
  float sway = sin(TIME * .5 + seed * 5.) * .16 + clamp(vStray.x * .018, -.4, .4);
  float yaw = kind == ${SPECIMEN.rope} ? TIME * .7 : strokes || kind == ${SPECIMEN.hand} ? sway * 1.6 : TIME * (.16 + .5 * hovered) + seed * 3.;
  float tilt = kind == ${SPECIMEN.rope} ? .50 : kind == ${SPECIMEN.wind} ? .95 : kind == ${SPECIMEN.hand} ? .16 : .12 * sin(TIME * .37 + seed);
  mat3 about = mat3(cos(yaw), 0., -sin(yaw), 0., 1., 0., sin(yaw), 0., cos(yaw));
  mat3 over = mat3(1., 0., 0., 0., cos(tilt), sin(tilt), 0., -sin(tilt), cos(tilt));
  pose = over * about;
  float size = 1. / (1. + .05 * hovered + .04 * selected);
  vec3 from = vec3(0., 0., EYE), to = normalize(vec3(vAt * size, 0.) - from);
  vec3 ro = transpose(pose) * from, rd = transpose(pose) * to;

  vec3 bare = pictureAt(at), color = bare, piece = vec3(0);
  float alpha = 0.;

  // the light of its own that a piece in hand gives off
  vec3 own = kind == ${SPECIMEN.fire} ? vec3(1., .52, .20) : kind == ${SPECIMEN.water} ? vec3(.42, .86, 1.) : kind == ${SPECIMEN.hand} ? vec3(1., .80, .58)
    : kind == ${SPECIMEN.wind} ? vec3(.70, .92, 1.) : kind == ${SPECIMEN.void} ? vec3(.62, .60, 1.) : LIGHT[clayId];
  float halo = (selected + .14 * hovered) * sq(max(1. - r / 2.4, 0.)) / (1. + 2.2 * r * r);
  float low = length(vec2(vAt.x * .72, (vAt.y + 1.42) * 1.7));
  float hush = exp(-low * low * 1.3) * mix(.60, .62, night);

  if (kind == ${SPECIMEN.fire}) {
    const float S = .46;
    float s = r / S;
    float up = selected + .45 * hovered;
    float a = atan(vAt.y, vAt.x) / TAU;
    vec3 streaks = texture(uGas, vec3(a * 2., seed, TIME * .021 - r * .16)).rga;
    float burn = mix(.80, 1.5, up);
    float z = sqrt(max(1. - s * s, 0.));
    vec3 n = vec3(vAt / S, z);
    vec4 cell = texture(uGas, n * .34 + vec3(0., TIME * .014, seed));
    vec4 fine = texture(uGas, n * 1.1 + (cell.gbr - .5) * .22 + vec3(TIME * .017, 0., seed));
    float granule = smoothstep(.36, .80, cell.a * .42 + fine.a * .62), limb = pow(z, .5);
    vec3 face = mix(vec3(1., .24, .045) * .9, vec3(1., .66, .30) * 2.6, (.25 + .75 * granule) * limb) * (.40 + .60 * limb);
    face += vec3(1., .80, .50) * (pow(clamp(fine.g * 1.1, 0., 1.), 4.) * 1.6 + .55 + 1.5 * up) * limb * limb;
    alpha = smoothstep(1. + uPixel / S, 1. - uPixel / S, s);
    piece = face * burn * alpha;
    float flames = (pow(streaks.y, 3.) * 1.6 + .35) * exp(-max(s - 1., 0.) * mix(3.4, 1.9, up)) * step(1., s);
    piece += vec3(1., .46, .16) * flames * burn * mix(.55, .8, night) * mix(.55, 1., up);
    alpha = max(alpha, clamp(flames * .55 * day, 0., .6));
  } else if (kind == ${SPECIMEN.wind}) {
    vec4 w = ring(ro, rd);
    vec3 ink = mix(vec3(.10, .13, .17), own * 1.1, selected * .5);
    alpha = w.a * mix(.9, .0, night) * mix(.72, 1., max(selected, hovered));
    piece = ink * alpha + own * w.rgb * mix(.04, .85, night) * (.22 + .10 * hovered + 1.0 * selected);
  } else if (kind == ${SPECIMEN.void}) {
    // Light that passes close to a hole is turned towards it: the room is seen a second time, upside down, inside the ring.
    const float HOLE = .44;
    float b = max(r, .02), pull = .30 / b * (1. + .3 * selected);
    vec2 bent = at + (vAt / b) * -pull * smoothstep(1.55, .5, r) * .11 * vec2(uSize.y / uSize.x, 1.);
    float well = smoothstep(1.55, 1.25, r);
    alpha = well;
    vec3 sky = pictureAt(bent);
    float shut = smoothstep(HOLE + .02, HOLE - .02 - uPixel, r);
    float swirl = .55 + .45 * sin(atan(vAt.y, vAt.x) - TIME * .8 + seed);
    float line = exp(-sq((r - HOLE - .045) / max(.020, uPixel))) + .22 * exp(-sq((r - HOLE - .13) / .035));
    piece = sky * (1. - shut) * (1. - .55 * exp(-sq((r - HOLE) / .30)));
    piece += mix(vec3(1., .86, .66), vec3(.66, .80, 1.), swirl) * line * (.16 + .5 * swirl) * mix(1.5, 1., night) * (.45 + 1.6 * selected + .5 * hovered);
    piece *= alpha;
  } else {
    // bounding sphere first: most of the quad is only halo
    float b = dot(ro, rd), c = dot(ro, ro) - 1.32, h = b * b - c;
    if (h > 0.) {
      float t = -b - sqrt(h), end = -b + sqrt(h), closest = 9., tc = t;
      bool hit = false;
      for (int k = 0; k < 56; k++) {
        float d = field(ro + rd * t);
        if (d < closest) { closest = d; tc = t; }
        if (d < .0015) { hit = true; break; }
        t += d;
        if (t > end) break;
      }
      float rim = hit ? 1. : clamp(1. - closest / (uPixel * 1.3), 0., 1.);
      if (kind == ${SPECIMEN.clay} && clayId == 4) {
        if (hit) {
          vec4 g = aerogel(ro, rd, t, end);
          piece = g.rgb;
          alpha = g.a;
        }
      } else if (rim > 0.) {
        vec3 p = ro + rd * (hit ? t : tc);
        vec3 n = normalAt(p);
        float ao = clamp(.45 + .55 * field(p + n * .22) / .22, .25, 1.);
        vec3 c;
        if (kind == ${SPECIMEN.hand}) {
          // the thumb print: level lines like those of the floor, bent around a core
          vec2 q = (p.xy - vec2(-.05, .16)) * vec2(1., 1.5);
          float whorl = length(q + vec2(.10 * q.y, .05 * sin(q.x * 6.))) + .115 * atan(q.y, q.x) / TAU;
          float within_ = smoothstep(.50, .30, length(q)) * smoothstep(.1, .3, p.z);
          float ridge = cos(whorl * TAU / .115);
          n = normalize(n + vec3(normalize(q + 1e-4), 0.) * ridge * .30 * within_);
          float nv = clamp(-dot(n, rd), 0., 1.), f5 = pow(1. - nv, 5.);
          c = vec3(.79, .805, .81) * lightOn(pose * n, ao) * (1. - .55 * within_ * smoothstep(.0, .9, sin(whorl * TAU / .115)));
          c = mix(c, around(pose * reflect(rd, n), .22), .045 + .5 * f5);
          vec3 warm = mix(vec3(1., .55, .30), vec3(1., .88, .70), smoothstep(.5, .05, length(q)));
          float pulse = .86 + .14 * sin(TIME * 2.2);
          c += warm * within_ * (selected * (.55 + .75 * smoothstep(-.2, 1., ridge)) * pulse + (.16 + .20 * hovered) * (.12 + .88 * smoothstep(-.1, 1., ridge)) * night);
          c += vec3(1., .80, .58) * selected * .16 * (1. - nv);
        } else if (kind == ${SPECIMEN.water}) {
          Passage s = passage(p, rd, n, 1.33);
          vec3 way = pose * s.way;
          float nv = clamp(-dot(n, rd), 0., 1.), f5 = pow(1. - nv, 5.);
          vec3 T;
          for (int k = 0; k < 3; k++) T[k] = behind(at, normalize(vec3(way.xy * (.95 + .05 * float(k)), way.z)), 0.)[k];
          vec3 R = pose * reflect(rd, n);
          c = T * pow(vec3(.80, .945, .965), vec3(s.len)) * (1. - f5) + around(R, .02) * (.03 + .9 * f5);
          c += pow(max(dot(R, KEY), 0.), 700.) * (7. * day + 1.8 * night);
          // light that gathered in the waves of the skin
          float net = pow(clamp(1. - abs(texture(uGas, p * .45 + vec3(TIME * .02, 0., seed)).r - .5) * 5., 0., 1.), 4.);
          float aim = max(dot(s.inner, normalize(-p)), 0.);
          c += own * ((selected + .12 * hovered) * (.10 + .55 * net + .35 * smoothstep(.7, .2, nv) + 1.6 * pow(aim, 40.)) + .035 * night * smoothstep(.75, .2, nv));
        } else {
          c = material(clayId, p, rd, n, at, ao);
          if (kind == ${SPECIMEN.rope} && length(vec2(length(p.xz) - .70, p.y)) < .034) c = mix(vec3(.20, .22, .25) * day, own * .35, night) + own * selected * .5;
        }
        piece = c * rim;
        alpha = rim;
      }
    }
  }

  // A light on white paper only shows by what it takes away.
  vec3 stain = mix(vec3(1), own / max3(own), .75);
  color *= mix(vec3(1), stain, halo * 1.1 * day);
  color += own * halo * mix(.10, .085, night) * night;
  color = mix(color, mix(vec3(.86, .89, .91) * day, vec3(.0015, .002, .003), smoothstep(.1, .6, night)), hush);
  color = color * (1. - alpha) + piece;

  float hidden = 1. - (1. - alpha) * (1. - hush);
  vec3 now = printed(color, at), before = printed(bare, at);
  oColor = vec4(max(now - before * (1. - hidden), 0.), hidden) * vMore.x;
}
`

/** Letters, in the ink of the hour. */
export const LABEL_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec4 aRect;  // canvas pixels from the top left: x, y, width, height
layout(location = 1) in vec4 aFrom;  // texels on the sheet of letters
layout(location = 2) in float aAlpha;
uniform vec4 uCanvas;
uniform vec2 uSheet;
out vec2 vFrom;
flat out float vAlpha;
void main() {
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vFrom = (aFrom.xy + k * aFrom.zw) / uSheet;
  vAlpha = aAlpha;
  vec2 q = (aRect.xy + k * aRect.zw) * uCanvas.zw;
  gl_Position = vec4(q.x * 2. - 1., 1. - q.y * 2., 0., 1.);
}
`

export const LABEL_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uLetters;
in vec2 vFrom;
flat in float vAlpha;
out vec4 oColor;
void main() {
  float a = textureLod(uLetters, vFrom, 0.).r * vAlpha;
  vec3 ink = mix(vec3(.085, .115, .15), vec3(.90, .935, .97), smoothstep(.22, .55, uMood.x));
  oColor = vec4(ink * a, a);
}
`
