/**
 * The wall as it looks to an eye that has gone inside: a cave of the stuff the vessel is made of, lit by the star that
 * hangs in it, with the score cut through the wall as windows. Seen from outside the inner wall is only what shows in the
 * mouth, and there an even glow does; spread over the whole picture that glow was a fog in one colour with the score lost in it.
 * Needs COMMON, WALLS, LAMPS, SKY, SKIN, STAR, MATTER, HEAT, PROBE and thicknessAt().
 */
export const WITHIN = /* glsl */ `
uniform float uWithin; // 1 when the eye is inside this vessel, 0 outside, in between while it passes the wall

struct Place {
  vec3 P;    // on the inner side of the wall
  vec3 N;    // towards the axis
  vec3 tu, tv;
  vec3 V;    // to the eye
  vec2 uv;   // turns and heights; on the floor, which has neither, distances measured by the same rule
  vec3 m;    // in the clay
  vec3 room; // daylight that has found its way in
  float v, turn, r, slope, away, pixel;
};

// Middle of the nearest of the cells that divide a wall, as seen from x, in cells; z: a number of its own.
vec3 cellAt(vec2 x, float around) {
  vec2 n = floor(x), f = x - n, to = vec2(0);
  float best = 8., id = 0.;
  for (int k = 0; k < 9; k++) {
    vec2 o = vec2(k % 3 - 1, k / 3 - 1), c = n + o;
    c.x = mod(c.x, around);
    vec2 d = o + .16 + .68 * hash22(c + 5.) - f;
    float q = dot(d, d);
    if (q < best) { best = q; to = d; id = hash12(c + 31.); }
  }
  return vec3(to, id);
}
// The same where the cells are hollows left by a hammer: over the ridge between two of them one passes into the other.
vec3 hollowAt(vec2 x, float around) {
  vec2 n = floor(x), f = x - n;
  vec4 sum = vec4(0);
  for (int k = 0; k < 9; k++) {
    vec2 o = vec2(k % 3 - 1, k / 3 - 1), c = n + o;
    c.x = mod(c.x, around);
    vec2 d = o + .16 + .68 * hash22(c + 5.) - f;
    sum += vec4(d, hash12(c + 31.), 1.) * exp(-13. * dot(d, d));
  }
  return sum.xyz / max(sum.w, 1e-6);
}

// How much of the light of the star falls at this height: all of it on its own level, little at the foot and under the lip.
float falling(int i, float v, float r) {
  float rise = (v - CORE_V) * V0[i].z / r;
  return pow(1. + rise * rise, -2.2);
}

// How far a line of sight slides along the wall on its way through one unit of it, in turns and heights.
vec2 sliding(Place p) {
  float nv = max(dot(p.N, p.V), .02);
  vec3 slide = (-p.V + p.N * nv) / max(nv, .30);
  return vec2(dot(slide, p.tu) / (TAU * p.r), dot(slide, p.tv) / p.slope);
}

// The bare wall. star: its light, asleep or awake. a: how much of what lies behind the wall still comes through.
vec4 walled(int i, Place p, vec3 core, vec3 star, float hot, float seed) {
  int stuff = int(V3[i].x + .5);
  float H = V0[i].z, layer = V3[i].y, glow = V1[i].z, night = uMood.x, day = uMood.y;
  vec3 toStar = core - p.P;
  float dw = length(toStar);
  vec3 L = toStar / dw, N = p.N, V = p.V, R = reflect(-V, N);
  float nv = clamp(dot(N, V), .02, 1.), nl = max(dot(N, L), 0.), fall = falling(i, p.v, p.r);
  // A star that boils does not light its cave evenly: what falls on the wall wanders over it like light under water.
  float dapple = smoothstep(.27, .72, texture(uGas, L * .36 + vec3(TIME * .017, seed, -TIME * .012)).r);
  vec3 lamp = star * fall * (.30 + 1.35 * dapple) / (p.r * p.r + .15);
  // the same directions as they stand in the clay, which turns
  float by = (p.turn - p.uv.x) * TAU;
  vec3 into = normalize(mix(-V, -N, .40)), dm = vec3(into.x * cos(by) - into.z * sin(by), into.y, into.x * sin(by) + into.z * cos(by));
  vec2 par = sliding(p);

  // ---- where the line of sight ends if it is thrown back: on the far wall, or in the sky through the mouth
  float wide = 2. * p.r * max(dot(R, N), .15) / max(dot(R.xz, R.xz), .05), high = p.v + R.y * wide / H;
  vec3 overhead = vec3(.05, .075, .15) * night + vec3(.9, .95, 1.) * day;

  vec3 skin = vec3(0);
  float keep = 0.;
  if (stuff == 1) {
    // Crystal with cloud in it, and veils where it once cracked and healed, at two depths: they slide over each other as
    // one moves. Drawn as the borders between them they were a net of cells; each is a plane that shines at one end and fades to the other.
    vec4 cloud = texture(uGas, (p.m + dm * .10) * .62), wisp = texture(uGas, (p.m + dm * .30) * 1.7 + (cloud.gbr - .5) * .2);
    float dense = smoothstep(.30, .72, cloud.r * .62 + wisp.r * .38), around = floor(TAU * V4[i].w / .46 + .5), tall = H / .46;
    vec3 stone = mix(vec3(.14, .48, .86), vec3(.30, .76, .94), smoothstep(.34, .66, cloud.b * .7 + wisp.b * .3)), deep = pow(stone, vec3(.70 + 2.9 * dense));
    vec2 bend = (textureLod(uGas, (p.m + dm * .10) * .62, 3.).rb - .5) * 1.6; // coarse: with all of the noise in them the edges were torn like paper
    vec3 c0 = cellAt(vec2((p.uv.x + par.x * .03) * around, (p.uv.y + par.y * .03) * tall) + bend, around);
    vec3 c1 = cellAt(vec2((p.uv.x + par.x * .17) * around * 2., (p.uv.y + par.y * .17) * tall * 1.7) + bend * 1.6, around * 2.);
    vec2 d0 = vec2(cos(c0.z * 40.), sin(c0.z * 40.)), d1 = vec2(cos(c1.z * 40.), sin(c1.z * 40.));
    float v0 = sq(smoothstep(-.62, .62, dot(c0.xy, d0))) * smoothstep(.25, .6, c0.z), v1 = sq(smoothstep(-.62, .62, dot(c1.xy, d1)));
    vec3 n0 = normalize(N + (p.tu * d0.x + p.tv * d0.y) * (.12 + .5 * c0.z)), n1 = normalize(N + (p.tu * d1.x + p.tv * d1.y) * (.2 + .7 * c1.z));
    float g0 = pow(max(dot(reflect(-V, n0), L), 0.), 40.), g1 = pow(max(dot(reflect(-V, n1), L), 0.), 18.);
    skin = deep * lamp * (.014 + .075 * nl) * (.40 + 1.1 * v1) * (.75 + .9 * v0);
    skin += lamp * (vec3(.70, .94, 1.) * g0 * .22 * v0 + sqrt(deep) * g1 * .16 * v1);
    // light that has gone in close to the star comes out all around it
    skin += pow(vec3(.20, .58, .88), vec3(1. + 1.6 * dense)) * star * .13 * exp(-sq(length(cross(L, V)) * dw / .30));
    skin += vec3(.66, .92, 1.) * lamp * pow(wisp.g, 7.) * .10;
    skin += vec3(.0020, .0054, .0080) * night * (.15 + 1.7 * wisp.r * wisp.r + .9 * v1 * wisp.r) + p.room * .5 + pow(vec3(.42, .78, .97), vec3(.9 + 1.7 * dense)) * (.6 + .5 * v1) * .30 * day;
  } else if (stuff == 2) {
    // Beaten metal: every blow of the hammer left a hollow, and in every hollow hangs a small star.
    vec4 rust = texture(uGas, p.m * .8);
    float dull = smoothstep(.42, .68, rust.r * .6 + texture(uGas, p.m * 3.1).b * .4), around = floor(TAU * V4[i].w / .15 + .5);
    vec3 cell = hollowAt(vec2(p.uv.x * around, p.uv.y * H / .13) + (textureLod(uGas, p.m * .8, 3.).rb - .5) * .9, around);
    vec3 dent = normalize(N + (p.tu * cell.x + p.tv * cell.y) * .62), back = reflect(-V, dent);
    float at = p.v + back.y * wide / H, sky = smoothstep(.86, 1.30, at);
    float aim = max(dot(back, L), 0.), size = STAR_R / dw;
    float image = smoothstep(cos(size * 1.5), cos(size * .6), aim), halo = pow(aim, mix(70., 12., dull));
    vec3 metal = vec3(.92, .56, .39), far = metal * star * falling(i, clamp(at, 0., 1.), p.r) * (.4 + .8 * dapple) * .075 * (1. - sky) + overhead * mix(.45, 1., day) * sky;
    skin = metal * mix(1., .26, dull) * (far * (.6 + .6 * cell.z) + lamp * (image * 1.5 + halo * .30 + .010 * nl));
    skin += metal * p.room * .5;
  } else if (stuff == 3) {
    // A black mirror bent into a hall: what one sees in it is the other side of the score, and the star again.
    vec3 gone = across(i, p.P + N * .004, R);
    if (gone.z > .5) {
      vec3 P2 = p.P + R * gone.x, off = P2 - core;
      vec2 axis = axisAt(i, gone.y);
      float turn2 = atan(P2.x - axis.x, P2.z - axis.y) / TAU, cut;
      skin += printFrom(vec2(columnAt(turn2, gone.y, V0[i].w, V1[i].x), gone.y), layer, star * 1.15 / (dot(off, off) + .02) * (.55 + 2.1 * struck(i, turn2)), glow, p.pixel * 2. / (TAU * p.r / COLS), cut) * .9;
      skin += vec3(.30, .16, .62) * star * falling(i, gone.y, p.r) * .010;
    }
    float tc = dot(toStar, R);
    vec3 miss = R * tc - toStar, right = normalize(uRayX.xyz), up = normalize(uRayY.xyz);
    vec4 disc = tc > 0. ? starFace(vec2(dot(miss, right), dot(miss, up)) / STAR_R, glow, V1[i].w, seed, V2[i].w) : vec4(0);
    skin += disc.rgb * .20;
    skin *= mix(vec3(.35, .28, .43), vec3(1.), pow(1. - nv, 4.));
    // even in a black mirror the sky stays a sky: evenly lit, the mouth was seen a second time as an empty band
    vec4 cloud = texture(uGas, R * .62 + .17);
    vec3 nebula = mix(vec3(.008, .019, .021), vec3(.017, .013, .025), smoothstep(.32, .68, cloud.b)) * (.06 + 1.7 * sq(smoothstep(.34, .80, cloud.r)) + 3.4 * pow(cloud.g, 6.));
    skin += (nebula * night + vec3(.24, .21, .30) * day) * smoothstep(.94, 1.06, high);
    // where it is thin enough for light to get in, flow lines of violet
    skin += vec3(.20, .09, .46) * lamp * (.006 + .13 * pow(texture(uGas, p.m * vec3(1.2, 3.4, 1.2)).g, 6.)) + vec3(.004, .003, .008) * night + p.room * .25;
  } else {
    // No wall at all: skins of smoke hang around the star one inside the other, and each drifts at its own pace. They are
    // shells and not steps along the line of sight, which would need dozens of them to draw anything as thin as this.
    vec3 squat = vec3(1., .62, 1.), e = (uEye.xyz - core) * squat, d = -V * squat;
    float dd = dot(d, d), ed = dot(e, d), ee = dot(e, e), veil = 0.;
    vec4 warp = texture(uGas, normalize(e + d * p.away) * .31 + vec3(seed, TIME * .006, 0.));
    vec3 lit = vec3(0);
    for (int k = 0; k < 4; k++) {
      float rho = p.r * (.36 + .22 * float(k)) * (.78 + .44 * warp[k]), h = ed * ed - dd * (ee - rho * rho), pace = TIME * (.021 - .009 * float(k)) + float(k) * 2.1;
      if (h <= 0.) continue;
      // where a line of sight only grazes a shell it must not show, or it is a bag with an outline
      float half_ = sqrt(h) / dd, open = smoothstep(.10, .95, half_ * sqrt(dd) / rho);
      for (int side = -1; side <= 1; side += 2) {
        float t = -ed / dd + float(side) * half_;
        if (t < .03 || t > p.away) continue;
        vec3 q = e + d * t;
        q.xz = mat2(cos(pace), sin(pace), -sin(pace), cos(pace)) * q.xz;
        vec4 n = texture(uGas, q * vec3(.74, 1.9, .74) / (.6 + .4 * rho) + (warp.gbr - .5) * .34 + seed + float(k) * .37);
        float thread = (pow(clamp(n.g * 1.06, 0., 1.), 6.) * 1.5 + .24 * smoothstep(.48, .82, n.r)) * open * smoothstep(.03, .30, t) * smoothstep(0., .20, p.away - t);
        lit += thread * (star * .020 * exp(-1.0 * float(k)) / (rho * rho + .03) + star * .018 + vec3(.010, .015, .030) * night + vec3(.20, .22, .26) * day);
        veil += thread;
      }
    }
    float tc = dot(toStar, V), off = max(length(toStar - V * tc), .06), fog = (atan((p.away - tc) / off) + atan(tc / off)) / off;
    vec3 blue = mix(vec3(.30, .50, 1.), vec3(1., .92, .82), exp(-off * 3.2));
    skin = blue * (lit + star * fog * .0050) + vec3(.002, .003, .006) * night + p.room * .45;
    if (hot > .001) skin += flames(-toStar, V, 0., p.away, seed, 4) * star * hot * .34;
    keep = .62 * exp(-veil * 1.6);
  }

  if (hot > .001 && stuff != 4) {
    Fire fire = kindled(i, p.m, vec2(p.uv.x, p.v), p.r, mix(.45, 1., nv), p.pixel, -.10);
    skin *= 1. - .80 * fire.crust;
    skin += fire.light * .55;
  }
  return vec4(skin, keep);
}

// The score, and the lip. whole: how much of it is there while the eye is still on its way in.
void scored(int i, Place p, vec3 core, vec3 star, float hot, float seed, float whole, inout vec3 skin, inout float keep) {
  int stuff = int(V3[i].x + .5);
  float H = V0[i].z, layer = V3[i].y, glow = V1[i].z, night = uMood.x, day = uMood.y;
  vec3 L = normalize(core - p.P), N = p.N, V = p.V;
  float nv = clamp(dot(N, V), .02, 1.), fall = falling(i, p.v, p.r), px = p.pixel / max(nv, .2);
  bool flying = abs(V1[i].y) > 6.; // a wheel that fast touches the comb everywhere at once
  float hit = struck(i, p.turn) * (flying ? .25 : 1.);

  // the marks glow into the wall around them, as far as it lets light travel
  vec3 spill = textureLod(uLamp, vec3(p.uv.x + .5 / COLS, p.uv.y, layer), 3.2).rgb;
  skin += spill * star * fall * whole * (stuff == 1 ? vec3(.07, .15, .23) : stuff == 4 ? vec3(.10) : stuff == 0 ? vec3(.012) : vec3(.030));

  // ---- the lines of the scale run around like those of a stave, brightest where the comb reads
  vec3 tooth = toothAt(p.uv.y, layer);
  float foot = max(px, length(vec2(dFdx(vG.y), dFdy(vG.y))) * p.slope), thin = max(foot * .7, .0011), reading = exp(-sq((fract(p.turn - COMB_ANGLE + .5) - .5) / .022));
  float stave = exp(-sq((p.uv.y - tooth.r) * p.slope / thin)) * min(1., .0020 / thin) * mix(.40, 1., tooth.g) * smoothstep(2.5, 7., tooth.b * p.slope / foot);
  skin += (vec3(.55, .72, 1.) * night * .020 + star * .050 * fall) * stave * (1. + 6. * reading) * (1. - .7 * hot) * whole;
  skin *= 1. - .5 * stave * day * whole;

  // ---- and the marks are windows: a clear pane at the far end of a cut as deep as the wall
  Skin s = skinAt(p.uv, layer, max(SOFT, px * 1.1 / vec2(TAU * p.r / COLS, H / ROWS)));
  float total = s.a.x + s.a.y + s.a.z + s.a.w + s.b.x + s.b.y, cover = smoothstep(.02, .24, total) * whole, sum = max(total, 1e-3);
  if (cover > .002) {
    vec4 wa = s.a / sum;
    vec2 wb = s.b / sum, par = sliding(p);
    float thick = clamp(s.h / RELIEF_CLAY, 0., 1.3);
    vec4 grain = texture(uGas, vec3(p.uv.x * 5. * TAU * p.r, p.uv.y * 7. * H, layer * .3) + par.xyx * .3);
    // smoke has no edge to be cut
    cover *= mix(1., smoothstep(.25, .75, grain.r * .5 + thick * .45) * .75, wb.x);
    float pane = mix(smoothstep(.004, .022, thicknessAt(p.uv + par * .050, layer)), 1., wb.x), reveal = cover * (1. - pane);
    vec3 clay = LIGHT[0] * .80 * wa.x + LIGHT[1] * wa.y + LIGHT[2] * 1.15 * wa.z + LIGHT[3] * wa.w + LIGHT[4] * .75 * wb.x + LIGHT[5] * 1.7 * wb.y;
    vec3 q = s.slope.x * p.tu / (TAU * p.r) + s.slope.y * p.tv / p.slope, Nm = normalize(N - q);
    float lean = min(length(q), 2.), glint = pow(max(dot(reflect(-V, Nm), L), 0.), 90.) * (1. - wb.x), rim = smoothstep(.35, 1.3, lean) * (1. - wb.x);
    // Close to the star or far from it, it has to be legible: here the light may not fall off as it does on the wall.
    vec3 lit = star * (.26 + .46 * fall) * (.42 + 2.2 * hit) + clay * (.045 + .075 * fall) * (.45 + 1.1 * grain.r) * night * (1. - glow);
    float frost = dot(wa, vec4(.45, 1., 1., .8)) + dot(wb, vec2(.8, .9));
    vec3 glass = clay * lit * (frost * (.42 + .95 * thick * thick + .7 * pow(grain.g, 4.)) + .40 * rim) + mix(clay, vec3(1.), .6) * lit * sq(sq(min(thick, 1.))) * .22;
    glass += clay * (vec3(.03, .045, .08) * night + vec3(.85) * day);
    vec3 side = clay * (lit * .15 + vec3(.30) * day) + skin * .5;
    vec3 mark = mix(side, glass, pane) + mix(clay, vec3(1.), .5) * (star * fall * glint * 1.4 + lit * rim * .22);
    if (hot > .001) {
      float ridge = sq(nv) * smoothstep(.3, .95, thick), flow = 1.;
      if (flying) {
        flow = threads(p.turn, p.uv.y * 2.3, seed, px / H * 2.3);
        ridge = clamp(ridge * (.30 + .70 * flow), 0., 1.2);
        mark *= .25 + .55 * flow;
      }
      vec3 fired = mix(vec3(1., .22, .03) * .5, vec3(1., .78, .46) * 2.0, ridge * ridge) * (stuff == 5 ? vec3(.28, .52, 1.6) : vec3(1)) * (.40 + .7 * hit) * flow * glow;
      mark = mix(mark, mark * .4 + fired, hot * .8 * (1. - .85 * wb.x));
    }
    skin = mix(skin, mark, cover);
    keep *= 1. - cover * (stuff == 0 || stuff > 3 ? mix(.55, .92, frost) : 1.);
  }
  if (s.gold > .002) {
    // leaf laid into the crack, never quite flat
    vec4 foil = texture(uGas, vec3(p.uv.x * TAU * p.r * 4., p.uv.y * H * 4., layer * .2));
    vec3 back = reflect(-V, normalize(N + (p.tu * (foil.r - .5) + p.tv * (foil.b - .5)) * 1.7));
    float bright = pow(max(dot(back, L), 0.), 7.);
    vec3 leaf = vec3(1., .56, .17) * (star * (.05 + .62 * fall * bright + .5 * hit) + night * (.022 + .07 * smoothstep(-.2, .9, back.y) + .05 * pow(foil.g, 4.)) + vec3(.55) * day * (.4 + .6 * bright));
    skin = mix(skin, mix(leaf, leaf * .5 + vec3(1., .45, .10) * star * .8, hot * glow), s.gold * whole);
    keep *= 1. - s.gold * whole;
  }

  // ---- the lip against the sky: the light that ran up inside the wall leaves there, over a dark band
  float edge = (1. - p.uv.y) * p.slope, shut = stuff == 0 || stuff == 5 ? .25 : 1.;
  skin *= 1. - .75 * smoothstep(.16, .03, edge) * whole * shut;
  skin += mix(vec3(.85, .93, 1.), clamp(LIGHT[stuff] * 1.1, 0., 1.), .55) * (star + vec3(.03, .04, .06) * night) * (.10 + .8 * exp(-sq(edge / max(.011, px * 1.2)))) * smoothstep(.030, .0, edge) * .8 * whole * shut;
}
`
