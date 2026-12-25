import { CLAY_SPECS } from '../../core/contract.ts'
import { float, vec3 } from './common.ts'

/** Radius of the face of the star, and how many such radii its corona reaches. World units. */
export const STAR_R = 0.105
export const CORONA = 3.4

/** The star inside a vessel as a line of sight meets it: burning, or asleep. Needs COMMON and uGas. */
export const STAR = /* glsl */ `
const float STAR_R = ${float(STAR_R)}, CORONA = ${float(CORONA)};
float breath(float seed) { return .62 + .38 * sin(TIME * .8 + seed * 40.); }

// at: where the line passes the middle, in radii of the face. a: how much of what lies behind is hidden.
vec4 starFace(vec2 at, float glow, float heat, float seed, float level) {
  float s = length(at);
  if (s > CORONA) return vec4(0);
  float solid = smoothstep(1.02, .97, s), window = sq(1. - s / CORONA);
  float z = sqrt(max(1. - s * s, 0.)), limb = sqrt(z);
  vec3 n = vec3(at, z), c = vec3(0);
  if (glow > .004) {
    vec3 hot = mix(vec3(1., .93, .82), vec3(1., .74, .46), heat);
    vec3 streaks = texture(uGas, vec3(atan(at.y, at.x) / TAU * 2., seed, TIME * .021 - s * .048)).rga;
    vec3 lit = hot * .55 * exp(-(s - 1.) * mix(2.4, 1.6, heat)) * (pow(streaks.y, 3.) * 1.5 + .45) * window * (1. + level * 1.5);
    float lick = smoothstep(.62 - heat * .3, .95, streaks.x + .25 * heat) * exp(-(s - 1.) * 2.2) * heat;
    lit += vec3(1., .22, .05) * lick * 5. * (1. - s / CORONA);
    if (s < 1.02) {
      vec4 cell = texture(uGas, n * .34 + vec3(0., TIME * .010, seed));
      vec4 fine = texture(uGas, n * 1.3 + (cell.gbr - .5) * .22 + vec3(TIME * .013, 0., seed));
      // granules: bright where plasma rises, ember-coloured lanes where it sinks; the limb is cooler as on the sun
      float granule = smoothstep(.36, .80, cell.a * .42 + fine.a * .62);
      float lanes = pow(clamp(fine.g * 1.1, 0., 1.), 4.);
      vec3 face = mix(hot * vec3(1., .44, .16) * .9, hot * 3.4, granule * (.35 + .65 * limb)) * (.30 + .70 * limb);
      lit = mix(lit, face + hot * lanes * 2.2 * limb + hot * level * 1.6, solid);
    }
    c += lit * glow;
  }
  if (glow < .996) {
    // Asleep: a crust with the fire still in its cracks.
    vec3 rest = vec3(1., .075, .010) * .16 * exp(-(s - 1.) * 1.5) * window;
    if (s < 1.02) {
      vec4 crust = texture(uGas, n * .40 + vec3(0., TIME * .004, seed));
      float cracks = pow(clamp(crust.g * 1.12, 0., 1.), 6.);
      rest = mix(rest, vec3(1., .085, .012) * (.10 + .22 * crust.r) * (.30 + .70 * limb) + vec3(1., .30, .06) * cracks * 1.5 * limb, solid);
    }
    c += rest * breath(seed) * (1. - glow);
  }
  return vec4(c, solid);
}
`

/**
 * What the six bodies are made of. Needs COMMON, WALLS, LAMPS, SKY, SKIN, STAR, WELLS and LEVELS.
 *
 * A vessel is one closed surface to the rasteriser, but not to the eye: behind the wall hangs the star, behind that the
 * far wall with the other half of the score, and behind that the room. All of it is traced from the near wall, so that
 * every bead can act on it as the lens it is. Drawing the far wall first and blending over it would show it unbent.
 */
