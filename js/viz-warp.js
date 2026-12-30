/* Warp: the trick behind the trippy visualizers of 2001.

   Every frame starts as a copy of the previous frame, slightly zoomed, twisted and
   dimmed. Then one bright line is drawn on top: the sound wave. That's all. The
   tunnels, petals and smoke are old lines, smeared by hundreds of tiny copies. */
(() => {
const SMEAR = `
  uniform sampler2D prev; uniform vec2 size, drift;
  uniform float time, zoom, bend, rot, swirl, wobble, decay, soften;
  in vec2 uv; out vec4 o;
  vec3 old(vec2 p) { return textureLod(prev, p, 0.).rgb; }
  void main() {
    vec2 shape = vec2(size.x / size.y, 1.), p = (uv - .5) * shape;
    float r = length(p), a = rot + swirl * (.6 - r);
    p /= pow(zoom, pow(bend, r * 2. - 1.));
    p = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
    p += wobble * .004 * vec2(sin(p.y * 9. + time * 1.3) + sin(p.x * 5. - time * .7),
                              cos(p.x * 8. - time * 1.1) + cos(p.y * 6. + time * .9));
    vec2 q = (p + drift) / shape + .5, d = 1. / size;
    vec3 near = old(q + vec2(d.x, 0.)) + old(q - vec2(d.x, 0.)) + old(q + vec2(0., d.y)) + old(q - vec2(0., d.y));
    o = vec4(max(mix(old(q), near * .25, soften) * decay - .0015, 0.), 1.);
  }`;

const SHOW = `
  uniform sampler2D img; uniform vec2 size; uniform vec3 night; uniform float time, fold, relief, neon, pulse;
  in vec2 uv; out vec4 o;
  vec3 look(vec2 p) { return textureLod(img, p, 0.).rgb; }
  float light(vec2 p) { return dot(look(p), vec3(.35, .5, .15)); }
  void main() {
    vec2 shape = vec2(size.x / size.y, 1.), p = (uv - .5) * shape, d = 1.6 / size;
    float r = length(p), slice = 1.0471976, a = atan(p.y, p.x) + time * .06;
    a = abs(mod(a, slice) - slice * .5);                       // a kaleidoscope with six mirrors
    vec3 c = mix(look(uv), look(vec2(cos(a), sin(a)) * r / shape + .5), fold);
    // Treat brightness as height and light it from the top left: liquid metal.
    vec3 n = normalize(vec3(light(uv - vec2(d.x, 0.)) - light(uv + vec2(d.x, 0.)),
                            light(uv - vec2(0., d.y)) - light(uv + vec2(0., d.y)), .22));
    vec3 lamp = normalize(vec3(-.5, .7, .8));
    float shine = pow(max(dot(n, lamp), 0.), 22.);
    c = mix(c, c * (.3 + 1.1 * max(dot(n, lamp), 0.)) + shine * light(uv) * .9, relief);
    // Neon light hangs in the air: add blurry copies, each half the size of the one before.
    for (float n = 3.; n < 8.; n++) c += textureLod(img, uv, n).rgb * neon;
    c += night * neon * 3.;
    c = 1. - exp(-c * (1.35 + pulse * .3));                    // roll off the highlights, like film
    o = vec4(c * (1. - .55 * smoothstep(.4, 1.1, r)), 1.);
  }`;

const INK_AT = `in vec2 at, side; in vec3 ink; uniform float shape; out vec2 s; out vec3 c;
  void main() { s = side; c = ink; gl_Position = vec4(at.x / shape, at.y, 0., 1.); }`;
const INK = `in vec2 s; in vec3 c; out vec4 o;
  void main() { float k = max(0., 1. - dot(s, s)); o = vec4(c * k * k, 1.); }`;

/* Each look is a recipe for the smear. zoom above 1 flies outward, below 1 falls in. */
const LOOKS = [
  { name: 'Neon wave',      wave: 'silk',   zoom: 1.004, bend: 1,   rot: 0,     swirl: .008, wobble: 1.6, decay: .940, soften: .80, fold: 0, relief: 0,   neon: .10 },
  { name: 'Slow inhale',    wave: 'ring',   zoom: 1.014, bend: 1.4, rot: .004,  swirl: 0,    wobble: .9,  decay: .974, soften: .10, fold: 0, relief: 0,   neon: 0 },
  { name: 'Stained glass',  wave: 'flower', zoom: 1.018, bend: .8,  rot: -.005, swirl: .02,  wobble: .5,  decay: .968, soften: .04, fold: 1, relief: 0,   neon: 0 },
  { name: 'Mercury',        wave: 'ring',   zoom: 1.005, bend: 1,   rot: .002,  swirl: .012, wobble: 2.6, decay: .984, soften: .45, fold: 0, relief: 1,   neon: 0 },
  { name: 'Down the drain', wave: 'rim',    zoom: .984,  bend: 1,   rot: .014,  swirl: .03,  wobble: .4,  decay: .985, soften: .08, fold: 0, relief: 0,   neon: 0 },
  { name: 'Solar wind',     wave: 'twins',  zoom: 1.030, bend: .5,  rot: 0,     swirl: -.02, wobble: 1.4, decay: .970, soften: .12, fold: 0, relief: .35, neon: 0 },
];
const S = BB.settings, POINTS = 200;
const look = () => LOOKS[S.look] || LOOKS[0];
const turn = by => { S.look = (S.look + by + LOOKS.length) % LOOKS.length; BB.save(); };

/* A batch of glowing triangles: x, y, side x, side y, r, g, b for each corner. There is room for
   every wave at once, which happens when someone races through the looks. */
const ink = new Float32Array(7 * 6 * 2600);
let used = 0;
const corner = (x, y, sx, sy, c, k) => { ink.set([x, y, sx, sy, c[0] * k, c[1] * k, c[2] * k], used); used += 7; };

function line(points, thick, colour, bright) {
  const n = points.length;
  let was = null;
  for (let i = 0; i < n && used < ink.length - 42; i++) {
    const [x, y] = points[i], a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], k = thick / (Math.hypot(dx, dy) || 1);
    const now = [x - dy * k, y + dx * k, x + dy * k, y - dx * k, colour(i / (n - 1))];
    if (was) {
      const L = p => corner(p[0], p[1], 1, 0, p[4], bright), R = p => corner(p[2], p[3], -1, 0, p[4], bright);
      L(was); R(was); L(now); L(now); R(was); R(now);
    }
    was = now;
  }
}
function glow(x, y, r, c, bright) {
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]]) corner(x + sx * r, y + sy * r, sx, sy, c, bright);
}

