import { COMMON, WALLS } from './common.ts'

/** A skin of light over an open mouth, thin as a soap film: here something can be poured in, or taken by the lip. */
export const FILM_VERT = /* glsl */ `
${COMMON}
${WALLS}
flat out int vI;
out vec2 vAt; // 1 at the inner edge of the lip
out vec3 vP;
void main() {
  int i = gl_InstanceID;
  vI = i;
  vAt = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float r = wallAt(i, 1.).x - WALL * .5;
  vec2 axis = axisAt(i, 1.);
  vP = vec3(axis.x + vAt.x * r, V3[i].z + V0[i].z + .004, axis.y + vAt.y * r);
  gl_Position = V7[i].x < .004 ? vec4(2., 2., 2., 1.) : uViewProj * vec4(vP, 1.);
}
`

export const FILM_FRAG = /* glsl */ `
${COMMON}
uniform highp sampler2D uDepth;
uniform sampler3D uGas;
flat in int vI;
in vec2 vAt;
in vec3 vP;
out vec4 oColor;
void main() {
  float r = length(vAt);
  if (r > 1. || gl_FragCoord.z > texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r + 1e-5) discard;
  int i = vI;
  float near = V7[i].x;
  vec3 V = normalize(uEye.xyz - vP);
  float nv = clamp(abs(V.y), .02, 1.);
  float a = atan(vAt.x, vAt.y) / TAU;
  // the skin drains from the middle outwards and is stirred by the wheel below
  vec4 swirl = texture(uGas, vec3(vAt * .16 + vec2(.5), TIME * .02 + V3[i].y * .17));
  float waves = sin(r * 26. - TIME * 5.) * exp(-r * 1.6);
  float lag = 180. + 760. * smoothstep(0., 1.1, r + (swirl.r - .5) * .9) + 70. * waves + 90. * V2[i].w;
  vec3 tint = sheen(lag);
  float f = .10 + .90 * pow(1. - nv, 3.);
  float edge = exp(-sq((r - .985) / .02));
  float open = smoothstep(1., .985, r);
  float level = smoothstep(1. - near, 1.15 - near, 1.15 - r); // spreads in from the lip
  float k = near * level * open;
  vec3 night = tint * f * (.16 + .30 * V1[i].z) + vec3(.8, .9, 1.) * edge * .5;
  vec3 day = mix(vec3(.80, .85, .89), tint, .55) * .62;
  oColor = vec4(mix(day * .62, night, uMood.x), mix(.62, .10, uMood.x)) * k;
}
`
