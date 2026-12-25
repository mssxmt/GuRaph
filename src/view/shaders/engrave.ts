import { COMMON, WALLS } from './common.ts'
import { WELLS } from './ground.ts'

/** How far above the floor the light of a groove can still be seen, and how much floor around a word is drawn for that. World units. */
const SHAFT = '.17'

/**
 * Words cut into the floor. The quad only says where to look: the floor sinks under the vessels, so every pixel finds the
 * place on it by itself, and from there looks down into the groove and up into the light that stands over it.
 */
export const ENGRAVE_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec4 aPlace; // x, z, world units per texel, turn from which it reads upright
layout(location = 1) in vec4 aWord;  // where the word lies on the sheet, texels
layout(location = 2) in vec4 aHang;  // texels from its left edge and from its top to the place, stretch towards the reader, how much is there
layout(location = 3) in vec2 aCut;   // how far along it has been cut, a number of its own
flat out vec4 vPlace;
flat out vec4 vWord;
flat out vec4 vHang;
flat out vec2 vCut;
void main() {
  vPlace = aPlace; vWord = aWord; vHang = aHang; vCut = aCut;
  vec2 q = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * aWord.zw - aHang.xy) * aPlace.z * vec2(1., aHang.z);
  // room for the glow all around, and behind the word for what stands over it and for floor that lies lower
  q += (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * vec2(.16, .22) - vec2(0., (gl_VertexID >> 1) == 0 ? .34 : 0.);
  float a = aPlace.w * TAU;
  vec2 near = vec2(sin(a), cos(a)), right = vec2(near.y, -near.x);
  vec2 p = aPlace.xy + right * q.x + near * q.y;
  gl_Position = uViewProj * vec4(p.x, 0., p.y, 1.);
}
`

export const ENGRAVE_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${WELLS}
uniform sampler2D uSource;
flat in vec4 vPlace;
flat in vec4 vWord;
flat in vec4 vHang;
flat in vec2 vCut;
out vec4 oColor;

// From a point of the floor to texels of the word.
vec2 within(vec2 p) {
  float a = vPlace.w * TAU;
  vec2 near = vec2(sin(a), cos(a)), right = vec2(near.y, -near.x), e = p - vPlace.xy;
  return vec2(dot(e, right), dot(e, near) / vHang.z) / vPlace.z + vHang.xy;
}
// Coverage around a place of the word; what lies beside it on the sheet belongs to other words.
float ink(vec2 q, float lod) {
  vec2 inner = clamp(q, vec2(1.), vWord.zw - 1.), d = (q - inner) * exp2(-lod - 1.);
  return textureLod(uSource, (vWord.xy + inner) / vec2(textureSize(uSource, 0)), lod).r * exp(-dot(d, d));
}

void main() {
  vec2 ndc = gl_FragCoord.xy * uSize.zw * 2. - 1.;
  vec3 ro = uEye.xyz, rd = normalize(uRayZ.xyz + ndc.x * uRayX.xyz + ndc.y * uRayY.xyz);
  if (rd.y > -.002) discard;
  float t = -ro.y / rd.y;
  for (int k = 0; k < 3; k++) t = mix(t, (floorAt(ro.xz + rd.xz * t) - ro.y) / rd.y, .85);
  vec2 P = ro.xz + rd.xz * t, flat_ = rd.xz / -rd.y;
  vec2 q = within(P);
  float night = smoothstep(.12, .6, uMood.x), alpha = vHang.w;
  // the word is minified most towards the reader; taken alone that would blur its uprights
  float pixel = uMisc.x * t / vPlace.z, lod = max(log2(pixel * mix(1., 1. / max(-rd.y * vHang.z, .2), .45)), 0.);

  // How far behind the cutting edge this is: white-hot, orange, a dull red, and only then does the light well up from below.
  float along = q.x / vWord.z, lag = vCut.x - along;
  float cut = smoothstep(0., .006, lag), hot = exp(-max(lag, 0.) / .10) * cut;
  vec3 embers = vec3(1., .16 + .62 * hot * hot, .02 + .60 * hot * hot * hot * hot) * hot * hot * 9.;
  float risen = smoothstep(.42, .06, hot);

  // ---- the groove: through its mouth one sees the lit bottom, or else the wall on the far side
  float mouth = ink(q, lod) * cut;
  float bottom = ink(within(P + flat_ * 2.4 * vPlace.z), lod + .3);
  float flow = .86 + .14 * sin(TIME * .9 - along * 7. + vCut.y * 9.);
  vec3 ice = vec3(.62, .84, 1.);
  vec3 light = ice * (.55 + 2.0 * bottom) * flow * risen + embers * (.45 + .55 * bottom);
  // in a bright room a groove is first of all a shadow
  vec3 shade = mix(vec3(.13, .145, .17), vec3(.030, .036, .050), bottom);
  vec3 groove = mix(shade + light * .012 + embers * .6, light, night);

  // ---- its light on the floor beside it, and standing over it in the dust
  float spill = (ink(q, 3.) * .42 + ink(q, 4.4) * .58) * cut;
  float shaft = 0.;
  float j = dither(gl_FragCoord.xy);
  const int STEPS = 9;
  for (int k = 0; k < STEPS; k++) {
    float h = ${SHAFT} * (float(k) + j) / float(STEPS), s = h / ${SHAFT};
    shaft += ink(within(P - flat_ * h), lod + .6 + 2.6 * s) * sq(1. - s);
  }
  shaft *= cut / float(STEPS);
  vec3 glow = (vec3(.20, .44, .86) * flow * risen + vec3(1., .30, .06) * hot * 3.) * (spill * .26 + shaft * .36);
  // the edge of light that is cutting: a hair of it on the bare floor, a spark wherever it meets a stroke
  float edge = (along - vCut.x) * vWord.z * vPlace.z, high = abs(q.y - vHang.y) / vHang.y;
  float at_ = smoothstep(1.04, .99, vCut.x) * smoothstep(0., .03, vCut.x);
  float hair = exp(-abs(edge) / max(.0028, uMisc.x * t * .7)) * exp(-sq(high) * sq(high) * 3.);
  float met = ink(vec2(vCut.x * vWord.z, q.y), 1.6);
  glow += at_ * (vec3(1., .34, .08) * hair * .5 + vec3(1., .62, .30) * met * (exp(-abs(edge) / .008) * 5. + exp(-abs(edge) / .035) * .5) * (.6 + .8 * vnoise(TIME * 31. + vCut.y * 50.)));
  glow *= mix(.14, 1., night);

  float open = mouth * mix(.88, 1., night) * alpha;
  vec3 air = squash(glow * alpha);
  oColor = vec4(squash(max(groove, 0.)) * open + air * (1. - open), open + (1. - open) * max3(air));
}
`