const sway = Array(6).fill(0);
const smooth = (w, i) => (w[i * 5] + w[i * 5 + 1] + w[i * 5 + 2] + w[i * 5 + 3] + w[i * 5 + 4]) / 5;
const WAVES = {
  ring: (f, t) => [spread(k => {
    const seam = Math.min(1, k * 10, (1 - k) * 10);          // so the two ends meet
    const r = .42 + f.low * .16 + smooth(f.wave, Math.round(k * (POINTS - 1))) * .55 * seam, a = k * 2 * Math.PI + t * .3;
    return [Math.cos(a) * r, Math.sin(a) * r];
  })],
  rim: (f, t, shape) => [0, 1, 2].map(arm => spread(k => {     // three arcs at the edge, which fall in as spiral arms
    const a = (arm + k * .5) / 3 * 2 * Math.PI - t * .25, r = .9 + smooth(f.wave, Math.round(k * (POINTS - 1))) * .45;
    return [Math.cos(a) * r * shape, Math.sin(a) * r];
  })),
  twins: (f, t, shape) => [f.left, f.right].map((side, i) => spread(k =>
    [(k * 2 - 1) * shape, (i ? -.45 : .45) * Math.cos(t * .3) + smooth(side, Math.round(k * (POINTS - 1))) * .6])),
  silk: (f, t, shape) => sway.map((was, i) => {                  // six threads across, each swinging to its own pitches
    sway[i] = BB.mix(was, f.bands[4 + i * 8], .1);
    return spread(k => {
      const x = (k * 2 - 1) * shape * 1.1, y = (i - 2.5) * .16 + Math.sin(x * (1.6 + i * .3) + t * (.5 + i * .08) + i * 1.7) * (.1 + sway[i] * .5);
      const a = (4.5 + f.pulse * .5) * Math.exp(-4.5 * (x * x + y * y));       // wound up around the middle, tighter on a beat
      return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    });
  }),
  flower: (f, t) => [spread(k => {
    const petal = Math.abs(k * 5 % 1 * 2 - 1), a = k * 2 * Math.PI - t * .2;
    const r = .12 + f.bands[Math.floor(petal * 40)] ** 1.5 * .75;
    return [Math.cos(a) * r, Math.sin(a) * r];
  })],
};
const spread = point => Array.from({ length: POINTS }, (_, i) => point(i / (POINTS - 1)));

