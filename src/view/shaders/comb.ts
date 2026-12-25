import { COMMON } from './common.ts'

/** Posts and the collars that mark their teeth: small instanced cylinders. */
export const POST_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec3 aShape;    // cos, sin, 0..1 up
layout(location = 1) in vec4 aPlace;    // base x, y, z, radius
layout(location = 2) in vec4 aTint;     // rgb, height
layout(location = 3) in float aKind;    // 0 post, 1 collar
out vec3 vP;
out vec3 vN;
flat out vec4 vTint;
flat out float vKind;
out float vUp;
void main() {
  vP = aPlace.xyz + vec3(aShape.x * aPlace.w, aShape.z * aTint.w, aShape.y * aPlace.w);
  vN = vec3(aShape.x, 0., aShape.y);
  vTint = aTint;
  vKind = aKind;
  vUp = aShape.z;
  gl_Position = uViewProj * vec4(vP, 1.);
}
`

export const POST_FRAG = /* glsl */ `
${COMMON}
in vec3 vP;
in vec3 vN;
flat in vec4 vTint;
flat in float vKind;
in float vUp;
out vec4 oColor;
void main() {
  vec3 N = normalize(vN), V = normalize(uEye.xyz - vP);
  vec3 R = reflect(-V, N);
  float day = uMood.y;
  float f = .06 + .9 * pow(1. - max(dot(N, V), 0.), 5.);
  // anodised titanium: a dark body with one long highlight on the side of the panel
  float band = smoothstep(.55, .97, dot(R, normalize(vec3(-.62, .28, .55)))) * 1.5 + smoothstep(.93, .99, dot(R, normalize(vec3(.8, .1, .3)))) * .9;
  vec3 body = vKind < .5 ? vec3(.105, .112, .125) : vec3(.42, .44, .47);
  vec3 c = body * (.45 + .5 * max(dot(N, vec3(-.55, .5, .5)), 0.)) * day + (band * .55 + f * .6) * day * vec3(.92, .96, 1.);
  c += vec3(.010, .012, .016) * (1. - day) + vec3(.05, .06, .075) * f * (1. - day);
  if (vKind > .5) c += vTint.rgb;
  else if (vTint.r > 0.) {
    vec3 s = sheen(320. + 1300. * vUp + 140. * sin(TIME * 1.6));
    c = mix(c, s * mix(.55 * day, .30, uMood.x) + c * .4, vTint.r);
  }
  oColor = vec4(squash(c), 1.);
}
`

/** Lines of light drawn over the finished picture: needles and arcs. Widths are in the world but never thinner than a pixel. */
export const LINE_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec4 aFrom;   // xyz, width
layout(location = 1) in vec4 aTo;     // xyz, how far behind a wall; 0 for the line itself, which walls hide
layout(location = 2) in vec4 aColor;  // rgb radiance, opacity
layout(location = 3) in vec2 aFade;   // brightness at both ends
out vec3 vAt;      // across, past the first end, short of the second end; in widths, or in distances to the wall
flat out vec4 vColor;
flat out vec2 vFade;
flat out float vThin;
flat out float vThrown;
void main() {
  vec4 a = uViewProj * vec4(aFrom.xyz, 1.), b = uViewProj * vec4(aTo.xyz, 1.);
  // Behind the eye the division below mirrors a point to the wrong side of the picture, so the line is cut first.
  if (max(a.w, b.w) < NEAR) { gl_Position = vec4(2., 2., 2., 1.); return; }
  if (a.w < NEAR) a = mix(a, b, (NEAR - a.w) / (b.w - a.w));
  if (b.w < NEAR) b = mix(b, a, (NEAR - b.w) / (a.w - b.w));
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 sa = a.xy / a.w * uSize.xy, sb = b.xy / b.w * uSize.xy;
  vec2 dir = sb - sa;
  float len = length(dir);
  dir = len > 1e-3 ? dir / len : vec2(1., 0.);
  vec4 p = mix(a, b, k.x);
  bool thrown = aTo.w > 0.;
  float pixels = (thrown ? aTo.w : aFrom.w) / (uMisc.x * p.w);
  float unit = max(pixels, .85);
  vThin = min(1., pixels / .85);
  vec2 reach = unit * (thrown ? vec2(4.) : vec2(3.2, .35));
  float across = reach.x * (k.y * 2. - 1.);
  p.xy += (vec2(-dir.y, dir.x) * across + dir * (k.x * 2. - 1.) * reach.y) * 2. * uSize.zw * p.w;
  float along = mix(-reach.y, len + reach.y, k.x);
  vAt = vec3(across, along, len - along) / unit;
  vColor = aColor;
  vFade = aFade;
  vThrown = thrown ? 1. : 0.;
  gl_Position = p;
}
`

