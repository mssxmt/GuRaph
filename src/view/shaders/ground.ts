import { COMMON, HISTORY, HISTORY_RATE, LAMPS, WALLS, WAVE_SPEED, float } from './common.ts'
import { SKIRT, TIP } from '../layout.ts'
import { PULSE } from './probe.ts'
import { SKY } from './sky.ts'

export const SCREEN_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.;
  gl_Position = vec4(vUv * 2. - 1., 1., 1.);
}
`

/** The floor sinks under every vessel, and the sound travels outwards in it as waves. */
export const WELLS = /* glsl */ `
uniform sampler2D uHistory;
// level, low, mid, high of vessel i as they left it when the wave now at distance r set out
vec4 heard(int i, float r) {
  float back = min(r / ${float(WAVE_SPEED)} * ${float(HISTORY_RATE)}, ${float(HISTORY - 4)});
  return textureLod(uHistory, vec2((uMisc.y - back) / ${float(HISTORY)}, (V3[i].y + .5) / float(MAXV)), 0.);
}
float wellAt(int i, float r) {
  float s = .55 * V2[i].x + .22;
  vec4 h = heard(i, r);
  float bowl = 1. / (1. + sq(r / s));
  return V5[i].z * (.17 * bowl * sqrt(bowl) * (1. + .8 * h.x) + (.030 * h.y + .012 * h.z) * exp(-r * .22) * smoothstep(0., .8, r));
}
// A membrane pulled up by a fingertip: a round top, then a skirt that runs out into the floor.
const float TIP = ${float(TIP)}, SKIRT = ${float(SKIRT)};
float moundAt(float r) { return uMound.z * exp(-max(r - TIP * .8, 0.) / SKIRT); }
// only the skirt: the steep part is a mesh of its own (mound.ts)
float skirtAt(float r) { return .10 * (1. - exp(-moundAt(r) / .10)); }
float floorAt(vec2 p) {
  float y = 0.;
  for (int i = 0; i < COUNT; i++) y -= wellAt(i, length(p - V5[i].xy));
  if (uMound.z > 0.) y += skirtAt(length(p - uMound.xy));
  return y;
}
`

/** Half the width of the square the shape of the floor is worked out over once per frame, and its texels: one for every sample of the waves. */
const SPAN = 15.6
export const SWELL_SIZE = 768
export const SWELL_FRAG = /* glsl */ `
${COMMON}
${WELLS}
in vec2 vUv;
out vec4 oColor;
void main() {
  const float e = .02;
  vec2 p = (vUv - .5) * ${float(2 * SPAN)}, slope = vec2(0);
  float y = 0.;
  for (int i = 0; i < COUNT; i++) {
    vec2 d = p - V5[i].xy;
    float r = max(length(d), 1e-3), deep = wellAt(i, r);
    y -= deep;
    slope -= (wellAt(i, r + e) - deep) / e * d / r;
  }
  if (uMound.z > 0.) {
    vec2 d = p - uMound.xy;
    float r = max(length(d), 1e-3), high = skirtAt(r);
    y += high;
    slope += (skirtAt(r + e) - high) / e * d / r;
  }
  // A scan lifts the floor as it runs along under it.
  for (int k = 0; k < SCANS; k++) {
    vec2 d = p - S0[k].xy;
    float r = max(length(d), 1e-3), x = (r - S0[k].z) / .15, high = .042 * S0[k].w * exp(-x * x) * smoothstep(0., .5, S0[k].z);
    y += high;
    slope -= 2. * x / .15 * high * d / r;
  }
  oColor = vec4(y, slope, 1.);
}
`

/** The lines ruled into the floor. */
export const LEVELS = /* glsl */ `
// Distance to the wheels, melted together: its level lines run around every vessel and join between them.
void contour(vec2 p, out float d, out vec2 g) {
  const float K = 1.7;
  float s = exp(-K * (length(p) + 2.5)) + 1e-30;
  g = p / max(length(p), 1e-3) * s;
  for (int i = 0; i < COUNT; i++) {
    vec2 e = p - V5[i].xy;
    float l = max(length(e), 1e-3);
    float w = exp(-K * (l - V2[i].x)) * V5[i].z;
    s += w;
    g += w * e / l;
  }
  // Ground that is being scooped up gathers the lines around itself like the wheel it is going to have.
  if (uMound.z > 0.) {
    vec2 e = p - uMound.xy;
    float l = max(length(e), 1e-3);
    float w = exp(-K * (l - 1.25 * smoothstep(0., .7, uMound.z) + .9 * smoothstep(.5, 0., uMound.z)));
    s += w;
    g += w * e / l;
  }
  d = -log(s) / K;
  g /= s;
}