BB.addVisualizer('Warp', {
  kind: 'Ambience',
  gl: true,
  hint: 'Each frame is the last one, bent a little, with the sound drawn on top. Click the picture for its next look',
  looks: LOOKS,

  start(gl, w, h) {
    if (!this.smear) {
      this.now = { ...look() };                                  // what you see, on its way to the look that is on
      this.fade = Object.fromEntries(Object.keys(WAVES).map(name => [name, name === look().wave ? 1 : 0]));
      this.smear = BB.gl.program(gl, BB.gl.SCREEN, SMEAR);
      this.show = BB.gl.program(gl, BB.gl.SCREEN, SHOW);
      this.ink = BB.gl.program(gl, INK_AT, INK);
      this.blank = gl.createVertexArray();
      this.lines = gl.createVertexArray();
      gl.bindVertexArray(this.lines);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer = gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, ink.byteLength, gl.DYNAMIC_DRAW);
      for (const [name, size, from] of [['at', 2, 0], ['side', 2, 8], ['ink', 3, 16]]) {
        const at = gl.getAttribLocation(this.ink.id, name);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, 28, from);
      }
      // Half-float colours, because 8 bits per channel leaves muddy ghosts when it fades.
      this.format = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float') ? gl.RGBA16F : gl.RGBA8;
    }
    this.from?.free();
    this.to?.free();
    this.from = BB.gl.target(gl, w, h, this.format);
    this.to = BB.gl.target(gl, w, h, this.format);
  },
  detail() { return look().name; },
  poke() { turn(1); },
  unpoke() { turn(-2); },

  draw(gl, w, h, f, dt, pal) {
    const goal = look(), now = this.now, t = f.time, shape = w / h, ease = 1 - Math.exp(-1.4 * dt);
    for (const k in now) if (typeof now[k] === 'number') now[k] = BB.mix(now[k], goal[k], ease);
    for (const k in this.fade) this.fade[k] = BB.mix(this.fade[k], k === goal.wave ? 1 : 0, ease * 1.6);

    // Draw this frame's sound into the batch.
    used = 0;
    const tone = x => pal.float[Math.round(BB.clamp(.4 + .4 * Math.sin(x * 5 + t * .6)) * 255)];
    [f.low, f.mid, f.high].forEach((level, i) => {
      const a = t * (.5 + i * .23) + i * 2.1;
      glow(Math.cos(a) * shape * .55, Math.sin(a * 1.3) * .6, .05 + level * .13, pal.float[120 + i * 60], level * level * .55);
    });
    for (const k in this.fade) if (this.fade[k] > .03)
      WAVES[k](f, t, shape).forEach((points, i) => line(points, .013 + f.low * .012, x => tone(x + i * .4), this.fade[k] * (.34 + f.pulse * .3)));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, ink, 0, used);

    gl.viewport(0, 0, w, h);
    for (let n = BB.clamp(Math.round(dt * 60), 1, 3); n--;) {        // keep the same speed on slow screens
      const u = this.smear.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.to.fbo);
      gl.useProgram(this.smear.id);
      gl.bindVertexArray(this.blank);
      gl.bindTexture(gl.TEXTURE_2D, this.from.tex);
      gl.uniform2f(u.size, w, h);
      gl.uniform2f(u.drift, Math.sin(t * .31) * .0015, Math.cos(t * .27) * .0015);
      gl.uniform1f(u.time, t);
      gl.uniform1f(u.zoom, now.zoom + (now.zoom > 1 ? 1 : -1) * (f.low * .012 + f.pulse * .012));
      gl.uniform1f(u.rot, now.rot + Math.sin(t * .2) * .004);
      gl.uniform1f(u.swirl, now.swirl * (1 + f.pulse));
      for (const k of ['bend', 'wobble', 'decay', 'soften']) gl.uniform1f(u[k], now[k]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(this.ink.id);
      gl.uniform1f(this.ink.u.shape, shape);
      gl.bindVertexArray(this.lines);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, used / 7);
      gl.disable(gl.BLEND);
      [this.from, this.to] = [this.to, this.from];
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.show.id);
    gl.bindVertexArray(this.blank);
    gl.bindTexture(gl.TEXTURE_2D, this.from.tex);
    if (now.neon > .005) gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform2f(this.show.u.size, w, h);
    gl.uniform3fv(this.show.u.night, pal.float[56]);
    gl.uniform1f(this.show.u.time, t);
    for (const k of ['fold', 'relief', 'neon']) gl.uniform1f(this.show.u[k], now[k]);
    gl.uniform1f(this.show.u.pulse, f.pulse);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  },
});
})();
