/* Pipes: the 3D screensaver, with ears.

   The original's secret was laziness. It never redraws the scene: each frame adds
   one short piece of pipe and leaves the rest of the picture, and its depth
   buffer, alone. That is how a 1995 PC managed "real-time" 3D.

   One addition: each piece also stores how far along its pipe it is, hidden in the
   alpha channel. That lets a finished picture still react, by lighting up pieces
   in order when a beat lands. */
(() => {
const PIPE_AT = `
  in vec3 at, face; uniform mat4 camera; uniform mat3 turn; uniform vec3 spot; uniform vec2 size, stamp;
  out vec3 n; out float s;
  void main() {
    n = turn * face;
    s = stamp.x + stamp.y * at.z;
    gl_Position = camera * vec4(spot + turn * vec3(at.xy * size.x, at.z * size.y), 1.);
  }`;
const PIPE = `
  uniform vec3 ink; in vec3 n; in float s; out vec4 o;
  void main() {
    vec3 m = normalize(n), lamp = normalize(vec3(-.5, .8, .7));
    float lit = max(dot(m, lamp), 0.), shine = pow(max(dot(m, normalize(lamp + vec3(0., 0., 1.))), 0.), 45.);
    float edge = pow(1. - abs(m.z), 3.);
    o = vec4(ink * (.16 + .84 * lit) + shine * .75 + ink * edge * .25, s);
  }`;
const SHOW = `
  uniform sampler2D img; uniform float pulses[4], melt; uniform vec2 size; in vec2 uv; out vec4 o;
  void main() {
    vec4 c = texture(img, uv);
    float place = c.a * 255., glow = 0.;
    for (int i = 0; i < 4; i++) { float d = place - pulses[i]; glow += exp(-d * d * .12) * step(.5, place); }
    vec2 block = floor(uv * size / 10.);
    float luck = fract(sin(dot(block, vec2(12.9898, 78.233))) * 43758.5453);
    o = vec4((c.rgb * (1. + glow * 1.8) + glow * .18) * step(melt, luck + .0001), 1.);
  }`;

const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const TALL = 5, DEEP = 4;                 // the pipes live in a box of grid cells

function shapes() {
  const tube = [], ball = [], tau = Math.PI * 2, round = 18, up = 12;
  const add = (list, ...p) => list.push(...p);
  for (let i = 0; i < round; i++) {
    const [a, b] = [i / round * tau, (i + 1) / round * tau].map(q => [Math.cos(q), Math.sin(q)]);
    for (const [[x, y], z] of [[a, 0], [b, 0], [a, 1], [a, 1], [b, 0], [b, 1]]) add(tube, x, y, z, x, y, 0);
    for (let j = 0; j < up; j++) {
      const ring = [j, j + 1].map(k => [Math.sin(k / up * Math.PI), Math.cos(k / up * Math.PI)]);
      for (const [[x, y], [r, z]] of [[a, ring[0]], [b, ring[0]], [a, ring[1]], [a, ring[1]], [b, ring[0]], [b, ring[1]]])
        add(ball, x * r, y * r, z, x * r, y * r, z);
    }
  }
  return { data: new Float32Array([...tube, ...ball]), tube: [0, tube.length / 6], ball: [tube.length / 6, ball.length / 6] };
}

/* Perspective, then a small random tilt so no two runs look the same. */
function camera(shape, yaw, pitch) {
  const f = 2.35, near = 1, far = 60, away = 17.5;
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  const x = [cy, 0, sy], y = [sp * sy, cp, -sp * cy], z = [-cp * sy, sp, cp * cy];
  const a = (far + near) / (near - far), b = 2 * far * near / (near - far);
  return new Float32Array([0, 1, 2].flatMap(i => [x[i] * f / shape, y[i] * f, z[i] * a, -z[i]]).concat(0, 0, b - a * away, away));
}

BB.addVisualizer('Pipes', {
  kind: 'Nostalgia',
  gl: true,
  hint: 'Pipes bend on the beat, and every beat sends a light running along them. Click to start over',

  start(gl, w, h) {
    if (!this.pipe) {
      this.pipe = BB.gl.program(gl, PIPE_AT, PIPE);
      this.show = BB.gl.program(gl, BB.gl.SCREEN, SHOW);
      this.shapes = shapes();
      this.blank = gl.createVertexArray();
      this.mesh = gl.createVertexArray();
      gl.bindVertexArray(this.mesh);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, this.shapes.data, gl.STATIC_DRAW);
      for (const [name, from] of [['at', 0], ['face', 12]]) {
        const at = gl.getAttribLocation(this.pipe.id, name);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 24, from);
      }
      this.fbo = gl.createFramebuffer();
      this.colour = gl.createRenderbuffer();
      this.depth = gl.createRenderbuffer();
    }
    // Smooth edges need a multisampled buffer, which is copied to a plain one to show it.
    const smooth = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    for (const [buffer, format, slot] of [[this.colour, gl.RGBA8, gl.COLOR_ATTACHMENT0], [this.depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, smooth, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
    }
    this.flat?.free();
    this.flat = BB.gl.target(gl, w, h);
    this.fresh = true;
  },
  poke() { this.melt = Math.max(this.melt, .001); },

  reset(gl, w, h) {
    this.wide = Math.max(2, Math.floor(TALL * w / h));
    this.taken = new Set();
    this.heads = [];
    this.pulses = [];
    this.melt = 0;
    this.camera = camera(w / h, BB.rand(-.3, .3), BB.rand(-.18, .18));
    this.fresh = false;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  },

  free(p) {
    return Math.abs(p[0]) <= this.wide && Math.abs(p[1]) <= TALL && Math.abs(p[2]) <= DEEP && !this.taken.has(p.join());
  },
  sprout(gl, pal) {
    for (let tries = 0; tries < 40; tries++) {
      const spot = [this.wide, TALL, DEEP].map(n => Math.round(BB.rand(-n, n)));
      if (!this.free(spot)) continue;
      const head = { spot, dir: null, grown: 0, place: 1, bend: false, ink: pal.float[Math.round(BB.rand(95, 235))] };
      this.taken.add(spot.join());
      this.ball(gl, head, .4);
      if (this.steer(gl, head)) this.heads.push(head);
      return;
    }
  },
  /* Choose where the pipe goes next: straight on, unless a beat or a wall says turn. */
  steer(gl, head) {
    const open = DIRS.filter(d => this.free(head.spot.map((v, i) => v + d[i])));
    if (!open.length) { this.ball(gl, head, .4); return false; }
    const ahead = open.includes(head.dir), turns = open.filter(d => d !== head.dir);
    if (!ahead || (head.bend && turns.length)) {
      if (head.dir) this.ball(gl, head, .4);
      head.dir = turns[Math.floor(Math.random() * turns.length)];
      head.bend = false;
    }
    head.grown = 0;
    this.taken.add(head.spot.map((v, i) => v + head.dir[i]).join());
    return true;
  },

  piece(gl, head, [from, count], turn, size, length) {
    const u = this.pipe.u;
    gl.uniformMatrix3fv(u.turn, false, turn);
    gl.uniform3fv(u.spot, head.spot);
    gl.uniform2fv(u.size, size);
    gl.uniform2f(u.stamp, head.place / 255, length / 255);
    gl.uniform3fv(u.ink, head.ink);
    gl.drawArrays(gl.TRIANGLES, from, count);
  },
  ball(gl, head, r) { this.piece(gl, head, this.shapes.ball, [1, 0, 0, 0, 1, 0, 0, 0, 1], [r, r], 0); },
  tube(gl, head) {
    const [x, y, z] = head.dir, side = y ? [1, 0, 0] : [0, 1, 0];
    const other = [y * side[2] - z * side[1], z * side[0] - x * side[2], x * side[1] - y * side[0]];
    this.piece(gl, head, this.shapes.tube, [...side, ...other, x, y, z], [.27, head.grown], head.grown);
  },

  draw(gl, w, h, f, dt, pal) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
    if (this.fresh || this.melt >= 1) this.reset(gl, w, h);

    if (this.melt) this.melt += dt * 1.2;
    else {
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.pipe.id);
      gl.bindVertexArray(this.mesh);
      gl.uniformMatrix4fv(this.pipe.u.camera, false, this.camera);
      if (f.beat) {
        for (const head of this.heads) head.bend = true;
        this.pulses = [...this.pulses, 0].slice(-4);
      }
      if (this.heads.length < 2 || (f.beat && this.heads.length < 4)) this.sprout(gl, pal);
      const speed = 5 + 15 * f.mid;
      for (const head of this.heads) {
        head.grown = Math.min(1, head.grown + speed * dt);
        this.tube(gl, head);
        if (head.grown < 1) continue;
        head.spot = head.spot.map((v, i) => v + head.dir[i]);
        head.place = head.place % 254 + 1;
        if (!this.steer(gl, head) || Math.random() < .012) head.done = true;
      }
      this.heads = this.heads.filter(head => !head.done);
      gl.disable(gl.DEPTH_TEST);
      const room = (2 * this.wide + 1) * (2 * TALL + 1) * (2 * DEEP + 1);
      if (this.taken.size > room * .3) this.melt = .001;
    }
    this.pulses = this.pulses.map(p => p + dt * 60).filter(p => p < 260);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.flat.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.show.id);
    gl.bindVertexArray(this.blank);
    gl.bindTexture(gl.TEXTURE_2D, this.flat.tex);
    gl.uniform1fv(this.show.u.pulses, [0, 1, 2, 3].map(i => this.pulses[i] ?? -99));
    gl.uniform1f(this.show.u.melt, this.melt);
    gl.uniform2f(this.show.u.size, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  },
});
})();