// One family of cuts. x: how much of the pixel is cut, y: slope of its side.
vec2 cuts(float d, float spacing, float width, float fw) {
  float off = d - floor(d / spacing + .5) * spacing;
  float w = sqrt(width * width + fw * fw * .3);
  float c = exp(-off * off / (w * w)) * width / w;
  float fade = 1. - smoothstep(.28, .75, fw / spacing);
  return vec2(c, -off / w * c * 1.6) * fade;
}

// A slope narrower than the pixels must not steer a reflection, or the mirror image breaks up into scan lines.
float steady(float fw, float width) { return 1. - smoothstep(.8, 2.4, fw / width); }
`

export const GROUND_FRAG = /* glsl */ `
${COMMON}
${WALLS}
${LAMPS}
${SKY}
${WELLS}
${LEVELS}
${PULSE}
uniform sampler2D uMirrorImage;
uniform sampler2D uSwell;
uniform sampler2D uFire;
in vec2 vUv;
out vec4 oColor;
// Height of the floor and its slopes.
vec3 swellAt(vec2 p) { return textureLod(uSwell, p / ${float(2 * SPAN)} + .5, 0.).xyz; }
const vec3 KEY = vec3(-.735, .655, .175); // raking from the side of the comb, so that relief reads as relief

float vesselSdf(int i, vec3 p) {
  float H = V0[i].z, y = p.y - V3[i].z;
  vec2 w = wallAt(i, y / H);
  float slope = w.y / H;
  float dr = (length(p.xz - axisAt(i, clamp(y / H, 0., 1.))) - w.x - .015) / sqrt(1. + slope * slope);
  float dy = max(-y, y - H);
  return dy > 0. ? length(vec2(max(dr, 0.), dy)) : dr;
}

// The panel overhead is wide, so shadows start crisp at the foot and dissolve with height.
float keyShadow(vec3 p) {
  float near = 1e3;
  for (int i = 0; i < COUNT; i++) near = min(near, length(p.xz - V0[i].xy) - V4[i].w);
  if (uMound.z > .1) near = min(near, length(p.xz - uMound.xy));
  if (near > 4.) return 1.;
  float res = 1., t = .03;
  for (int k = 0; k < 20; k++) {
    vec3 q = p + KEY * t;
    float d = 1e3;
    for (int j = 0; j < COUNT; j++) d = min(d, vesselSdf(j, q) + (1. - V5[j].z) * 3.);
    if (uMound.z > .1) d = min(d, q.y > uMound.z ? 9. : (length(q.xz - uMound.xy) - TIP - SKIRT * log(uMound.z / max(q.y, .02))) * .6 + .04);
    res = min(res, .5 + .5 * d / (t * .21 + .012));
    if (res < .01 || q.y > 3.6) break;
    t += clamp(d * .85, .045, .42);
  }
  res = clamp(res, 0., 1.);
  return res * res * (3. - 2. * res);
}

float occlusion(vec3 p, vec3 n) {
  float open = 1.;
  for (int i = 0; i < COUNT; i++) {
    for (int k = 0; k < 2; k++) {
      float v = k == 0 ? .12 : .48;
      float R = wallAt(i, v).x * (k == 0 ? .8 : .95);
      vec3 d = vec3(V0[i].x, V3[i].z + v * V0[i].z + (k == 0 ? R * .55 : 0.), V0[i].y) - p;
      float l2 = dot(d, d);
      open *= 1. - V5[i].z * clamp(max(dot(n, d), 0.) / sqrt(l2) * R * R / l2, 0., 1.) * (k == 0 ? .72 : .5);
    }
    // the gap under the foot: without it a vessel has no weight
    float foot = wallAt(i, 0.).x;
    open *= 1. - .62 * V5[i].z * smoothstep(foot + .16, foot - .10, length(p.xz - axisAt(i, 0.)));
  }
  return open;
}

