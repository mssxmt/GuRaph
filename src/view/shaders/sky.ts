import { COMMON, LAMPS, WALLS } from './common.ts'

/**
 * What lies beyond the vessels: a white room whose walls thin out until deep space stands behind them.
 * Needs COMMON, WALLS and LAMPS.
 */
export const SKY = /* glsl */ `
uniform sampler3D uGas;

float slot(float x, float half_, float w) { return smoothstep(-w, w, x + half_) - smoothstep(-w, w, x - half_); }

// Lamps of the white room: one large panel and a few long tubes on a ceiling 7 units up, blurred by roughness.
vec3 studio(vec3 p, vec3 d, float rough) {
  vec3 base = mix(vec3(.50, .53, .565), vec3(.80, .845, .89), smoothstep(-.15, .85, d.y));
  if (d.y < .015) return base;
  float t = (7. - p.y) / d.y;
  vec2 q = p.xz + d.xz * t;
  float w = .03 + rough * t * .75;
  float panel = slot(q.x + 1.6, 3.1, .35 + w) * slot(q.y - .6, 2.1, .35 + w);
  return base + smoothstep(.015, .10, d.y) * panel * vec3(2.1, 2.15, 2.2);
}

vec3 blackbody(float k) {
  // Tanner Helland's fit, kept in linear light
  float t = k / 100.;
  vec3 c = t <= 66.
    ? vec3(1., .39008 * log(t) - .63184, t <= 19. ? 0. : .54321 * log(t - 10.) - 1.19625)
    : vec3(1.2929 * pow(t - 60., -.13320), 1.1299 * pow(t - 60., -.07551), 1.);
  return pow(clamp(c, 0., 1.), vec3(2.2));
}

// One star at most per cell of a cube face. Flux follows the real count law (each magnitude about 2.5 times as many
// stars), and every star is a point spread over barely one pixel: size must not grow with brightness.
vec3 starField(vec3 d, float cells, float seed, float fill) {
  vec3 a = abs(d);
  vec3 q;
  float face;
  if (a.x >= a.y && a.x >= a.z) { q = vec3(d.yz / a.x, 0.); face = d.x > 0. ? 0. : 1.; }
  else if (a.y >= a.z) { q = vec3(d.xz / a.y, 1.); face = d.y > 0. ? 2. : 3.; }
  else { q = vec3(d.xy / a.z, 2.); face = d.z > 0. ? 4. : 5.; }
  vec2 g = (q.xy * .5 + .5) * cells;
  vec2 c = floor(g);
  vec3 h = hash33(vec3(c, face * 31. + seed));
  vec3 k = hash33(vec3(c.yx + 71., face * 17. + seed));
  if (k.x > fill) return vec3(0);
  vec2 s = ((c + .2 + .6 * h.xy) / cells) * 2. - 1.;
  float sgn = mod(face, 2.) < .5 ? 1. : -1.;
  vec3 at = q.z < .5 ? vec3(sgn, s) : q.z < 1.5 ? vec3(s.x, sgn, s.y) : vec3(s, sgn);
  float r = length(normalize(at) - d) / uMisc.x * (uMisc.w > .5 ? .5 : 1.);
  float flux = min(pow(max(h.z, 1e-6), -.85), 2600.);
  float kelvin = k.y < .55 ? mix(3300., 6500., k.y / .55) : mix(6500., 17000., sq((k.y - .55) / .45));
  return blackbody(kelvin) * flux * exp(-r * r / .72) * (uMisc.w > .5 ? .25 : 1.);
}

const vec3 GALAXY = vec3(-.46, .74, .49);
// Radius of the shell of gas. The floor is a disc of the same radius: if it ran on to infinity, floor, sky and mirror
// image would each show a different part of the score at the horizon.
const float SKY_R = 15.5;

// Density of gas that can catch light, about 0.3 … 1.6. Never empty, or parts of the score would vanish.
float gasAt(vec3 p, out vec4 a, out vec4 b, out vec4 c) {
  vec3 q = p * .0235 + vec3(0., TIME * .0004, 0.);
  a = texture(uGas, q);
  b = texture(uGas, q * 2.9 + (a.gbr - .5) * .26);
  c = texture(uGas, q * 9.3 + (b.gbr - .5) * .2);
  float cloud = smoothstep(.30, .78, a.r * .60 + b.r * .28 + c.r * .12);
  float strands = pow(b.g, 5.) * 1.5 + pow(c.g, 5.) * .9;
  return .34 + .62 * cloud + strands * (.35 + cloud) + (c.b - .5) * .18;
}

// What the gas makes of light too faint to have a colour of its own: indigo to violet, blue-green along the thinnest threads.
vec3 hueOf(vec4 a, vec4 b) {
  vec3 c = mix(vec3(.34, .56, 1.08), vec3(.64, .50, 1.04), smoothstep(.38, .68, a.g * .6 + b.b * .4));
  return mix(c, vec3(.22, 1.15, 1.10), pow(b.g, 3.) * 1.3 * smoothstep(.40, .62, a.b));
}

// Space itself: stars, the band of the galaxy with its dust, a breath of glowing gas.
vec3 space(vec3 p, vec3 rd, float sharp, float g, vec4 a, vec4 b) {
  vec3 d = p / SKY_R;
  float band = exp(-sq(dot(d, normalize(GALAXY)) / .26));
  float dust = smoothstep(.42, .72, b.a * .55 + a.b * .55) * band;
  float haze = band * (.35 + .9 * a.r) * (1. - .85 * dust);
  vec3 c = mix(vec3(.24, .33, .74), vec3(.55, .40, .66), smoothstep(.2, 1., band * a.b * 1.6)) * haze * .0070;
  c += hueOf(a, b) * (smoothstep(.40, .95, a.r) * .0060 + smoothstep(.55, .9, a.g) * .0035 * g);
  if (sharp > .5) {
    float fill = .30 + .62 * band * (1. - .8 * dust);
    vec3 s = starField(rd, 230., 1., fill) * .0105 + starField(rd.yzx, 117., 2., .45) * .016 + starField(rd.zxy, 71., 3., .35) * .02;
    c += s * (1. - .75 * dust);
  }
  return c;
}

float skyHit(vec3 ro, vec3 rd) {
  float b = dot(ro, rd);
  return -b + sqrt(max(b * b - dot(ro, ro) + SKY_R * SKY_R, 0.));
}

// The light a hot vessel throws does not lie on the gas, it sets it alight: a sharp lower edge, and from there threads that
// climb and go out, the way an aurora hangs. As a plain image on the sky every mark of it was a lit billboard.
struct Curtain {
  float angle;  // seen from the star, in turns
  float flat_;  // how far away on the level
  float y;      // over the star
  float thread; // threads stand side by side along the band, thin ones, between wide places where it burns low
  float tall;   // how far they climb
  vec3 hue;     // of the gas itself, for light that brings none along: white light made grey curtains of it
};
Curtain curtainAt(int i, vec3 p, float pixel, vec4 b, vec4 c) {
  vec3 d = p + (b.gbr - .5) * .55 + (c.gbr - .5) * .32 - corePos(i);
  float flat_ = length(d.xz), angle = atan(d.x, d.z) / TAU, seed = V3[i].y * .31;
  // (levels are given by hand: across the seam of the angle the GPU would work out the coarsest one)
  float texels = log2(max(pixel / flat_ / TAU * 128., 1e-6));
  float wide = textureLod(uGas, vec3(angle * 5., seed, TIME * .006), max(texels + 2.3, 0.)).r;
  float fine = pow(textureLod(uGas, vec3(angle * 19. + (wide - .5) * .1, seed + .4, TIME * .010), max(texels + 4.2, 0.)).g, 3.);
  return Curtain(angle, flat_, d.y, smoothstep(.34, .72, wide) * (.22 + 1.5 * fine), .6 + 6. * sq(wide) * (.30 + 1.1 * fine),
    mix(vec3(.16, .74, .92), vec3(.52, .34, 1.15), smoothstep(.36, .60, b.r)));
}
// What the wall sends to this place, or to one that lies lower by drop; broad: the light around it instead.
vec3 sent(int i, Curtain at, float drop, float pixel, float least, float broad) {
  float y = at.y - drop, dist = sqrt(at.flat_ * at.flat_ + y * y);
  vec4 w = textureLod(uRays, vec2(y / dist * .5 + .5, (V3[i].y + .5) / float(MAXV)), 0.);
  if (w.x < 0. || w.x > 1.) return vec3(0);
  float lod = max(log2(max(pixel * w.y / dist, 1e-5) * float(textureSize(uLamp, 0).x) / (TAU * w.z)), least);
  vec3 lit = lampMap(vec2(at.angle - COMB_ANGLE - V0[i].w * (w.x - .5) + V1[i].x + .5 / COLS, w.x), V3[i].y, lod + broad);
  lit /= 1. + max3(lit) * .9;
  float most = max3(lit), least_ = min(lit.r, min(lit.g, lit.b));
  return mix(lit, luma(lit) * at.hue, .80 * smoothstep(.45, .85, least_ / max(most, 1e-4)));
}
vec3 aurora(int i, vec3 p, float pixel, vec4 b, vec4 c) {
  Curtain at = curtainAt(i, p, pixel, b, c);
  vec3 lit = sent(i, at, 0., pixel, -9., 0.);
  // what is narrow, and the edge of what is not, stays a line that can be read
  vec3 sum = lit * (.05 + .55 * at.thread * at.thread) + max(lit - sent(i, at, 0., pixel, 0., 3.5), 0.) * 1.6;
#ifndef MIRROR
  sum += max(lit - sent(i, at, .16, pixel, .01, 0.), 0.) * (.35 + 1.5 * at.thread);
#endif
  return sum * (.55 + 2.1 * struck(i, at.angle)) * starTint(i) * V1[i].z;
}
// The threads that climb from it. They cost more than all the rest of the sky and hold nothing fine: a pass of their own, a quarter of the size.
vec3 tongues(int i, vec3 p, float pixel, vec4 b, vec4 c) {
  Curtain at = curtainAt(i, p, pixel, b, c);
  vec3 sum = vec3(0);
  for (int k = 0; k < 6; k++) {
    float up = (float(k) + .5) / 6.;
    sum += sent(i, at, at.tall * up, pixel, 2., 0.) * mix(vec3(1., .66, .42), vec3(.72, .16, .62), smoothstep(0., .75, up)) * sq(1. - up);
  }
  return sum * at.thread * .26 * (.55 + 2.1 * struck(i, at.angle)) * starTint(i) * V1[i].z;
}
float ablaze(int i) { return V1[i].z < .004 ? 0. : smoothstep(.40, .62, V1[i].w); }

// The score thrown out into the gas. fire: the threads that climb from it; without them (x < 0) a hot vessel throws a plain image like any other.
vec3 projection(vec3 p, float t, float detail, float g, vec3 fire, vec4 a, vec4 b, vec4 c) {
  vec3 lit = max(fire, 0.);
  float wisps = pow(b.g, 3.) * 1.1 + pow(c.g, 4.) * 1.5;
  for (int i = 0; i < COUNT; i++) {
    if (V1[i].z < .004) continue;
    float hot = ablaze(i) * step(0., fire.x);
    vec3 l; float dist;
    vec2 wall;
    // What leaves through the mouth is one even disc overhead. Of that only the wisps are worth seeing, in the colours of
    // the gas: white light made a grey ceiling of them, and from inside a vessel that is all there is of the sky.
    if (hot < 1.) {
      vec3 e = coreLight(i, p, uMisc.x * t * detail, l, dist, wall);
      lit += e * mix(vec3(g), wisps * hueOf(a, b) * 1.5, smoothstep(.99, 1.16, wall.y)) * (1. - hot);
    }
    if (hot > 0.) lit += aurora(i, p, uMisc.x * t * detail, b, c) * hot * (.6 + .5 * g);
  }
  return lit;
}

// Walls of the room. They open from the zenith down; halfway through dusk what is left of them is the lit rim of an
// atmosphere, white at the ground, blue above, brightest over the sun that has just gone, and then nothing.
// d: point of the sky seen from the middle of the floor. The horizon the eye knows lies above the edge of the disc.
vec4 veil(vec3 d) {
  float k = uMood.w;
  float y = max(d.y, 0.);
  float tall = 2.1 * pow(1. - k, 3.4) + .012;
  float cover = (1. - smoothstep(tall * .55, tall * 1.9, y)) * smoothstep(.92, .80, k);
  vec3 white = mix(vec3(.875, .902, .93), vec3(.60, .665, .735), smoothstep(-.02, .72, y)) * uMood.y;
  float h = y / tall;
  float toSun = dot(normalize(d.xz + 1e-5), normalize(SUN.xz));
  float near = exp((toSun - 1.) * 3.2);
  vec3 limb = mix(vec3(1., .90, .76), vec3(.50, .74, 1.), smoothstep(.0, .55, h));
  limb = mix(limb, vec3(.07, .22, .70), smoothstep(.45, 1.6, h));
  limb *= (.16 + 1.25 * near) * smoothstep(1.0, .62, k) * exp(-h * 1.15);
  return vec4(mix(white, white * .6 + limb, smoothstep(.10, .5, k)), cover);
}

// Air that glows by itself at night, seen edge on where the disc ends: one thread of green, and under it a breath of blue.
// It is measured in pixels. Of a fixed height it became a broad painted stripe as soon as the camera came close to one vessel.
vec3 airglow(vec3 p, float t) {
  float fine = uMisc.x * t * uSize.y / 1440., h = max(p.y, 0.) / fine;
  if (h > 40.) return vec3(0);
  float along = texture(uGas, vec3(normalize(p.xz + 1e-5) * .21, TIME * .0013)).r;
  // sharp above, where the air ends, and soft below
  float line = exp(-sq((h - 8.) / max(h > 8. ? 1.5 : 3.2, 1440. / uSize.y * .8)));
  vec3 c = vec3(.20, .92, .76) * line * .42 + vec3(.07, .27, .80) * exp(-h / 6.) * .17;
  return c * exp((9. - t) * .15) * (.40 + 1.1 * smoothstep(.30, .72, along)) * smoothstep(.80, .96, uMood.w);
}

vec3 heavens(vec3 ro, vec3 rd, float detail, float sharp, vec3 fire) {
  float t = skyHit(ro, rd);
  vec3 p = ro + rd * t;
  vec4 wall = veil(p / SKY_R);
  vec3 c = wall.rgb;
  if (uMood.w > .001) {
    vec4 a, b, f;
    float g = gasAt(p, a, b, f);
    vec3 beyond = space(p, rd, sharp, g, a, b) * smoothstep(0., .5, uMood.w);
    vec3 thrown = projection(p, t, detail, g, fire, a, b, f) * 1.15;
    thrown *= mix(hueOf(a, b), vec3(1), smoothstep(.006, .06, max3(thrown)));
    beyond += thrown * smoothstep(.05, .8, uMood.w);
    beyond += airglow(p, t);
    c = mix(beyond, wall.rgb + beyond * .25, wall.a);
  }
  return c;
}

// Tall sheets of light that stand around the room. An upright wall mirrors nothing of the ceiling, and black glass was a
// hole cut out of the picture. Only the vessels see them: on the floor they would lie as pale planks.
float standing(vec3 d, float rough) {
  float a = atan(d.x, d.z), w = .07 + rough * .7, sum = 0.;
  for (int k = 0; k < 3; k++) {
    float off = abs(fract((a - vec3(-1.85, 1.62, 3.05)[k]) / TAU + .5) - .5) * TAU;
    sum += (1. - smoothstep(-w, w, off - vec3(.17, .10, .12)[k])) * vec3(1., .8, .45)[k];
  }
  return sum * smoothstep(-.80, -.30, d.y) * smoothstep(.80, .42, d.y);
}

// What a glossy surface at p sees in direction d. Below the horizon that is the floor.
vec3 surroundings(vec3 p, vec3 d, float rough) {
  vec3 c = vec3(0);
  if (uMood.y > .002) c += (studio(p, d, rough) + standing(d, rough) * vec3(4.8, 5., 5.2) * smoothstep(.62, .30, uMood.w)) * uMood.y * mix(vec3(1), vec3(.62, .80, 1.12), uMood.x);
  float gleam = mix(2600., 26., sqrt(rough));
  c += vec3(1., .97, .92) * pow(max(dot(d, SUN), 0.), gleam) * (gleam * .012 + .3) * SUNLIGHT;
  if (d.y > 0.) c += heavens(p, d, 1. + rough * rough * 1300., 0., vec3(-1)) * smoothstep(0., .6, uMood.w);
  else {
    float t = min(p.y / max(-d.y, .02), 14.);
    vec3 q = p + d * t;
    vec3 lit = vec3(0);
    for (int i = 0; i < COUNT; i++) {
      if (V1[i].z < .004) continue;
      vec3 l; float dist;
      vec3 e = coreLight(i, q, .02 + rough * t, l, dist);
      lit += e * max(l.y, 0.) / (.35 + dist * dist * .35);
    }
    c += lit * mix(.6, .07, uMood.z);
  }
  return c;
}
`

export const TONGUES_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
${SKY}
in vec2 vUv;
out vec4 oColor;
void main() {
  vec2 ndc = vUv * 2. - 1.;
  vec3 ro = uEye.xyz, rd = normalize(uRayZ.xyz + ndc.x * uRayX.xyz + ndc.y * uRayY.xyz);
  float t = skyHit(ro, rd);
  vec3 p = ro + rd * t, sum = vec3(0);
  vec4 a, b, f;
  float g = gasAt(p, a, b, f);
  for (int i = 0; i < COUNT; i++) if (ablaze(i) > 0.) sum += tongues(i, p, uMisc.x * t * 4., b, f) * ablaze(i) * (.6 + .5 * g);
  oColor = vec4(sum, 1.);
}
`
