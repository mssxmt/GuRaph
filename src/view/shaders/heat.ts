/** How wide a plate of crust is, in world units. */
const PLATE = 0.3

/**
 * What heat does to a wall. The hotter it gets, the more of it burns black, and the more that crust breaks: hairline cracks
 * at first, gaps with the melt in them, and where the star is close only a few plates still adrift on it. The first
 * version let the whole wall glow evenly instead, and every hot vessel turned into the same orange flower pot.
 * Needs COMMON, WALLS and uGas.
 */
export const HEAT = /* glsl */ `
struct Fire {
  vec3 light;   // what the wall gives off here
  float crust;  // how much of it is burnt black
  float warmth; // 0 cold … about 1.2
};

// Light of something this hot: nothing, a dull red, orange, and a white that is still warm.
vec3 incandescent(float warmth) {
  float t = smoothstep(.34, 1.22, warmth), t2 = t * t, white = t2 * t2 * t2 * t2;
  return vec3(1., .035 + .24 * t2 + .40 * white, .003 + .022 * t2 + .32 * white) * (.10 * t + 1.35 * t2 * t + 1.6 * white);
}

vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }

// x: place on the wall in plates; around: how many of them close the circle.
// Distance to the middle of the nearest gap, in plates, and a number that is the same all over one of them.
vec2 plates(vec2 x, float around) {
  vec2 n = floor(x), f = x - n, at = vec2(0);
  float best = 8., id = 0.;
  vec2 to[9];
  for (int k = 0; k < 9; k++) {
    vec2 o = vec2(k % 3 - 1, k / 3 - 1), c = n + o;
    c.x = mod(c.x, around);
    to[k] = o + .1 + .8 * hash22(c) - f;
    float d = dot(to[k], to[k]);
    if (d < best) { best = d; at = to[k]; id = hash12(c + 17.); }
  }
  float gap = 8.;
  for (int k = 0; k < 9; k++) {
    vec2 e = to[k] - at;
    if (dot(e, e) > 1e-4) gap = min(gap, dot(.5 * (at + to[k]), normalize(e)));
  }
  return vec2(gap, id);
}

// m: place in the clay. nv: how squarely it is looked at. bias: how much hotter than its height alone would make it.
Fire kindled(int i, vec3 m, vec2 uv, float R, float nv, float pixel, float bias) {
  int clay = int(V3[i].x + .5);
  float heat = V1[i].w, hot = smoothstep(.34, .60, heat), H = V0[i].z;
  if (hot < .001) return Fire(vec3(0), 0., 0.);
  bool blue = clay == 5; // indigo burns blue, and is torn by arcs instead of breaking into plates
  vec4 slow = texture(uGas, m * .50 - vec3(0., TIME * .010, 0.)), quick = texture(uGas, m * 1.9 + (slow.gbr - .5) * .30 - vec3(0., TIME * .024, 0.));
  float rise = (uv.y - CORE_V) * H / max(R, .3), near = 1. / (1. + 1.6 * rise * rise);
  float T = heat * (.45 + .62 * near) + (slow.r - .5) * .42 + .12 * V2[i].w + bias;
  float around = floor(TAU * V4[i].w / (blue ? .19 : ${PLATE}) + .5), cell = TAU * R / around;
  vec2 p = plates(vec2(uv.x * around, uv.y * H / (blue ? .19 : ${PLATE})) + (slow.gb - .5) * .9 + (quick.gb - .5) * (blue ? .45 : .16), around);
  float d = p.x * cell, w = cell * .5 * pow(smoothstep(.36, 1.12, T), 3.) * (.35 + 1.3 * quick.r) * (blue ? .22 : 1.) + .0012 * hot, wide = max(w, pixel * .8);
  float bare = (1. - smoothstep(wide * .55, wide * 1.3, d)) * min(1., w / wide);
  // cells of rising melt, as on the sun, hottest where they come up
  float granule = smoothstep(.34, .78, quick.a * .45 + texture(uGas, m * 6.1 + (quick.gbr - .5) * .2 - vec3(0., TIME * .04, 0.)).a * .60);
  // a glowing ball is darker towards its edge, where one only sees its cooler outside
  float limb = mix(.16, 1., nv);
  vec3 light = incandescent((T + .06 + (granule - .60) * .62) * mix(.86, 1., limb) - .20 * smoothstep(0., 1., d / max(w, 1e-4))) * bare;
  light += vec3(1., .10, .010) * exp(-max(d - w, 0.) / (.008 + .045 * T * T)) * smoothstep(.36, 1., T) * .42 * (1. - bare);
  if (blue) {
    light = mix(light.bgr * vec3(1.1, .9, 1.), light, .10);
    // discharges run along the cracks, never through all of them at once
    float run = texture(uGas, m * .7 + vec3(TIME * .11, TIME * .07, 0.)).b + .16 * (texture(uGas, vec3(TIME * 1.7, uv.y * .5, .2)).r - .5);
    float spark = smoothstep(.52, .66, run) * (1. - smoothstep(wide * .4, wide * 1.6, d));
    light += (vec3(.60, .74, 1.) * 2.6 * spark + vec3(.10, .16, 1.) * .55 * smoothstep(.46, .66, run) * exp(-d / .016)) * (.35 + 1.4 * V2[i].w) * V1[i].z;
  }
  return Fire(light * limb * hot, hot * (1. - bare), T);
}

// Rings that fly round are threads of light, each faster than the next. Evenly lit they were tubes of rubber. px: a pixel, in heights.
float threads(float turn, float v, float seed, float px) {
  vec2 fine = vec2(9., 23.), lod = max(log2(px * fine * 128.), 0.);
  float slow = textureLod(uGas, vec3(turn * 2. - TIME * .8, v * fine.x, seed + TIME * .13), lod.x).g, fast = textureLod(uGas, vec3(turn * 3. - TIME * 1.9, v * fine.y, seed - TIME * .21), lod.y).b;
  return .14 + 2.1 * smoothstep(.30, .80, slow * .5 + fast * .5);
}

// Fire in a space one can look into: threads of it that rise from the star and go out further up.
// p, d: line of sight, from the star; it runs through the vessel from near to far.
vec3 flames(vec3 p, vec3 d, float near, float far, float seed, int steps) {
  vec3 sum = vec3(0);
  float step_ = (far - near) / float(steps);
  vec4 drift[2];
  for (int k = 0; k < 2; k++) drift[k] = texture(uGas, (p + d * mix(near, far, .25 + .5 * float(k))) * .62 + vec3(seed, -TIME * .045, seed));
  for (int k = 0; k < steps; k++) {
    vec3 q = p + d * (near + (float(k) + .5) * step_);
    float r = length(q * vec3(1., .62, 1.));
    vec4 a = mix(drift[0], drift[1], (float(k) + .5) / float(steps)), b = texture(uGas, q * vec3(2.4, 1.5, 2.4) + (a.gbr - .5) * .35 - vec3(0., TIME * .11, 0.));
    float thread = pow(clamp(a.g * .45 + b.g * .62, 0., 1.), 6.) * 3.2 + .10 * smoothstep(.4, .8, a.r);
    sum += mix(vec3(1., .66, .30), vec3(.95, .09, .016), smoothstep(.05, .85, r)) * thread * exp(-r * 1.5) / (.05 + r * r);
  }
  return sum * step_;
}
`