// Light of walls that glow by themselves.
vec3 hearth(vec3 p, vec3 n) {
  vec3 sum = vec3(0);
  for (int i = 0; i < COUNT; i++) {
    float heat = V1[i].w;
    if (heat < .43) continue;
    float R = V4[i].w;
    vec3 d = vec3(V0[i].x, V3[i].w, V0[i].y) - p;
    float l2 = max(dot(d, d), R * R);
    sum += ember(heat * .85) * scorch(heat) * V5[i].z * max(dot(n, d), 0.) / sqrt(l2) * R * R / l2;
  }
  return sum;
}

// Light of the scans: a sharp edge with a graduation behind it, and every cut it has just crossed still holds some of it.
float probing(vec2 p, vec2 look, float pixel, float grazing, float cut) {
  float sum = 0.;
  for (int k = 0; k < SCANS; k++) {
    vec2 e = p - S0[k].xy;
    float r = max(length(e), 1e-3), turn = atan(e.x, e.y) / TAU + .5, power = S0[k].w;
    vec2 dir = e / r;
    float along = abs(dot(dir, look)), across = abs(dir.x * look.y - dir.y * look.x);
    float fr = pixel * (along / grazing + across), ft = pixel * (across / grazing + along);
    if (S0[k].z <= 0.) {
      // being wound up: an arc closes around the finger, or around the foot of the vessel it is on
      float R = max(.17, -S0[k].z) - .05 * power;
      sum += scratch(r - R, .0035, fr) * (.22 + 2.4 * step(turn, power)) + scratch(r - R * .45, .002, fr) * .5 * power + scratch(r, .007, fr) * 2.;
      continue;
    }
    float behind = S0[k].z - r;
    if (behind < -.1 || behind > 5.) continue;
    float a = turn * 72., tick = scratch((fract(a + .5) - .5) / 72. * TAU * r, .0022, ft), deep = mix(.045, .11, step(abs(fract(a / 6. + .5) - .5) * 6., .5));
    float tail = behind > 0. ? exp(-behind / .85) : 0.;
    sum += power * (scratch(behind, .0055, fr) * 3. + tick * step(0., behind) * step(behind, deep) * .9 * smoothstep(.25, .9, r) + tail * (cut * 1.5 + .010));
  }
  return sum;
}