export const LINE_FRAG = /* glsl */ `
${COMMON}
uniform highp sampler2D uDepth;
in vec3 vAt;
flat in vec4 vColor;
flat in vec2 vFade;
flat in float vThin;
flat in float vThrown;
out vec4 oColor;
void main() {
  float hidden = step(texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r + 1e-6, gl_FragCoord.z);
  if (hidden != vThrown) discard;
  float k;
  if (vThrown > .5) {
    // What a glowing segment throws on a diffusing wall, in closed form: a sharp ridge with long tails. The pieces of a
    // polyline add up without beads, which no profile taken from the distance to the segment alone would do.
    float d = 1. + vAt.x * vAt.x;
    float past = max(0., -min(vAt.y, vAt.z));
    k = .5 * (vAt.y / sqrt(vAt.y * vAt.y + d) + vAt.z / sqrt(vAt.z * vAt.z + d)) / d
      * sq(max(0., 1. - (d - 1. + past * past) / 16.)) * vThin;
  } else {
    k = exp(-vAt.x * vAt.x * 1.4) * mix(vThin, 1., .25);
  }
  k *= mix(vFade.x, vFade.y, clamp(vAt.y / (vAt.y + vAt.z), 0., 1.));
  oColor = vec4(vColor.rgb * k, vColor.a * k);
}
`

/** Round lights: sparks where a needle meets glass, and the star inside each vessel. */
export const GLOW_VERT = /* glsl */ `
${COMMON}
layout(location = 0) in vec4 aPlace;  // xyz, radius
layout(location = 1) in vec4 aColor;  // rgb, kind: 0 spark, 1 star
layout(location = 2) in vec4 aMore;   // heat, seed, level, through
out vec2 vAt;
flat out vec4 vColor;
flat out vec4 vMore;
void main() {
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vec3 right = normalize(uRayX.xyz), up = normalize(uRayY.xyz);
  vec3 p = aPlace.xyz + (right * k.x + up * k.y) * aPlace.w;
  vAt = k;
  vColor = aColor;
  vMore = aMore;
  gl_Position = uViewProj * vec4(p, 1.);
}
`

export const GLOW_FRAG = /* glsl */ `
${COMMON}
uniform highp sampler2D uDepth;
uniform sampler3D uGas;
in vec2 vAt;
flat in vec4 vColor;
flat in vec4 vMore;
out vec4 oColor;
void main() {
  float r = length(vAt);
  if (r > 1.) discard;
  // A spark sits on the wall, so its flat quad always cuts through it; a plain depth test would show that cut as an edge.
  // It may also shine through the thin rim of the silhouette, or most needles would strike without a visible spark.
  float sunk = reachOf(gl_FragCoord.z) - reachOf(texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r);
  float open = mix(1., vMore.w, vColor.a < .5 ? smoothstep(.05, .34, sunk) : smoothstep(.004, .07, sunk));
  vec3 c;
  if (vColor.a < .5) {
    c = vColor.rgb * (exp(-r * r * 90.) * 9. + exp(-r * r * 14.) * .8 + .035 / (r * r * 12. + .12) * sq(1. - r));
  } else {
    // photosphere at a third of the quad, corona beyond it
    float heat = vMore.x, level = vMore.z;
    const float R = .30;
    float s = r / R;
    vec3 hot = mix(vec3(1., .93, .82), vec3(1., .74, .46), heat);
    float a = atan(vAt.y, vAt.x) / TAU;
    vec3 streaks = texture(uGas, vec3(a * 2., vMore.y, TIME * .021 - r * .16)).rga;
    float flames = pow(streaks.y, 3.) * 1.5 + .45;
    c = hot * .55 * exp(-(s - 1.) * mix(2.6, 1.7, heat)) * flames * step(1., s) * sq(1. - r) * (1. + level * 1.5);
    float lick = smoothstep(.62 - heat * .3, .95, streaks.x + .25 * heat) * exp(-(s - 1.) * 2.2) * heat;
    c += vec3(1., .22, .05) * lick * 5. * step(.97, s) * (1. - r);
    if (s < 1.02) {
      float z = sqrt(max(1. - s * s, 0.));
      vec3 n = vec3(vAt / R, z);
      vec4 cell = texture(uGas, n * .34 + vec3(0., TIME * .010, vMore.y));
      vec4 fine = texture(uGas, n * 1.3 + (cell.gbr - .5) * .22 + vec3(TIME * .013, 0., vMore.y));
      // granules: bright where plasma rises, ember-coloured lanes where it sinks; the limb is cooler as on the sun
      float granule = smoothstep(.36, .80, cell.a * .42 + fine.a * .62);
      float lanes = pow(clamp(fine.g * 1.1, 0., 1.), 4.);
      float limb = pow(z, .5);
      vec3 face = mix(hot * vec3(1., .44, .16) * .9, hot * 3.4, granule * (.35 + .65 * limb)) * (.30 + .70 * limb);
      face += hot * lanes * 2.2 * limb + hot * level * 1.6;
      c = mix(c, face, smoothstep(1.02, .97, s));
    }
    c *= vColor.rgb;
  }
  oColor = vec4(c * open, 0.);
}
`
