import { COMMON, LAMPS, WALLS } from './common.ts'

/** Light scattered on its way through the air. Marched at a quarter of the size; the full-size pass only blurs and adds it. */
export const AIR_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
uniform highp sampler2D uDepth;
in vec2 vUv;
out vec4 oColor;
void main() {
  vec2 ndc = vUv * 2. - 1.;
  vec3 ro = uEye.xyz;
  vec3 ray = uRayZ.xyz + ndc.x * uRayX.xyz + ndc.y * uRayY.xyz;
  float len = length(ray);
  vec3 rd = ray / len;
  float depth = textureLod(uDepth, vUv, 0.).r;
  float reach = depth > .999995 ? 40. : reachOf(depth) * len;
  if (rd.y < 0.) reach = min(reach, -ro.y / rd.y);
  reach = min(reach, 24.);
  vec3 sum = vec3(0);
  // Nine offsets in a pattern of three by three: the pass that adds this light averages exactly one of each, so few steps
  // leave neither bands nor grain. Any other pattern would.
  ivec2 cell = ivec2(gl_FragCoord.xy) % 3;
  float j = (float((cell.x * 3 + cell.y * 4) % 9) + .5) / 9.;
  for (int i = 0; i < COUNT; i++) {
    if (V1[i].z < .004) continue;
    vec3 c = corePos(i);
    float mouth = V3[i].z + V0[i].z, brim = wallAt(i, 1.).x;
    // Steps are spaced by angle as seen from the star, where the light changes fastest; even steps band around it.
    float along = dot(c - ro, rd);
    float off = max(length(ro + rd * along - c), .05);
    float a0 = atan(-along, off), a1 = atan(reach - along, off);
    const int STEPS = 8;
    for (int k = 0; k < STEPS; k++) {
      float a = mix(a0, a1, (float(k) + j) / float(STEPS));
      float t = along + off * tan(a);
      vec3 p = ro + rd * t;
      if (p.y < 0.) continue;
      float rad = length(p.xz - c.xz);
      vec3 l; float dist, wall;
      vec3 e = coreLight(i, p, .03 * length(p - c) + .012, l, dist, wall);
      float inside = step(dist, wall) * step(p.y, mouth);
      // equal-angle sampling already cancels the 1/d² of the star
      e *= mix(1., .4, smoothstep(.0, .06, p.y - mouth) * step(rad, brim + (p.y - mouth)));
      sum += e * (1. - inside) * (a1 - a0) / float(STEPS) / off * exp(-dist * .20);
    }
  }
  oColor = vec4(sum * .040 * smoothstep(.12, .9, uMood.x), 1.);
}
`

export const DEVELOP_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uScene;
uniform sampler2D uAir;
in vec2 vUv;
out vec4 oColor;
void main() {
  vec3 c = unsquash(texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).rgb);
  // The bloom would spread one broken pixel over half the picture. Not isnan(): Metal's fast maths may take that for never true.
  c = mix(c, vec3(0), equal(floatBitsToUint(c) & 0x7f800000u, uvec3(0x7f800000u)));
  vec2 s = 4. * uSize.zw;
  vec3 air = vec3(0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) air += textureLod(uAir, vUv + vec2(x, y) * s, 0.).rgb;
  oColor = vec4(c + air / 9., 1.);
}
`

export const DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uFirst;
in vec2 vUv;
out vec4 oColor;
vec3 at(float x, float y) {
  vec3 c = textureLod(uSource, vUv + vec2(x, y) * uTexel, 0.).rgb;
  // one blown pixel must not flicker a whole neighbourhood
  return uFirst > .5 ? c / (1. + max(c.r, max(c.g, c.b)) * .06) : c;
}
void main() {
  vec3 c = at(0., 0.) * .125;
  c += (at(-1., -1.) + at(1., -1.) + at(-1., 1.) + at(1., 1.)) * .125;
  c += (at(-2., 0.) + at(2., 0.) + at(0., -2.) + at(0., 2.)) * .0625;
  c += (at(-2., -2.) + at(2., -2.) + at(-2., 2.) + at(2., 2.)) * .03125;
  oColor = vec4(c, 1.);
}
`

export const UP_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uGain;
in vec2 vUv;
out vec4 oColor;
void main() {
  vec3 c = vec3(0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    c += textureLod(uSource, vUv + vec2(x, y) * uTexel, 0.).rgb * float((2 - abs(x)) * (2 - abs(y)));
  oColor = vec4(c / 16. * uGain, 1.);
}
`

/** From light to print. Needs COMMON. */
export const FILM = /* glsl */ `
// AgX by Troy Sobotka, polynomial fit by Benjamin Wrensch: saturated lights walk to white the way film does
// instead of clipping to a primary.
vec3 agx(vec3 c) {
  c = mat3(.842479062253094, .0423282422610123, .0423756549057051,
           .0784335999999992, .878468636469772, .0784336,
           .0792237451477643, .0791661274605434, .879142973793104) * c;
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0., 1.);
  vec3 a = c * c, b = a * a;
  return 15.5 * b * a - 40.14 * b * c + 31.96 * b - 6.868 * a * c + .4298 * a + .1191 * c - .00232;
}
vec3 agxOut(vec3 c) {
  return mat3(1.19687900512017, -.0528968517574562, -.0529716355144438,
              -.0980208811401368, 1.15190312990417, -.0980434501171241,
              -.0990297440797205, -.0989611768448433, 1.15107367264116) * c;
}
// at: position in the picture, 0..1
vec3 printed(vec3 c, vec2 at) {
  vec2 q = (at - .5) * vec2(uSize.x / uSize.y, 1.);
  float night = uMood.x;
  c *= 1. - mix(.10, .30, night) * smoothstep(.25, 1.15, length(q));
  c = agx(c * uRoom.z);
  float l = luma(c);
  c = max(l + (c - l) * mix(1.25, 1.55, night), 0.);
  c = pow(c, vec3(mix(1.30, 1.34, night)));
  c = agxOut(c);
  // film has a floor and a ceiling: the white room must reach paper white, space must reach black
  return (c - mix(.030, .036, night)) / mix(.80, .90, night);
}
`

/** Reads the developed picture. The canvas may be finer than the picture, so that letters stay sharp on large screens. */
export const PICTURE = /* glsl */ `
uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform float uBloomGain;
vec3 pictureAt(vec2 at) { return textureLod(uImage, at, 0.).rgb + textureLod(uBloom, at, 0.).rgb * uBloomGain; }
`

export const FINISH_FRAG = /* glsl */ `
${COMMON}
${FILM}
${PICTURE}
in vec2 vUv;
out vec4 oColor;
void main() {
  vec3 c = printed(pictureAt(vUv), vUv);
  float grain = hash12(gl_FragCoord.xy + fract(TIME) * 211.) + hash12(gl_FragCoord.yx + 37. + fract(TIME) * 97.) - 1.;
  c += grain * mix(.006, .010, uMood.x) * (1. - .6 * luma(clamp(c, 0., 1.)));
  oColor = vec4(clamp(c, 0., 1.), 1.);
}
`