vec3 ground(vec3 ro, vec3 rd) {
  float t = -ro.y / rd.y;
  for (int k = 0; k < 4; k++) t = mix(t, (swellAt(ro.xz + rd.xz * t).x - ro.y) / rd.y, .8);
  vec3 P = ro + rd * t;
  vec3 V = -rd;
  float pixel = uMisc.x * t;
  float day = uMood.y, black = uMood.z, wet = uRoom.x;

  vec2 dip = swellAt(P.xz).yz;

  float d; vec2 g;
  contour(P.xz, d, g);
  float gl = length(g);
  vec2 b = g / max(gl, 1e-3);
  vec2 look = normalize(rd.xz + 1e-5);
  float along = abs(dot(g, look)), across = abs(g.x * look.y - g.y * look.x);
  float fw = pixel * (along / max(-rd.y, .03) + across);
  vec2 fine = cuts(d, BEAT_UNITS / 8., .0042, fw);
  vec2 beat = cuts(d, BEAT_UNITS, .0075, fw);
  vec2 micro = cuts(d, BEAT_UNITS / 64., .0011, fw);
  float cut = clamp(fine.x * .62 + beat.x + micro.x * .35, 0., 1.);
  float side = fine.y * .7 + beat.y + micro.y * .4;
  float farFade = exp(-sq(max(length(P.xz) - 6., 0.) / 9.));
  float tilt = (fine.y * .7 * steady(fw, .0042) + beat.y * steady(fw, .0075) + micro.y * .4 * steady(fw, .0011)) * farFade;
  cut *= farFade; side *= farFade;

  vec3 N0 = normalize(vec3(-dip.x, 1., -dip.y));
  vec3 B = normalize(vec3(b.x, dot(dip, b), b.y));
  vec3 Tn = cross(N0, B);
  vec3 N = normalize(N0 + B * side * .55);
  float nv = clamp(dot(N0, V), .02, 1.);

  // Around the middle of a wheel the cuts turn so fast that their fans of light would meet in a solid cone.
  float turn = 9.;
  for (int i = 0; i < COUNT; i++) turn = min(turn, length(P.xz - V5[i].xy) / V2[i].x + (1. - V5[i].z) * 9.);
  float fan = smoothstep(.25, .95, turn);

  float shadow = 1., open = 1.;
  if (day > .003) { shadow = keyShadow(P); open = occlusion(P, N0); }

  // ---- white satin composite under the lamps of the room
  vec3 color = vec3(0);
  if (day > .003) {
    vec3 albedo = mix(vec3(.735, .755, .775), vec3(.030, .032, .036), black);
    float key = clamp(dot(N, KEY), 0., 1.) * shadow;
    vec3 E = vec3(.78, .825, .87) * mix(.10, 1., open * open) * .62 + vec3(1., .985, .95) * key * .66;
    E *= mix(vec3(1), vec3(.62, .80, 1.12), uMood.x);
    color = albedo * E * (1. - cut * .36);
    // each cut is a tiny mirror tilted across the line, so highlights smear into fans as on a record
    vec3 spec = vec3(0);
    float sum = 0.;
    for (int k = -4; k <= 4; k++) {
      float a = float(k) * .093 * (.25 + .75 * fan);
      float w = exp(-a * a * 13.);
      vec3 R = reflect(-V, normalize(N + B * a));
      R.y = max(R.y, .02);
      spec += studio(P, normalize(R), .15) * w;
      sum += w;
    }
    spec /= sum;
    float F = .035 + .42 * pow(1. - nv, 4.);
    color = mix(color, spec * mix(.45, 1., open) * mix(.75, 1., shadow), F);
    color *= day;
  }

  // ---- what the stars inside the vessels throw onto it
  vec3 lit = vec3(0), streak = vec3(0);
  for (int i = 0; i < COUNT; i++) {
    if (V1[i].z < .004) continue;
    vec3 l; float dist;
    vec3 c = coreLight(i, P, pixel / sqrt(max(-rd.y, .05)), l, dist) / (.42 + dist * dist * .24);
    // the faint veils belong to the gas; on the floor they would only lie as grey fog over the sharp light
    if (max3(c) < mix(1e-4, .02, step(.999, black))) continue;
    c *= shaded(i, P);
    c *= mix(1., smoothstep(.02, .50, max3(c)), black);
    lit += c * max(dot(N, l), 0.);
    vec3 h = normalize(l + V);
    float ht = dot(h, Tn), hn = max(dot(h, N0), .05), hb = dot(h, B);
    float lobe = exp(-ht * ht / (.0045 * hn * hn) - hb * hb / (.10 * hn * hn));
    streak += c * lobe * (.30 * fan * fan + 2.2 * cut * (.3 + .7 * fan));
  }
  for (int k = 0; k < EMBERS; k++) {
    vec3 l = E0[k].xyz - P;
    float q = dot(l, l);
    if (q > 9.) continue;
    l /= sqrt(q);
    vec3 c = EMBER_LIGHT * E0[k].w * (1. - q / 9.) / (q + .006);
    lit += c * (max(dot(N, l), 0.) * .8 + .04);
    vec3 h = normalize(l + V);
    float ht = dot(h, Tn), hn = max(dot(h, N0), .05), hb = dot(h, B);
    streak += c * exp(-ht * ht / (.0060 * hn * hn) - hb * hb / (.16 * hn * hn)) * (.20 * fan + 1.7 * cut);
  }
  float albedo = mix(.74, .16, black);
  // At night bright light is for the lines to carry. Spread over the floor between them it became an orange carpet, on which nothing could be read.
  vec3 plain = lit / (1. + max3(lit) * 8. * black);
  color += plain * albedo * 1.35 + lit * cut * mix(-.15, .55, black) + streak * mix(.25, 1.25, black);
  color += hearth(P, N) * (albedo + cut * .5 * black);
  if (SCANS > 0) {
    float w = probing(P.xz, look, pixel, max(-rd.y, .03), cut);
    color = mix(color, vec3(.045, .085, .13), min(w * .45, .85) * day) + PULSE * w * .55 * uMood.x;
  }
  // the level lines of the wells never go quite dark
  color += vec3(.024, .035, .054) * cut * black * (.35 + .9 * exp(-max(d, 0.) * .42));

  // ---- the far sun rakes over the cuts: every line that faces it lights up along its curve
  if (uMood.w > .2) {
    float s0 = 1.;
    for (int j = 0; j < COUNT; j++) s0 *= sunned(j, P);
    vec3 h = normalize(SUN + V);
    float ht = dot(h, Tn), hn = max(dot(h, N0), .05), hb = dot(h, B);
    float lobe = exp(-ht * ht / (.012 * hn * hn) - hb * hb / (.22 * hn * hn));
    color += vec3(1., .97, .92) * (lobe * (.012 * fan + .85 * cut) + .012 * max(side, 0.)) * s0 * SUNLIGHT * mix(.35, .55, black);
  }

  // ---- mirror
  // a well mirrored at full depth would throw the bright horizon under its vessel
  vec3 bent = normalize(mix(vec3(0., 1., 0.), N0, .4) + B * tilt * .55) - vec3(0., 1., 0.);
  vec2 shift = vec2(dot(bent, normalize(uRayX.xyz)), dot(bent, normalize(uRayY.xyz)));
  float gloss = mix(.35 * wet, .55 + .45 * wet, black);
  float blur = mix(4.6, 0., gloss) * smoothstep(0., mix(.02, .30, black), nv);
  vec2 at = gl_FragCoord.xy * uSize.zw + shift * mix(.06, .16, black);
  vec3 image = vec3(0);
  float reach = exp2(blur) * 1.6 * uSize.w;
  for (int k = -2; k <= 2; k++) image += textureLod(uMirrorImage, at + vec2(0., float(k) * reach), blur).rgb * (3. - abs(float(k)));
  image /= 9.;
  // Grey gas in a black mirror is only fog, and a vessel cut out of it lay on the floor like a slab. Far away the haze may stay.
  float murk = luma(image);
  image *= mix(1., murk / (murk + .12), black * smoothstep(.035, .11, nv));
  float F = mix(.03 + .10 * wet, .085 + .12 * wet, black) + mix(.35, .84, black) * pow(1. - nv, mix(5., 3.2, black));
  color = mix(color, image, clamp(F, 0., 1.) * mix(.55, 1., black));

  // ---- the wheel: rings around the vessel in the undisturbed plane, floating over the sunken floor
  float tr = -ro.y / rd.y;
  vec3 Q = ro + rd * tr;
  for (int i = 0; i < COUNT; i++) {
    vec2 q = Q.xz - V5[i].xy;
    float r = length(q), W = V2[i].x;
    if (r > W + .16) continue;
    float inner = wallAt(i, 0.).x + .10;
    if (r < inner - .05) continue;
    float px = uMisc.x * tr / sqrt(max(-rd.y, .05));
    float a = atan(q.x, q.y) / TAU;
    float u = columnAt(a, .5, 0., V1[i].x), beats = V2[i].y;
    float grain = vnoise(r * 34. + V3[i].y * 9.) * .5 + vnoise(r * 97.) * .32 * smoothstep(.02, .004, px) + vnoise(r * 260.) * .22 * smoothstep(.007, .0015, px);
    float x = (r - inner) / (W - inner);
    float disc = smoothstep(0., .06, x) * smoothstep(1., .93, x) * smoothstep(.34, .72, grain) * mix(.30, .62, smoothstep(.35, 1., x));
    float gap = smoothstep(.012, .03, abs(x - .62));
    disc *= gap;
    float edge = exp(-sq((r - W) / max(.0030, px * .6))) * min(1., .0030 / (px * .6));
    float qb = u * beats, fromBeat = abs(fract(qb + .5) - .5) / beats * TAU * r;
    float fromSixteenth = abs(fract(qb * 4. + .5) - .5) / (beats * 4.) * TAU * r;
    float tickW = max(.004, px * .6);
    float tick = exp(-sq(fromBeat / tickW)) * step(W + .042, r) * step(r, W + .085)
      + .55 * exp(-sq(fromSixteenth / (tickW * .8))) * step(W + .042, r) * step(r, W + .060);
    float first = step(.5, 1. - min(floor(qb + .5), beats - floor(qb + .5)));
    float size = .0165 + .0085 * first;
    float moon = smoothstep(size + px * .7, size - px * .7, length(vec2(fromBeat, r - W)));
    float wake = exp(-fract(qb) * 3.4) * exp(-sq((r - W) / max(.006, px)));
    float alpha = V5[i].z;
    vec3 l; float dist;
    vec3 c = V1[i].z > .004 ? coreLight(i, vec3(Q.x, 0., Q.z), px, l, dist) / (.42 + dist * dist * .24) : vec3(0);
    vec3 e = vec3(.80, .835, .87) * mix(.35, 1., open) * .7 * day + vec3(.5) * shadow * day;
    vec3 ringColor = mix(vec3(.93, .95, .97), vec3(.55, .56, .58), black) * e + c * .8
      + vec3(.030, .034, .042) * black * (.3 + V1[i].z) * (1.2 - .7 * x);
    float held = V8[i].y;
    if (held > .003) {
      // the ring can be taken by its outer part, so that is where it shows
      float outer = held * smoothstep(.35, .98, x);
      vec3 s = sheen(350. + 1000. * x * x + 160. * sin(TAU * u * 2. - TIME));
      ringColor = ringColor * mix(vec3(1), .35 + 1.1 * s, outer) + s * outer * black * (.07 + .10 * V1[i].z);
      disc = max(disc, smoothstep(1., .97, x) * .62 * outer);
    }
    color = mix(color, ringColor * (.75 + .5 * grain), disc * alpha * mix(.85, .75, black));
    vec3 ink = mix(vec3(.16, .175, .20) * (day + .02), vec3(.30, .34, .41) * (.25 + .9 * V1[i].z + 1.6 * held), smoothstep(.15, .7, uMood.x));
    float hit = struck(i, a) * V1[i].z;
    color = mix(color, ink, clamp(edge * .9 + tick * .85, 0., 1.) * alpha);
    color += vec3(.75, .85, 1.) * wake * alpha * (.10 + .55 * hit) * smoothstep(.1, .8, uMood.x) * V1[i].z;
    color = mix(color, ink * mix(.6, 1.9 + 5. * hit, smoothstep(.2, .8, uMood.x)), moon * alpha);
  }

  // The white room swallows its floor with distance. At night the air is only a skin over the edge of the disc: haze that
  // grows with the distance from the eye put a grey-brown plane behind the vessels as soon as one stepped back.
  float air = mix(1. - exp(-pow(length(P.xz - ro.xz) / 17., 4.4)), sq(smoothstep(SKY_R - 3., SKY_R, length(P.xz))), smoothstep(.12, .6, uMood.w));
  vec4 wall = veil(vec3(P.x, 0., P.z) / SKY_R);
  color = mix(color, wall.rgb, air * wall.a);
  return color;
}

