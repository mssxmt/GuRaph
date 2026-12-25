import { COMMON, LAMPS, WALLS, float } from './common.ts'
import { WELLS } from './ground.ts'
import { SKY } from './sky.ts'

/** Vertices around and along a stream. */
export const TUBE = [14, 420] as const
/** Moments of the poured sound that a stream still shows, and the seconds it takes from mouth to mouth. */
export const FLOW = 128
export const TRAVEL = 1.15
/** Level under which a stream is only a string of drops. */
export const TORN = 0.006

/**
 * A groove for the fire. It is drawn over the finished floor and takes its light from it, so shadows and reflections go on
 * across it without being worked out twice.
 */
export const GROOVE_VERT = /* glsl */ `
${COMMON}
${WALLS}
${WELLS}
layout(location = 0) in vec4 aEnds;  // x, z of both ends of a piece
layout(location = 1) in vec4 aWay;   // direction at both ends
layout(location = 2) in vec4 aSpan;  // way to both ends, length of the whole, chance that it catches
layout(location = 3) in vec4 aHeads; // how far two fires have come (-1: none) and the seconds since they went out
layout(location = 4) in vec4 aMore;  // seconds for the whole way, share that is there, heat of the bare groove, free
out vec3 vP;
out vec2 vAt; // across, along
out vec2 vSide;
flat out vec4 vSpan;
flat out vec4 vHeads;
flat out vec4 vMore;
void main() {
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 way = normalize(mix(aWay.xy, aWay.zw, k.x));
  vSide = vec2(-way.y, way.x);
  float d = (k.y * 2. - 1.) * .17;
  vec2 p = mix(aEnds.xy, aEnds.zw, k.x) + vSide * d;
  vAt = vec2(d, mix(aSpan.x, aSpan.y, k.x));
  vSpan = aSpan;
  vHeads = aHeads;
  vMore = aMore;
  vP = vec3(p.x, floorAt(p) + .002, p.y);
  gl_Position = uViewProj * vec4(vP, 1.);
}
`