export const MATTER = /* glsl */ `
uniform sampler2D uBehind; // everything that is drawn before the vessels one can see through
const vec3 LIGHT[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.light)).join(', ')});
const vec3 COPPER = vec3(.88, .50, .32);

// Leaves the vessel again after x, at height y; z = 0 if that is out of the mouth or into the foot.
vec3 across(int i, vec3 p, vec3 d) {
  vec2 a = p.xz - axisAt(i, .5);
  float y0 = p.y - V3[i].z, H = V0[i].z;
  float A = max(dot(d.xz, d.xz), 1e-4), B = dot(a, d.xz), C = dot(a, a);
  float t = max(-2. * B / A, 0.);
  // The profile has no closed form. Guessing the height from the last radius settles in a few rounds, as lines of sight are flat.
  for (int k = 0; k < 4; k++) {
    float r = wallAt(i, (y0 + d.y * t) / H).x - WALL * .5;
    t = max(mix(t, (sqrt(max(B * B - A * (C - r * r), 0.)) - B) / A, .85), 0.);
  }
  // Within the thickness of the base a level line of sight never reaches the inside: dividing by its slope sent it to infinity, or behind the eye.
  float y = y0 + d.y * t, slope = d.y < 0. ? min(d.y, -1e-5) : max(d.y, 1e-5);
  if (y > H) return vec3(clamp((H - y0) / slope, 0., t), 1., 0.);
  if (y < WALL) return vec3(clamp((WALL - y0) / slope, 0., t), 0., 0.);
  return vec3(t, y / H, 1.);
}

// The print seen from the inside, or through the whole vessel. at: light of the star that reaches it.
vec3 printFrom(vec2 uv, float layer, vec3 at, float glow, float columns, out float cover) {
  vec4 A = vec4(0), B = vec4(0);
  for (int k = -1; k <= 1; k += 2) {
    vec3 q = vec3(uv.x + (.5 + float(k) * clamp(columns * .25, .2, 3.)) / COLS, uv.y, layer);
    A += textureLod(uFieldA, q, 0.) * .5;
    B += textureLod(uFieldB, q, 0.) * .5;
  }
  vec4 a = bead(A);
  vec2 b = vec2(.75 * smoothstep(0., .9, B.x), bead(vec4(B.y)).x);
  float gold = smoothstep(.10, .34, B.z), sum = a.x + a.y + a.z + a.w + b.x + b.y;
  cover = max(smoothstep(.05, .55, sum), gold);
  vec3 c = LIGHT[0] * a.x * .55 + LIGHT[1] * a.y + LIGHT[2] * a.z * .7 + LIGHT[3] * a.w * .8 + LIGHT[4] * b.x * .5 + LIGHT[5] * b.y * 1.3 + vec3(1., .50, .13) * gold * .7;
  float brim = cover * (1. - .65 * smoothstep(.4, 1.1, sum));
  return c * brim * (at * .20 + .10 * (1. - glow) * uMood.x);
}

// Soft lamps that stand behind every vessel wherever one looks from, as a photographer of glass would set them up in a
// black studio. Without them a vessel whose fire is out would be a hole in the night.
vec3 strips(vec3 R, vec3 V, float rough) {
  vec2 r = normalize(R.xz + 1e-5), v = -normalize(V.xz + 1e-5);
  float c = dot(r, v), left = smoothstep(-.12, .12, r.x * v.y - r.y * v.x), w = .05 + rough * .8;
  float wide = smoothstep(.05 - w, .45 + w, c) * smoothstep(.97 + w * .5, .80 - w, c), thin = smoothstep(.55 - w, .70, c) * smoothstep(.96 + w * .5, .86 - w, c);
  float up = .30 + .70 * smoothstep(-.55, .75, R.y);
  vec3 lamps = (vec3(.30, .50, .95) * wide * left * .62 + vec3(.80, .66, .62) * thin * (1. - left) * .34) * up;
  // the edge of the world runs around everything that shines, and what is left of the sky lies on its shoulders
  lamps += vec3(.42, .55, .80) * .34 * exp(-sq((R.y - .015) / (.035 + rough * .45))) + vec3(.10, .14, .21) * smoothstep(.10, 1., R.y);
  return lamps * uMood.x;
}

// The lines on the floor as a mirror over it shows them.
vec3 linesIn(vec3 p, vec3 d, float rough) {
  if (d.y > -.03) return vec3(0);
  float t = p.y / -d.y;
  vec2 q = p.xz + d.xz * t;
  if (dot(q, q) > 170.) return vec3(0);
  float dist; vec2 g;
  contour(q, dist, g);
  float fw = (uMisc.x * 9. + rough * .5) * t / -d.y;
  float cut = cuts(dist, BEAT_UNITS / 8., .0075, fw).x * .6 + cuts(dist, BEAT_UNITS, .013, fw).x;
  return mix(vec3(.10, .15, .23), vec3(.46, .45, .43), SUNLIGHT * .45) * cut * uMood.z * exp(-t * .10);
}

// Lightning that crawls through indigo crystal: the zero line of a noise that never rests. m: place in the clay.
vec3 crawling(vec3 m, float glow, float level) {
  vec3 p = m * .62 + vec3(0., TIME * .020, TIME * .013);
  float n = texture(uGas, p).r + .22 * (texture(uGas, p * 4.1 + TIME * .03).b - .5) + .08 * (texture(uGas, p * 13. - TIME * .05).b - .5) - .5;
  float thin = abs(n) / max(fwidth(n), 1e-4);
  float live = smoothstep(.50, .66, texture(uGas, m * .33 + vec3(TIME * .047, 0., TIME * .031)).b);
  return (vec3(.62, .76, 1.) * smoothstep(1.5, .3, thin) * 1.5 + vec3(.05, .15, 1.) * exp(-thin * .24) * .30) * live * (.16 + 1.7 * glow + 2.4 * level);
}
`