void main() {
  // Not from gl_FragCoord: the mirror image has half the size, and showed only the lower left quarter of its sky that way.
  vec2 ndc = vUv * 2. - 1.;
  vec3 rd = normalize(uRayZ.xyz + ndc.x * uRayX.xyz + ndc.y * uRayY.xyz);
  vec3 color;
#ifdef MIRROR
  rd.y = max(rd.y, .0);
  // Its flames fill only a corner of their texture (view.ts).
  color = heavens(uEye.xyz, normalize(rd), 1.6, 1., textureLod(uFire, min(vUv * .5, .5 - .5 / vec2(textureSize(uFire, 0))), 0.).rgb);
  // Overhead the lines of light are wide; blurred on the floor in front of us they were pale planks.
  color *= 1. - .88 * uMood.z * smoothstep(.17, .40, rd.y);
  // A second horizon as bright as the first left no dark ground for the vessels to stand out against.
  color /= 1. + max3(color) * 2.2 * uMood.z;
  oColor = vec4(max(color, 0.), 1.);
#else
  vec3 ro = uEye.xyz;
  float edge = rd.y > -.002 ? 1. : smoothstep(SKY_R - .9, SKY_R, length(ro.xz - rd.xz * ro.y / rd.y));
  color = vec3(0);
  if (edge < 1.) color += ground(ro, rd) * (1. - edge);
  if (edge > 0.) color += heavens(ro, rd, 1., 1., textureLod(uFire, vUv, 0.).rgb) * edge;
  oColor = vec4(squash(max(color, 0.)), 1.);
#endif
}
`
