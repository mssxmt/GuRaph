import { CLAY_SPECS } from '../../core/contract.ts'
import { COMMON, LAMPS, WALLS, float, vec3 } from './common.ts'
import { LEVELS, WELLS } from './ground.ts'
import { SKY } from './sky.ts'
import { SHELL } from './vessel.ts'

/** Vertices around and down of the ground that is being pulled up. */
export const MOUND_SHEET = [96, 144] as const
const CROWN = 24

const HILL = /* glsl */ `
// The same membrane as WELLS moundAt, walked from the top of the tip outwards. x: radius, y: height.
vec2 hill(float w, out vec2 slope) {
  float H = uMound.z, lean = atan(H / SKIRT);
  float share = ${float(CROWN / MOUND_SHEET[1])};
  if (w < share) {
    float a = w / share * lean;
    slope = vec2(cos(a), -sin(a));
    return vec2(sin(a) * TIP, H - TIP * min(1., H / TIP) * (1. - cos(a)));
  }
  float r1 = sin(lean) * TIP, y1 = H - TIP * min(1., H / TIP) * (1. - cos(lean));
  float fall = log(max(y1, .002) / .0015) * (w - share) / (1. - share);
  float y = y1 * exp(-fall);
  slope = normalize(vec2(SKIRT, -y));
  return vec2(r1 + SKIRT * fall, y);
}
`

export const MOUND_VERT = /* glsl */ `
${COMMON}
${WALLS}
${WELLS}
${HILL}
out vec3 vP;
out vec3 vN;
out float vUp;   // world units below the tip
out float vRise; // above the floor around it
void main() {
  int row = gl_VertexID / ${MOUND_SHEET[0] + 1};
  float a = float(gl_VertexID - row * ${MOUND_SHEET[0] + 1}) / ${float(MOUND_SHEET[0])} * TAU;
  vec2 slope;
  vec2 at = hill(float(row) / ${float(MOUND_SHEET[1])}, slope);
  vec3 er = vec3(sin(a), 0., cos(a));
  float base = 0.;
  vec2 p = uMound.xy + er.xz * at.x;
  for (int i = 0; i < COUNT; i++) base -= wellAt(i, length(p - V5[i].xy));
  vP = vec3(p.x, base + at.y, p.y);
  vN = normalize(er * -slope.y + vec3(0., slope.x, 0.));
  vUp = uMound.z - at.y;
  vRise = at.y;
  gl_Position = uViewProj * vec4(vP, 1.);
}
`

export const MOUND_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
${SKY}
${LEVELS}
in vec3 vP;
in vec3 vN;
in float vUp;
in float vRise;
out vec4 oColor;
const vec3 SHELL[6] = vec3[6](${SHELL.map(vec3).join(', ')});
const vec3 LIGHT[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.light)).join(', ')});
const vec3 GLAZE[6] = vec3[6](${CLAY_SPECS.map((c) => vec3(c.glaze)).join(', ')});
const vec3 KEY = vec3(-.735, .655, .175);
void main() {
  int clay = int(uMound.w + .5);
  float H = uMound.z, day = uMood.y, night = uMood.x;
  vec3 N0 = normalize(vN), V = normalize(uEye.xyz - vP);
  vec2 e = normalize(vP.xz - uMound.xy + 1e-5);
  vec3 down = normalize(cross(cross(N0, vec3(e.x, 0., e.y)), N0) + vec3(0., -1e-4, 0.));
  if (down.y > 0.) down = -down;

  // The lines of the floor are taken along: they stay where they were on the ground and are pulled apart by the climb.
  float d; vec2 g;
  contour(vP.xz, d, g);
  float fw = fwidth(d);
  vec2 fine = cuts(d, BEAT_UNITS / 8., .0042, fw), beat = cuts(d, BEAT_UNITS, .0075, fw), micro = cuts(d, BEAT_UNITS / 64., .0011, fw);
  float cut = clamp(fine.x * .7 + beat.x + micro.x * .4, 0., 1.);
  float side = fine.y * .7 * steady(fw, .0042) + beat.y * steady(fw, .0075) + micro.y * .4 * steady(fw, .0011);
  vec3 N = normalize(N0 + down * side * .5);
  float nv = clamp(dot(N, V), .02, 1.), f5 = pow(1. - nv, 5.);

  // From the tip down the floor turns into the clay that is being asked for.
  float taken = exp(-vUp / (.10 + .34 * H)) * smoothstep(.02, .3, H);
  vec3 albedo = mix(mix(vec3(.735, .755, .775), vec3(.030, .032, .036), uMood.z), mix(SHELL[clay], GLAZE[clay], .55), taken);
  float key = clamp((dot(N, KEY) + .12) / 1.12, 0., 1.), up = N.y * .5 + .5;
  vec3 room = mix(vec3(.50, .515, .535), vec3(1.02, 1.05, 1.08), up * up * (3. - 2. * up));
  vec3 color = albedo * (room * .50 + vec3(1., .985, .955) * key * .72) * mix(vec3(1), vec3(.62, .80, 1.12), night) * day * (1. - cut * .42);
  vec3 lit = vec3(0);
  for (int i = 0; i < COUNT; i++) {
    if (V1[i].z < .004) continue;
    vec3 l; float dist;
    vec3 c = coreLight(i, vP, uMisc.x * length(uEye.xyz - vP), l, dist);
    lit += c * shaded(i, vP) / (.42 + dist * dist * .24) * max(dot(N, l), 0.);
  }
  color += lit * mix(.9, .30, uMood.z);
  float F = mix(.05, .10, uMood.z) + .80 * f5;
  color = mix(color, surroundings(vP + vec3(0., .02, 0.), reflect(-V, N), max(.10, min(length(fwidth(N)) * .6, .6))), F);

  // Light wells up from where the finger holds it, and runs down along the lines.
  vec3 own = LIGHT[clay];
  float hold = exp(-vUp * 7.);
  float run = .55 + .45 * sin(d * 24. + TIME * 5.);
  // The body stays dark glass; the light sits in the tip, along the edge of the silhouette and in the lines.
  float skin = pow(1. - nv, 2.2);
  color += own * night * (hold * (.35 + .75 * hold) + taken * (.020 + .22 * skin) + cut * (.05 + .85 * taken) * run) * smoothstep(.02, .25, H);
  vec3 s = strain(230. + vUp * 2600.);
  float near = exp(-vUp * 5.5) * smoothstep(.02, .12, H);
  color = mix(color, color * (.40 + 1.0 * s) + s * night * .20, near * .8);
  color += vec3(.017, .021, .028) * cut * uMood.z;

  oColor = vec4(squash(max(color, 0.)), smoothstep(.004, .035, vRise));
}
`
