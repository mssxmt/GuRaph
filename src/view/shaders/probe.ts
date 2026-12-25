import { SCAN_CLIMB } from '../../core/contract.ts'
import { TEETH_W, float } from './common.ts'

/** Seconds a stretch of wall stays open once the line of a scan has passed it, and until it has closed again. */
const OPEN = 0.75
const CLOSED = 1.5
/** From the foot to the last trace of it at the rim. */
export const SCAN_SHOWS = SCAN_CLIMB + CLOSED

/** The scratch of light that a scan leaves on whatever it crosses. Needs COMMON. */
export const PULSE = /* glsl */ `
const vec3 PULSE = vec3(.52, .80, 1.);
// A line that keeps its brightness when it gets thinner than a pixel.
float scratch(float d, float width, float fw) {
  float w = sqrt(width * width + fw * fw * .5);
  return exp(-d * d / (w * w)) * width / w;
}
`

/**
 * A vessel while a scan climbs it. Where the line has passed, the wall is gone for a moment and only its drawing is left:
 * level lines of what is printed on it, the beats, the teeth of the comb, the star in the middle, and all of it once more,
 * fainter, on the far side. Needs COMMON, WALLS, SKIN, STAR, MATTER and PULSE.
 */
export const PROBE = /* glsl */ `
uniform sampler2D uTeeth;
#define PROBED(i) (V8[i].z < ${float(SCAN_SHOWS)})
// How long ago the line went past this height, in seconds.
float passed(int i, float v) { return V8[i].z - clamp(v, 0., 1.) * ${float(SCAN_CLIMB)}; }
float opened(int i, float v) {
  float t = passed(i, v);
  return smoothstep(0., .03, t) * (1. - smoothstep(${float(OPEN)}, ${float(CLOSED)}, t)) * min(1., .5 + V8[i].w);
}
const vec3 GILT = vec3(1., .58, .20);
float hair(float d, float px) { return 1. - smoothstep(.35, 1.25, abs(d) / px); }

// v of the nearest tooth, whether it is the root of the scale, and the room around it
vec3 toothAt(float v, float layer) { return texelFetch(uTeeth, ivec2(clamp(v, 0., .9999) * ${float(TEETH_W)}, int(layer + .5)), 0).rgb; }

// What is printed here: its light, and how high it stands on the wall.
vec4 inkAt(vec2 uv, float layer) {
  vec3 q = vec3(uv.x + .5 / COLS, uv.y, layer);
  vec4 A = textureLod(uFieldA, q, 0.), B = textureLod(uFieldB, q, 0.), a = bead(A);
  float volt = bead(vec4(B.y)).x, sum = a.x + a.y + a.z + a.w + B.x + volt + 1e-3, gold = smoothstep(.10, .34, B.z);
  return vec4(mix((LIGHT[0] * a.x + LIGHT[1] * a.y + LIGHT[2] * a.z + LIGHT[3] * a.w + LIGHT[4] * B.x + LIGHT[5] * volt) / sum, GILT, gold), max(reliefOf(A, B), RELIEF_CLAY * .5 * gold));
}

// px: a pixel, measured on the wall. since: how long the line has been gone. near: 0 on the far side, where all lines are broken ones.
vec3 drafted(int i, vec2 uv, vec4 ink, float px, float since, float near) {
  float R = wallAt(i, uv.y).x, beats = V2[i].y, H = V0[i].z;
  // three level lines on every mark; where it is too steep for them, only its outline
  float f = ink.a / RELIEF_CLAY * 3., fw = max(fwidth(f), 1e-3), n = clamp(floor(f + .5), 1., 3.);
  float level = (1. - smoothstep(.4, 1.5, abs(f - n) / fw)) * (1. - smoothstep(.30, .70, fw)), brim = 1. - smoothstep(.5, 1.7, abs(f - .42) / fw);
  float fill = smoothstep(.3, .6, f);
  // the marks answer as the line touches them
  vec3 c = ink.rgb * (level * .55 + brim * 1.15 + fill * (.05 + 1.7 * exp(-since * 9.)));
  float at = uv.x * beats, beat = hair((fract(at + .5) - .5) / beats * TAU * R, px), first = step(.5, 1. - min(floor(at + .5), beats - floor(at + .5)));
  vec3 tooth = toothAt(uv.y, V3[i].y);
  float rule = hair((uv.y - tooth.r) * H, px) * mix(.45, 1., tooth.g) * smoothstep(2.5, 7., tooth.b * H / px);
  float dash = smoothstep(.30, .36, abs(fract(uv.y * H / max(px * 9., .026)) - .5));
  beat *= mix(.34 * dash, .62 * mix(dash, 1., near), first);
  float ends = hair(uv.y * H - px * .6, px) + hair((1. - uv.y) * H - px * .6, px);
  return c + PULSE * (beat + rule * .15 + ends * .55) * (1. - .8 * fill);
}

// All of it, looking in at P. keep: how much of what lies behind still comes through.
vec3 probed(int i, vec3 P, vec3 V, vec3 Nw, vec2 uv, vec4 ink, float pixel, out float keep) {
  float facing = max(dot(Nw, V), 0.), px = pixel / max(facing, .16), H = V0[i].z, far = 0.;
  vec3 d = -V, c = drafted(i, uv, ink, px, passed(i, uv.y), 1.);
  // near the outline this quotient is the distance to it in pixels, whatever the curvature
  c += PULSE * .85 * (1. - smoothstep(.7, 2., facing / max(fwidth(facing), 1e-4) * .5));
  vec3 gone = across(i, P, d), P2 = P + d * gone.x;
  vec2 axis = axisAt(i, gone.y);
  vec2 uv2 = vec2(columnAt(atan(P2.x - axis.x, P2.z - axis.y) / TAU, gone.y, V0[i].w, V1[i].x), gone.y);
  vec4 ink2 = inkAt(uv2, V3[i].y);
  vec3 behind = drafted(i, uv2, ink2, px, passed(i, uv2.y), 0.);
  if (gone.z > .5) c += behind * .34 * opened(i, gone.y);
  // the star, and the axis it hangs on
  vec3 toStar = corePos(i) - P, right = normalize(uRayX.xyz), up = normalize(uRayY.xyz);
  float tc = dot(toStar, d);
  vec3 miss = d * tc - toStar;
  vec4 disc = starFace(vec2(dot(miss, right), dot(miss, up)) / STAR_R, V1[i].z, V1[i].w, V3[i].y * .173 + .1, V2[i].w);
  vec2 off = P.xz - axisAt(i, uv.y);
  float beside = abs(off.x * d.z - off.y * d.x) / max(length(d.xz), 1e-3);
  c += PULSE * hair(beside, pixel) * .16 * (1. - disc.a);
  c = c * (1. - disc.a * .5) + disc.rgb * .8;
  keep = .74 * (1. - disc.a);
  return c;
}

// The line itself: a ring of light around the vessel, and the glow that hangs below it.
float climbing(int i, float v, float pixel) {
  float below = (V8[i].z / ${float(SCAN_CLIMB)} - v) * V0[i].z;
  if (V8[i].z > ${float(SCAN_CLIMB)} + .1) return 0.;
  return (scratch(below, .0040, pixel) * 3.2 + (below > 0. ? exp(-below / .035) * .30 : 0.)) * (.4 + .6 * V8[i].w);
}
`
