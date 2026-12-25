import { SHARD_COLS, SHARD_ROWS } from '../../core/contract.ts'
import { PART } from '../mesh.ts'
import { COMMON, WALLS, float } from './common.ts'
import { VESSEL_FRAG } from './vessel.ts'

/**
 * A broken wall. Every shard is a stiff piece of it: thrown off by the blow, it hangs in the dark without any weight,
 * turns, drifts around the star, and falls back into its place.
 */
const FLIGHT = /* glsl */ `
${COMMON}
${WALLS}
layout(location = 0) in vec4 aPiece;  // column and row of its first cell, seed of the shard
layout(location = 1) in vec4 aShard;  // middle of the shard: u, v; how far from the blow
layout(location = 2) in vec4 aShares; // how much of each corner belongs to the shard
uniform int uIndex;
uniform vec4 uBroken; // the blow: u, v; seconds since; force

vec3 onWall(int i, float u, float v, float depth) {
  float a = angleOf(u, v, V0[i].w, V1[i].x) * TAU, r = max(wallAt(i, v).x - depth, .02);
  vec2 axis = axisAt(i, v);
  return vec3(axis.x + sin(a) * r, V3[i].z + v * V0[i].z, axis.y + cos(a) * r);
}
vec2 cornerAt(vec2 k) { return vec2((aPiece.x + .5 + k.x) / ${float(SHARD_COLS)}, clamp((aPiece.y + .5 + k.y) / ${float(SHARD_ROWS)}, 0., 1.)); }
mat3 about(vec3 k, float a) {
  float c = cos(a), s = sin(a), d = 1. - c;
  return mat3(c + k.x * k.x * d, k.y * k.x * d + k.z * s, k.z * k.x * d - k.y * s,
    k.x * k.y * d - k.z * s, c + k.y * k.y * d, k.z * k.y * d + k.x * s,
    k.x * k.z * d + k.y * s, k.y * k.z * d - k.x * s, c + k.z * k.z * d);
}
// Where a point of the wall has got to, and where the eye is for somebody who sits on that shard.
vec3 flown(int i, vec3 P, out vec3 eye) {
  vec3 h = fract(sin(aPiece.z * vec3(127.1, 311.7, 74.7) + 1.3) * 43758.5453);
  float t = uBroken.z, power = .55 + .75 * uBroken.w, far = aShard.z, start = far * .045;
  float off = (1. - exp(-max(t - start, 0.) * 11.)) * (1. - smoothstep(.40 + .15 * h.x, .69 + .19 * h.x, t)), drift = off * (1. + .5 * t);
  vec3 C = onWall(i, aShard.x, aShard.y, 0.);
  vec2 axis = axisAt(i, aShard.y);
  vec3 A = vec3(axis.x, C.y, axis.y), arm = C - A;
  vec3 push = normalize(arm) * (.22 + .62 * h.z) * (.55 + .9 * exp(-far * .8)) + vec3(0., (h.y - .38) * .55 + .25 * (1. - aShard.y), 0.);
  vec3 pole = normalize(h.zxy * 2. - 1. + .02);
  // some go over completely and are home when they have; the others lean and lean back
  float turn = fract(aPiece.z * 7.31) < .38 ? TAU * smoothstep(start, .69 + .19 * h.x, t) : (h.y - .5) * 3.2 * drift;
  mat3 spin = about(pole, turn), orbit = about(vec3(0., 1., 0.), (h.x - .5) * 1.7 * power * drift);
  push *= power * drift;
  eye = C + transpose(spin) * (transpose(orbit) * (uEye.xyz - A) - arm - push);
  return A + orbit * (arm + push + spin * (P - C));
}
`

/**
 * The two faces of the shards, one after the other. They are lit as if they still stood in their place: instead of moving
 * the light along with each of them, the eye is moved, which seen from the shard is the same.
 */
export const SHARDS_VERT = /* glsl */ `
${FLIGHT}
uniform int uFace; // 0 the outer one, 1 the inner one
out vec3 vP;
out vec4 vG;
out vec2 vAt;
flat out vec4 vShares;
flat out vec3 vEye;
void main() {
  int i = uIndex;
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1), at = cornerAt(k);
  vP = onWall(i, at.x, at.y, uFace == 0 ? 0. : WALL);
  vG = vec4(at, 0., uFace == 0 ? ${float(PART.outside)} : ${float(PART.inside)});
  vAt = k;
  vShares = aShares;
  gl_Position = uViewProj * vec4(flown(i, vP, vEye), 1.);
}
`

export const SHARDS_FRAG = `#define SHARDS\n${VESSEL_FRAG}`

/** What the break itself looks like: a band from one face to the other along the cut, molten through. */
export const BREAK_VERT = /* glsl */ `
${FLIGHT}
out float vDeep;
out vec3 vOn;
void main() {
  int i = uIndex;
  // the cut enters and leaves the square where the share on one of its sides passes one half
  vec4 s = aShares - .5;
  vec2 ends[2] = vec2[2](vec2(0.), vec2(0.));
  int n = 0;
  if (s.x * s.y < 0. && n < 2) ends[n++] = vec2(s.x / (s.x - s.y), 0.);
  if (s.y * s.w < 0. && n < 2) ends[n++] = vec2(1., s.y / (s.y - s.w));
  if (s.z * s.w < 0. && n < 2) ends[n++] = vec2(s.z / (s.z - s.w), 1.);
  if (s.x * s.z < 0. && n < 2) ends[n++] = vec2(0., s.x / (s.x - s.z));
  vec2 at = cornerAt(ends[n < 2 ? 0 : gl_VertexID & 1]);
  vDeep = float(gl_VertexID >> 1);
  vec3 eye;
  vOn = onWall(i, at.x, at.y, vDeep * WALL);
  gl_Position = uViewProj * vec4(flown(i, vOn, eye), 1.);
}
`

export const BREAK_FRAG = /* glsl */ `
${COMMON}
uniform sampler3D uGas;
uniform vec4 uBroken;
in float vDeep;
in vec3 vOn;
out vec4 oColor;
void main() {
  float t = uBroken.z, ardour = 11. * exp(-t * 9.) + .75 + 3.2 * smoothstep(.42, .84, t);
  float grain = texture(uGas, vOn * 2.6).r, core = 1. - sq(vDeep * 2. - 1.);
  float hot = ardour * (.35 + .65 * core) * mix(.45, 1.5, smoothstep(.3, .7, grain));
  vec3 color = mix(vec3(1., .40, .07), vec3(1., .78, .46), clamp(hot * .15, 0., 1.)) * hot;
  oColor = vec4(squash(color), 1.);
}
`
