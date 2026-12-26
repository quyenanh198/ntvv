// The light of the farm, written for the graphics card. All positions are pixels of the painting (1586 x 992), and
// `height` is how far a point stands above the ground. asset/scene/bake.js explains what each picture holds.
export const SIZE = [1586, 992];

const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray;
const vec2 SIZE = vec2(${SIZE[0]}., ${SIZE[1]}.);
uniform float uTime, uDepth;       // seconds; how much height shifts things away from the middle of the screen
uniform vec2 uSun, uCam, uView;    // where shadows point; middle and size of the visible part
uniform vec4 uShade;               // the part of the ground the shadow picture covers: x, y, width, height
uniform sampler2D uRelief, uShadow;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.; a *= .5; } return s; }
float gust(vec2 p) { return .35 + .65 * smoothstep(.3, .75, fbm(p * .0045 - vec2(uTime * .16, uTime * .05))); }
vec2 wind(vec2 p) { float g = gust(p); return g * vec2(sin(uTime * 1.5 + p.x * .021 + p.y * .013) * 3.4 + sin(uTime * 4.3 + p.x * .11 + p.y * .07) * .9 + 1.6 * g, sin(uTime * 2.1 + p.x * .05) * .7 + sin(uTime * 5.1 + p.y * .12) * .4); }
float cloud(vec2 p) { return smoothstep(.50, .70, fbm(p * vec2(.0021, .0030) - vec2(uTime * .022, uTime * .009) + 4.)); }
vec2 shade(vec2 p) { return texture(uShadow, (p - uShade.xy) / uShade.zw).rg; }
vec3 daylight(float dark) { return mix(vec3(1.10, 1.06, .95), vec3(.56, .64, .72), dark); }
bool outside(vec2 p) { return p.x < 0. || p.y < 0. || p.x > SIZE.x || p.y > SIZE.y; }
float ended(vec2 p) { vec2 inside = min(p, SIZE - p); return 1. - smoothstep(4., 46., min(inside.x, inside.y) + 26. * (noise(p * .035) - .5)); } // 1 where the painting has given way to the meadow
`;

// A full-screen pass. FLIP: the screen counts y upward, the painting downward.
const fullScreen = (flip) => `#version 300 es
in vec2 aCorner; out vec2 vAt; void main() { vAt = vec2(aCorner.x, ${flip ? '1. - aCorner.y' : 'aCorner.y'}); gl_Position = vec4(aCorner * 2. - 1., 0., 1.); }`;

// Shadow: from a point on the ground walk toward the sun and see whether something of that height stands in the way.
const SHADOW = `${COMMON}in vec2 vAt; out vec4 color;
vec4 at(vec2 q) { vec4 a = texture(uRelief, q / SIZE); return vec4(a.r * 255., a.g, 0., a.b * 255.); }
void main() {
  vec2 p = uShade.xy + vAt * uShade.zw; color = vec4(0., 0., 0., 1.);
  if (outside(p)) return;
  vec4 a = at(p); float low = a.r > 0. ? a.r + min(a.a * .62 + 5., 60.) : 0., jitter = hash(p + 3.), hit = 0., leafy = 0.;
  vec2 ground = p + vec2(0., a.r), w = wind(ground);
  for (int i = 0; i < 46; i++) {
    float h = low + 2. + (float(i) + jitter) * (1.3 + float(i) * .062); vec2 q = ground - uSun * h - vec2(0., h);
    if (q.y < 0. || h > 200.) break;
    if (q.x < 0. || q.x > SIZE.x) continue;
    q -= w * at(q).g; vec4 b = at(q); if (b.r < 1.) continue;
    float n = 1. - smoothstep(b.a * .42, b.a * .62 + 2.5, abs(b.r - h));
    if (n > hit) { hit = n; leafy = step(.05, b.g); }
    if (hit > .98) break;
  }
  color.rg = vec2(hit * (1. - ended(p)), leafy);
}`;

const BLUR = `${COMMON}in vec2 vAt; out vec4 color; uniform vec2 uStep;
void main() {
  vec2 p = uShade.xy + vAt * uShade.zw, sum = vec2(0.); float weight = 0., here = texture(uRelief, p / SIZE).r;
  for (int i = -4; i <= 4; i++) {
    vec2 q = p + uStep * float(i); float k = exp(-float(i * i) / 9.) * (abs(texture(uRelief, q / SIZE).r - here) < .09 ? 1. : .06);
    sum += shade(q) * k; weight += k;
  }
  color = vec4(sum / weight, 0., 1.);
}`;

const MAIN = `${COMMON}in vec2 vAt; out vec4 color;
uniform sampler2D uArt, uGround, uWater, uFlow, uMasks, uStream, uNear, uGrass;
uniform vec4 uGrassAt; // where in the painting the plain meadow is
const int LAMPS = LAMP_COUNT; const vec3 LAMP[LAMPS] = vec3[](LAMP_LIST);
vec3 crisp(sampler2D t, vec2 p) { // Catmull-Rom in five reads: stays sharp when the camera is close
  vec2 c = floor(p - .5) + .5, f = p - c, a = f * (-.5 + f * (1. - .5 * f)), b = 1. + f * f * (-2.5 + 1.5 * f), e = f * (.5 + f * (2. - 1.5 * f)), g = f * f * (-.5 + .5 * f), m = b + e, n = (c - 1.) / SIZE, d = (c + e / m) / SIZE, r = (c + 2.) / SIZE;
  vec4 s = vec4(texture(t, vec2(d.x, n.y)).rgb, 1.) * m.x * a.y + vec4(texture(t, vec2(n.x, d.y)).rgb, 1.) * a.x * m.y + vec4(texture(t, d).rgb, 1.) * m.x * m.y + vec4(texture(t, vec2(r.x, d.y)).rgb, 1.) * g.x * m.y + vec4(texture(t, vec2(d.x, r.y)).rgb, 1.) * m.x * g.y;
  return max(s.rgb / s.a, 0.);
}
float lum(vec3 c) { return dot(c, vec3(.3, .59, .11)); }
// What shows where an object has moved aside: the painting beyond its edge, or else plain ground.
vec3 behind(vec2 s, vec2 away) {
  float z = texture(uRelief, s / SIZE).r * 255.;
  if (z < .5 || texture(uMasks, s / SIZE).r < .3 || length(away) * z < 1.2) return texture(uArt, s / SIZE).rgb;
  vec2 d = -normalize(away + vec2(.0001, 0.));
  for (int i = 1; i < 26; i++) { vec2 r = s + d * float(i) * 1.1; if (abs(texture(uRelief, r / SIZE).r * 255. - z) > 9. + float(i)) return texture(uArt, (r + d * 2.) / SIZE).rgb; }
  return texture(uGround, s / SIZE).rgb;
}
vec2 streamAt(ivec2 i) { vec3 c = texelFetch(uStream, clamp(i, ivec2(0), textureSize(uStream, 0) - 1), 0).rgb * 255.; return vec2((c.r * 256. + c.g) / 8., (c.b - 128.) * 3.); }
vec2 stream(vec2 p) { vec2 q = p / 2. - .5, f = fract(q); ivec2 i = ivec2(floor(q)); return mix(mix(streamAt(i), streamAt(i + ivec2(1, 0)), f.x), mix(streamAt(i + ivec2(0, 1)), streamAt(i + 1), f.x), f.y); }
vec3 water(vec2 p, out float shine) {
  vec4 flow = texture(uFlow, p / SIZE); vec2 dir = (flow.rg * 255. - 128.) / 120., sk = stream(p);
  float wide = flow.b, edge = 1. - smoothstep(.45, .98, wide), depth = texture(uMasks, p / SIZE).b * 255., speed = length(dir);
  float phase = uTime * .34, a = fract(phase), b = fract(phase + .5); vec2 np = vec2(sk.x * .045 - uTime * speed * 1.9, sk.y * .14);
  float n1 = fbm(np) - .47, n2 = fbm(np * 2.3 + 9. + uTime * .15) - .47; bool pond = p.y > 652.;
  vec2 rip = pond ? vec2(noise(p * .06 + uTime * .5) - .5, noise(p * vec2(.05, .13) - uTime * vec2(.2, .55)) - .5) : vec2(n1, n2), bend = rip * 7. * smoothstep(.25, .8, wide);
  vec3 c = mix(texture(uWater, (p + bend - dir * 30. * (b - .5)) / SIZE).rgb, texture(uWater, (p + bend - dir * 30. * (a - .5)) / SIZE).rgb, 1. - abs(2. * a - 1.));
  c = min(c, vec3(.36, .82, .86));
  vec2 m = vec2(p.x + rip.x * 16., p.y - 2. * depth - 3. + rip.y * 10.); // the bank mirrored in the surface
  if (m.y > 0.) c = mix(c, texture(uArt, clamp(m / SIZE, 0., 1.)).rgb * vec3(.62, .86, .9), (.5 * exp(-depth * .035) + .1) * smoothstep(.3, .9, wide));
  c *= mix(.62, 1., smoothstep(0., 13., depth));
  float net = abs(noise(p * .075 + rip * 3. + uTime * .22) - noise(p * .075 + 31. - uTime * .19)); c += vec3(.09, .17, .15) * pow(1. - min(net * 3.2, 1.), 3.) * smoothstep(.4, 1., wide); // light on the bottom
  shine = pond ? smoothstep(.3, .46, rip.x + rip.y) * .6 : smoothstep(.14, .3, n1 + n2 * .5) * .5; c += vec3(.5, .66, .66) * shine * .3;
  float foam = edge * smoothstep(.42, .7, noise(vec2(sk.x * .16 - uTime * speed * 3., sk.y * .3)) + edge * .25); c = mix(c, vec3(.9, 1., .98), foam * .6 * min(1., speed * 1.6));
  float rd = length((p - vec2(86., 662.)) * vec2(1., 1.9)), ring = sin(rd * .3 - uTime * 5.) * exp(-rd * .016) * step(655., p.y); c += ring * vec3(.13, .17, .17); shine += max(0., ring) * .4;
  vec2 cell = floor(p / 7.), in7 = fract(p / 7.) - .5 - (vec2(hash(cell), hash(cell + 9.)) - .5) * .6;
  float glint = pow(max(0., sin(uTime * (1.2 + hash(cell + 3.) * 2.) + hash(cell) * 40.)), 14.) * step(.72, hash(cell + 5.)) * exp(-dot(in7, in7 * vec2(1., 5.)) * 60.) * smoothstep(.7, 1., wide); c += vec3(1., .98, .88) * glint; shine += glint * .6;
  float fall = smoothstep(598., 613., p.y + 4. * sin(p.x * .4)) * (1. - smoothstep(648., 664., p.y + 5. * sin(p.x * .7 + uTime * 3.))) * step(56., p.x) * step(p.x, 112.);
  if (fall > 0.) {
    float s = fbm(vec2(p.x * .34, p.y * .035 - uTime * 2.1)), t = fbm(vec2(p.x * .8 + 5., p.y * .07 - uTime * 3.2));
    vec3 f = mix(vec3(.14, .56, .65), vec3(.88, .99, 1.), smoothstep(.3, .66, s * .65 + t * .45 + (p.y - 630.) * .004)); f = mix(f, vec3(.1, .5, .6), (1. - smoothstep(58., 64., p.x)) * .6);
    c = mix(c, f, fall); shine = mix(shine, .25, fall);
  }
  return c;
}
// Beyond the painting: its meadow goes on, and so does the lane that leaves through the gate.
vec3 meadow(vec2 p) {
  float k = noise(p * .011) * 6., i = floor(k), f = fract(k); vec2 q = p / uGrassAt.zw; // two readings with changing offsets hide the repeat
  vec3 a = texture(uGrass, q + sin(vec2(3., 7.) * i)).rgb, b = texture(uGrass, q + sin(vec2(3., 7.) * (i + 1.))).rgb;
  vec3 c = mix(a, b, smoothstep(.2, .8, f - .1 * (lum(a) - lum(b)))) * (.94 + .12 * fbm(p * .004 + 3.));
  float lane = smoothstep(9., -9., abs(p.x - 783.) - 84. + 14. * (noise(vec2(p.x * .03, p.y * .05)) - .5)) * step(900., p.y);
  if (lane > 0.) { float y = mod(p.y - 930., 100.); c = mix(c, texture(uArt, vec2(p.x, 930. + (y < 50. ? y : 100. - y)) / SIZE).rgb, lane); }
  return c;
}
void main() {
  vec2 s = uCam + (vAt - .5) * uView, away = (s - uCam) * uDepth, q = s; float h = 0., cover = 0., shine = 0., wet = 0.; vec3 c; bool up = false;
  float land = ended(s);
  if (land < 1.) {
    vec2 w = wind(s); float tallest = texture(uNear, s / SIZE).r * 255.;
    if (uDepth == 0.) { q = s - w * texture(uRelief, s / SIZE).g; h = texture(uRelief, q / SIZE).r * 255.; up = h > .5; cover = 1.; if (!up) q = s; }
    else if (tallest > .5) for (float k = tallest + 2.; k > -3.4; k -= 3.36) { // the tallest thing seen along this line
      vec2 r = s - away * max(k, 0.); r -= w * texture(uRelief, r / SIZE).g; float z = texture(uRelief, r / SIZE).r * 255.;
      if (z < .5 || abs(z - k) > 5.2) continue;
      vec2 r2 = s - away * z; r2 -= w * texture(uRelief, r2 / SIZE).g; float z2 = texture(uRelief, r2 / SIZE).r * 255.;
      if (abs(z2 - z) < 5.) { r = r2; z = z2; }
      q = r; h = z; cover = smoothstep(.12, .88, texture(uMasks, r / SIZE).r);
      if (cover > .02) { up = true; break; }
    }
    if (up) { c = crisp(uArt, q); if (cover < .98) c = mix(behind(s, away), c, cover); }
    else {
      q = s; h = 0.;
      if (texture(uRelief, q / SIZE).r * 255. > .5) c = behind(s, away);
      else {
        vec3 flatArt = texture(uArt, q / SIZE).rgb; c = crisp(uArt, q - w * .22 * smoothstep(.02, .12, flatArt.g - flatArt.r * .92));
        wet = texture(uMasks, q / SIZE).g;
        if (wet > .02) { float glare; vec3 wc = water(q, glare); c = mix(c, wc, wet); shine = glare * wet; }
      }
    }
  }
  if (land > 0.) { vec3 m = meadow(s); c = land < 1. ? mix(c, m, land) : m; if (land > .5) { up = false; h = 0.; q = s; wet = 0.; shine = 0.; } }
  vec3 plain = c; float grass = up ? 0. : smoothstep(.03, .14, c.g - c.r * .92) * (1. - wet), bump = 0.;
  if (land < .5) { // brush strokes turned toward or away from the sun
    vec2 e = vec2(1.6, 0.); vec2 slope = vec2(lum(texture(uArt, (q + e.xy) / SIZE).rgb) - lum(texture(uArt, (q - e.xy) / SIZE).rgb), lum(texture(uArt, (q + e.yx) / SIZE).rgb) - lum(texture(uArt, (q - e.yx) / SIZE).rgb));
    bump = clamp(dot(slope, normalize(uSun + vec2(0., .55))) * .8, -.13, .13) * (1. - wet);
  }
  vec2 sha = shade(q), foot = q + vec2(0., h); float over = cloud(foot), leafSway = up ? texture(uRelief, q / SIZE).g : 0.;
  float leaf = smoothstep(.45, .62, noise(foot * .085 + vec2(sin(uTime * .9), cos(uTime * .7)) * .22)), sh = sha.r * (1. - .42 * leaf * sha.g * (up ? .4 : 1.)); // specks of sun through the leaves
  float dark = 1. - (1. - sh * .92) * (1. - over * .42); c *= daylight(dark) * (1. + bump * (1. - dark * .6));
  if (leafSway > .25) c += plain * vec3(.20, .22, .02) * (1. - dark) * leafSway * (.35 + .65 * gust(q)) * .7; // sun through moving leaves
  c *= 1. + grass * smoothstep(.56, .8, fbm(vec2(q.x * .010 - uTime * .34, q.y * .021 - uTime * .05))) * .17 * (1. - dark); // wind running over the grass
  c += vec3(1., .96, .8) * shine * (1. - dark) * .22;
  for (int i = 0; i < LAMPS; i++) { vec2 d = q - LAMP[i].xy; float r = dot(d, d); if (r > 9000.) continue; float f = .86 + .14 * sin(uTime * 7. + float(i) * 2.) * noise(vec2(uTime * 3., float(i))); c += plain * vec3(1.1, .62, .16) * exp(-r / 1500.) * .75 * f * (.4 + dark) + vec3(1., .66, .22) * exp(-r / 90.) * .5 * f; }
  c = mix(c, vec3(.74, .87, .80), (1. - smoothstep(0., 260., foot.y)) * .17 * (up ? 1. : .8)); // air between us and the forest
  vec2 r = vec2(dot(s, vec2(.80, -.60)), dot(s, vec2(.60, .80))); c += vec3(1., .88, .55) * smoothstep(.42, .85, fbm(vec2(r.x * .011 + uTime * .018, r.y * .0007 + uTime * .03))) * .20 * (1. - smoothstep(100., 1050., r.y)) * (1. - over * .8); // sunbeams
  color = vec4(mix(c, c * c * (3. - 2. * c), .06), 1.);
}`;

// Pictures and dots that the game places: one instance each. Kinds are listed in scene.js.
const ITEM_IN = `in vec2 aCorner; in vec4 aBox, aUv, aMix, aTint, aPin; out vec2 vUv, vCorner; flat out float vLayer, vKind; out vec4 vTint;
vec3 place(out float height) { // the point's x and y on the ground side, and its height
  float t = 1. - aCorner.y; vec2 p = vec2((aCorner.x - .5) * aBox.z, -t * aBox.w) - aPin.xy; float c = cos(aMix.z), s = sin(aMix.z);
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c) + aPin.xy; p.x += aMix.w * t;
  if (aPin.z > 0.) p.x += wind(aBox.xy).x * aPin.z * t * t;
  height = -p.y + aPin.w; vUv = mix(aUv.xy, aUv.zw, aCorner); vCorner = aCorner * 2. - 1.; vLayer = aMix.x; vKind = aMix.y; vTint = aTint;
  return vec3(aBox.x + p.x, aBox.y, p.y);
}
`;
const ITEM = `${COMMON}${ITEM_IN}out vec2 vGround; flat out float vFoot;
void main() {
  float height; vec3 p = place(height); vec2 at = vec2(p.x, p.y + p.z - aPin.w); bool lies = aMix.y == 1. || aMix.y == 5. || aMix.y == 7.;
  if (!lies) at += (at - uCam) * uDepth * height; // height shifts it as it shifts the painting
  vGround = at; vFoot = aBox.y; vec2 n = (at - uCam) / uView * 2.; gl_Position = vec4(n.x, -n.y, 0., 1.);
  if (aMix.y == 0.) { vec2 g = aBox.xy; float dark = 1. - (1. - shade(g - vec2(7., 5.)).r * .55) * (1. - cloud(g) * .42); vTint.rgb *= daylight(dark); }
}`;
const ITEM_COLOR = `${COMMON}in vec2 vUv, vCorner, vGround; flat in float vLayer, vKind, vFoot; in vec4 vTint; out vec4 color; uniform sampler2DArray uPictures; uniform sampler2D uMasks;
void main() {
  if (vKind < 2.5) {
    vec4 t = texture(uPictures, vec3(vUv, vLayer), -.6); if (t.a < .004) discard;
    vec3 light = vTint.rgb; float seen = vTint.a;
    if (vKind == 1.) light *= daylight(1. - (1. - shade(vGround).r * .92) * (1. - cloud(vGround) * .42));
    if (vKind == 0. && !outside(vGround)) { // the painting hides what stands behind its fences, lamps and trees
      float z = texture(uRelief, vGround / SIZE).r * 255.; vec2 q = vGround - (vGround - uCam) * uDepth * z; z = texture(uRelief, q / SIZE).r * 255.;
      if (z > .5 && q.y + z > vFoot + 7.) seen *= 1. - texture(uMasks, q / SIZE).r * (1. - ended(vGround));
    }
    color = vec4(t.rgb * light, t.a) * seen; return;
  }
  float d = length(vCorner), a = vTint.a;
  if (vKind == 3.) a *= 1. - smoothstep(0., 1., d); else if (vKind == 4. || vKind == 6.) a *= 1. - smoothstep(.75, 1., d);
  else if (vKind == 5.) a *= smoothstep(.62, .72, d) * (1. - smoothstep(.9, 1., d)); else { vec2 e = abs(vCorner); a *= 1. - smoothstep(.93, 1., max(e.x, e.y)); }
  color = vec4(vTint.rgb * a, vKind == 6. ? 0. : a);
}`;
// The same pictures laid down on the ground, away from the sun, into the shadow picture.
const CAST = `${COMMON}${ITEM_IN}void main() { float height; vec3 p = place(height); vec2 at = vec2(p.x + uSun.x * height, p.y + uSun.y * height - 1.5), n = (at - uShade.xy) / uShade.zw * 2. - 1.; gl_Position = vec4(n, 0., 1.); }`;
const CAST_COLOR = `${COMMON}in vec2 vUv, vCorner; flat in float vLayer, vKind; in vec4 vTint; out vec4 color; uniform sampler2DArray uPictures;
void main() { color = vec4(vKind == 3. ? (1. - smoothstep(.2, 1., length(vCorner))) * vTint.a : texture(uPictures, vec3(vUv, vLayer), 1.5).a * vTint.a, 0., 0., 0.); }`;

export const programs = (lamps) => ({
  shadow: [fullScreen(false), SHADOW],
  blur: [fullScreen(false), BLUR],
  main: [fullScreen(true), MAIN.replace('LAMP_COUNT', lamps.length).replace('LAMP_LIST', lamps.map((l) => `vec3(${l.map((n) => n.toFixed(1)).join()})`).join())],
  cast: [CAST, CAST_COLOR],
  item: [ITEM, ITEM_COLOR],
});