export const GROOVE_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uScene;
uniform highp sampler2D uDepth;
uniform sampler3D uGas;
in vec3 vP;
in vec2 vAt;
in vec2 vSide;
flat in vec4 vSpan;
flat in vec4 vHeads;
flat in vec4 vMore;
out vec4 oColor;
const vec3 KEY = vec3(-.735, .655, .175);
const float DEEP = .030;
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  if (gl_FragCoord.z > texelFetch(uDepth, here, 0).r) discard;
  float d = vAt.x, s = vAt.y, L = vSpan.z;
  // the wheels lie over it
  float open = vMore.y * smoothstep(-.01, .02, s) * smoothstep(L + .01, L - .02, s);
  for (int i = 0; i < COUNT; i++) open *= smoothstep(-.012, .012, length(vP.xz - V5[i].xy) - V2[i].x - .025 + (1. - V5[i].z) * 9.);
  if (open < .003) discard;

  vec3 V = uEye.xyz - vP;
  float away = length(V);
  V /= away;
  float fw = max(fwidth(d), 1e-5), pixel = uMisc.x * away;
  float w = max(.024, pixel * .9), hair = max(.0042, fw * .75);
  vec2 side = normalize(vSide);
  float lean = dot(V.xz, side) / max(V.y, .10) * DEEP;
  float bed = d - lean;                       // where the line of sight meets the bottom
  float wall = step(w, abs(bed));             // or it ends on the far wall
  float facing = -sign(bed) * dot(side, KEY.xz) / .755;
  float in_ = smoothstep(w + fw * .6, w - fw * .6, abs(d));
  float day = uMood.y, night = uMood.x;

  vec3 floor_ = texelFetch(uScene, here, 0).rgb;
  floor_ = unsquash(floor_);
  vec3 color = floor_ * mix(.42, .50 + .62 * max(facing, 0.), wall);
  // cut edges: one catches the lamp, the other turns away from it
  float brim = exp(-sq((abs(d) - w) / hair)) * min(1., .0042 / hair * 1.4);
  float turned = -sign(d) * dot(side, KEY.xz) / .755;
  vec3 rim = vec3(.52, .60, .72) * (.17 + .08 * turned) * night;

  // the wick: a copper hair in the middle, broken where the fire may fail to catch
  float dash = fract(s * 8.), chance = vSpan.w;
  float whole = chance > .995 ? 1. : smoothstep(0., .08, dash) * smoothstep(chance + .04, chance - .04, dash);
  float hairW = max(.0045, fw * .6);
  float wick = exp(-sq(bed / hairW)) * min(1., .0045 / hairW * 1.3) * whole * (1. - wall);

  // One drop lies in the groove for every beat, its nose in the direction of travel; every fourth reaches across. The way
  // between two vessels is their distance in time, so it has to be countable.
  float n = floor(s * 2. + .5), l = s - n * .5;
  float bar = step(abs(mod(n + .5, 4.) - .5), .1);
  float real = step(.5, n) * step(n * .5, L - .08);
  float size = max(.0125, pixel * 1.1) * (1. + .35 * bar);
  float half_ = l > 0. ? size * sqrt(max(1. - sq(l / size), 0.)) : size * max(1. + l / (size * 5.), 0.);
  float drop = smoothstep(fw * .7, -fw * .7, abs(bed) - half_) * step(1e-4, half_) * real * (1. - wall);
  float across_ = exp(-sq(l / max(.0032, pixel * .6))) * bar * real * smoothstep(.085, .075, abs(d)) * step(w, abs(d));

  // ---- fire
  float heat = vMore.z, near = 0., ahead = 0.;
  for (int k = 0; k < 2; k++) {
    float h = k == 0 ? vHeads.x : vHeads.z, gone = k == 0 ? vHeads.y : vHeads.w;
    if (h < 0.) continue;
    float behind = h - s;
    float age = max(behind, 0.) / L * vMore.x + gone;
    float burnt = smoothstep(-.012, .0, behind);
    heat = max(heat, 1.5 / sqrt(1. + age * 2.6) * burnt);
    near = max(near, exp(-age * 5.5) * burnt);
    ahead = max(ahead, exp(-max(-behind, 0.) / .05) * (1. - burnt) * step(gone, 0.));
  }
  float veins = texture(uGas, vec3(s * .55 - TIME * .05, d * 3.1 + s * .11, TIME * .06)).g;
  float glow = pow(smoothstep(.36, 1.25, heat), 1.7);
  vec3 fire = ember(heat) * glow * (4.5 + 16. * near) * mix(1., .62, wall) * (.42 + 1.15 * veins);
  // the bed goes out from its edges inwards
  fire *= mix(exp(-sq(bed / w) * (1.6 - min(heat, 1.4))), 1., wall);
  float spill = exp(-max(abs(d) - w, 0.) / .022) * (1. - in_);
  vec3 cast_ = ember(min(heat, 1.)) * glow * (.55 + 1.6 * near) * spill * mix(.30, .55, night);

  color = mix(color, vec3(.60, .30, .12) * mix(.7, .03, night) * (day + .25), wick * .8);
  color = mix(color, mix(vec3(.93, .95, .97) * day + .02, vec3(.62, .66, .74) * .34, smoothstep(.2, .8, night)), drop * .92);
  color += (ember(.72) * wick * .16 + rim * brim) * night;
  // on a white floor a light only keeps its colour where the ground under it is burnt dark
  color *= 1. - .88 * clamp(glow * 1.6, 0., 1.) * day;
  color += fire * mix(1., 1.6, drop) + vec3(.62, .55, 1.) * ahead * .7;
  float cover = in_ * open;
  float mark = clamp(brim * mix(.30 * (.6 - turned), 0., night) + across_ * .55 * day, 0., .8) * open;
  vec3 over = cast_ + (rim * brim * (1. - in_) + vec3(.52, .60, .72) * across_ * .22 * night);
  oColor = vec4(color * cover + over * open, max(cover, mark));
}
`

/** Water from mouth to mouth: a rope of it while something is poured, a string of beads when nothing is. */
export const STREAM_VERT = /* glsl */ `
${COMMON}
uniform sampler2D uSource; // what was poured: colour, level; one row per edge
uniform vec3 uFrom;
uniform vec3 uTo;
uniform vec3 uOver;   // control point of the arc
uniform vec4 uPour;   // row, column of now, share that is poured, length of the arc
uniform float uLoose; // 1 while it hangs from a finger
out vec3 vP;
out vec3 vN;
out vec4 vFlow;
out float vThick;
out float vT;
out float vNeck;
vec3 arcAt(float t) { return mix(mix(uFrom, uOver, t), mix(uOver, uTo, t), t); }
vec4 flowAt(float t) {
  float back = clamp(t, 0., 1.) * ${float(TRAVEL * 60)};
  return textureLod(uSource, vec2((uPour.y - back) / ${float(FLOW)}, (uPour.x + .5) / float(textureSize(uSource, 0).y)), 0.);
}
float thicknessAt(float t, float level) {
  float s = t * uPour.w, much = mix(.55, 1., uPour.z), speed = uPour.w / ${float(TRAVEL)};
  float rope = (.012 + .062 * sqrt(level)) * much * (1. + .20 * sin(s * 27. - TIME * 11.) + .12 * sin(s * 11. - TIME * 4.3));
  // below this it tears into the drops that links.ts sets on its way
  float r = rope * sqrt(smoothstep(${float(TORN)}, .07, level));
  if (uLoose > .5) {
    float left = (1. - t) * uPour.w, T = .062;
    float tip = left < T ? sqrt(max(T * T - sq(T - left), 0.)) : T * exp(-(left - T) / .07);
    r = max(r * smoothstep(0., T, left), tip);
  } else r *= smoothstep(1.06, .97, t);
  return r * smoothstep(-.06, .03, t);
}
void main() {
  int row = gl_VertexID / ${TUBE[0] + 1};
  // counted backwards: the sheet is wound for being seen from inside
  float a = -float(gl_VertexID - row * ${TUBE[0] + 1}) / ${float(TUBE[0])} * TAU;
  float t = mix(-.06, uLoose > .5 ? 1. : 1.06, float(row) / ${float(TUBE[1])});
  const float e = .004;
  vec3 p = arcAt(t), T = normalize(arcAt(t + e) - arcAt(t - e));
  vec3 side = normalize(cross(T, vec3(0., 1., 0.))), up = cross(side, T);
  // without weight it does not hang still
  float s = t * uPour.w, free_ = sin(clamp(t, 0., 1.) * TAU * .5);
  p += (side * sin(s * 3.1 - TIME * 1.7 + uPour.x) + up * sin(s * 4.3 - TIME * 2.3)) * .020 * free_;
  vFlow = flowAt(t);
  float r = thicknessAt(t, vFlow.a);
  float slope = (thicknessAt(t + e, vFlow.a) - thicknessAt(t - e, vFlow.a)) / (2. * e * uPour.w);
  vec3 out_ = side * cos(a) + up * sin(a);
  vP = p + out_ * r;
  vN = normalize(out_ - T * clamp(slope, -4., 4.));
  vThick = r;
  vT = t;
  vNeck = slope;
  gl_Position = uViewProj * vec4(vP, 1.);
}
`

const LIQUID = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
${SKY}
uniform sampler2D uScene;
uniform highp sampler2D uDepth;
const vec3 KEY = vec3(-.735, .655, .175);
// flow: colour and level of the sound inside. run: a wave of it that passes here. neck: how fast the surface narrows.
vec3 liquid(vec3 P, vec3 N, vec3 V, float away, float thick, vec4 flow, float run, float neck) {
  float nv = clamp(dot(N, V), 0., 1.), f5 = pow(1. - nv, 5.);
  vec3 right = normalize(uRayX.xyz), up = normalize(uRayY.xyz);
  // A drop is a strong lens: what stands behind it is seen turned over inside it.
  vec2 bend = vec2(dot(N, right), dot(N, up)) * thick * 2.4 / (uMisc.x * away) * uSize.zw;
  vec3 behind = unsquash(textureLod(uScene, clamp(gl_FragCoord.xy * uSize.zw - bend, .001, .999), 0.).rgb);
  float level = flow.a, day = uMood.y, night = uMood.x;
  vec3 own = mix(vec3(.62, .86, 1.), flow.rgb / max(max3(flow.rgb), 1e-3), .85);
  vec3 color = behind * exp(-2. * thick * nv * vec3(5., 1.2, .7)) * mix(mix(.42, 1., smoothstep(.05, .62, nv)), 1., night);
  color *= mix(vec3(1), mix(own, vec3(1), .30), clamp(level * 1.6, 0., .8) * day);
  vec3 R = reflect(-V, N);
  color = mix(color, surroundings(P, R, .02), .025 + .95 * f5);
  color += (pow(max(dot(R, KEY), 0.), 420.) * 9. * day + pow(max(dot(R, SUN), 0.), 240.) * 2.2 * SUNLIGHT) * vec3(1., .98, .95);
  // The sound that is poured is light, and water guides it: a bright thread along the axis, and more of it where the
  // surface bends too sharply to hold it in.
  float thread = pow(nv, 9.), edge = pow(1. - nv, 2.4), leak = smoothstep(.10, .9, abs(neck));
  float much = level * (.45 + 1.1 * run * run);
  return color + own * (thread * 2.6 * much + edge * (.12 + 1.5 * much) + leak * 1.4 * much + .10 * much + .012) * mix(.12, 1.35, night);
}
`

export const STREAM_FRAG = /* glsl */ `
${LIQUID}
in vec3 vP;
in vec3 vN;
in vec4 vFlow;
in float vThick;
in float vT;
in float vNeck;
out vec4 oColor;
void main() {
  if (vThick < 4e-4 || gl_FragCoord.z > texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r) discard;
  vec3 V = uEye.xyz - vP, N = normalize(vN);
  float away = length(V);
  V /= away;
  vec3 c = liquid(vP, N, V, away, vThick, vFlow, .5 + .5 * sin(vT * 60. - TIME * 14.), vNeck);
  oColor = vec4(c, 1.) * smoothstep(0., .22, clamp(dot(N, V), 0., 1.)) * smoothstep(-.055, -.01, vT) * smoothstep(1.055, 1.01, vT);
}
`

/** A drop that floats by itself. Round without a mesh: a small ball's facets would show in its reflections. */
export const DROP_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec4 aPlace; // xyz, radius
layout(location = 1) in vec4 aFlow;  // colour, level
out vec2 vAt;
out vec3 vP;
flat out vec4 vFlow;
flat out float vR;
void main() {
  vAt = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * 1.15;
  vR = aPlace.w;
  vFlow = aFlow;
  vP = aPlace.xyz + (normalize(uRayX.xyz) * vAt.x + normalize(uRayY.xyz) * vAt.y) * vR;
  gl_Position = uViewProj * vec4(vP, 1.);
}
`
export const DROP_FRAG = /* glsl */ `
${LIQUID}
in vec2 vAt;
in vec3 vP;
flat in vec4 vFlow;
flat in float vR;
out vec4 oColor;
void main() {
  float r2 = dot(vAt, vAt), r = sqrt(r2);
  vec3 V = uEye.xyz - vP;
  float away = length(V), soft = uMisc.x * away / vR;
  V /= away;
  if (r > 1. + soft || gl_FragCoord.z > texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r) discard;
  float z = sqrt(max(1. - r2, 0.));
  vec3 N = normalize(normalize(uRayX.xyz) * vAt.x + normalize(uRayY.xyz) * vAt.y + V * z);
  oColor = vec4(liquid(vP + V * z * vR, N, V, away, vR, vFlow, .5, 0.), 1.) * smoothstep(1. + soft, 1. - soft, r);
}
`
