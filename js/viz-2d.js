/* Bars, Scope, Hyperspace and String theory: ordinary canvas drawing. */
(() => {
const { mix, clamp, rand } = BB;

BB.addVisualizer('Bars', {
  kind: 'Bars and waves',
  width: 360,
  hint: 'Bass on the left, treble on the right. The caps hang for a moment, then fall',
  start() { this.bars = []; },
  draw(c, w, h, f, dt, pal) {
    const floor = Math.round(h * .8), tall = floor - 10, n = clamp(Math.floor(w / 9), 14, 48);
    c.fillStyle = pal.css[0];
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < n; i++) {
      const b = this.bars[i] ??= { cap: 0, fall: 0 };
      b.level = f.bands[Math.round(i / (n - 1) * 47)];
      if (b.level >= b.cap) { b.cap = b.level; b.fall = -.15; }
      else { b.fall += dt * 1.8; b.cap = Math.max(0, b.cap - Math.max(0, b.fall) * dt); }
      b.x = Math.round(i * w / n) + 1;
      b.wide = Math.round((i + 1) * w / n) - b.x - 1;
    }
    // Row by row rather than bar by bar: changing the colour is the slow part, and
    // every lit block in a row has the same one.
    for (let y = 0; y < tall; y += 4) {
      c.fillStyle = pal.css[16];
      c.fillRect(0, floor - y - 3, w, 3);
      c.fillStyle = pal.css[95 + Math.round(y / tall * 150)];
      for (const b of this.bars) if (y < b.level * tall) c.fillRect(b.x, floor - y - 3, b.wide, 3);
    }
    c.fillStyle = pal.css[0];
    c.fillRect(0, 0, 1, floor);
    for (const b of this.bars) c.fillRect(b.x + b.wide, 0, 2, floor);          // the gaps between bars
    c.fillStyle = pal.css[255];
    for (const b of this.bars) c.fillRect(b.x, floor - Math.round(b.cap * tall / 4) * 4 - 3, b.wide, 2);
    // The shiny floor is the same picture, flipped and faded.
    const deep = h - floor;
    c.save();
    c.globalAlpha = .28;
    c.translate(0, floor * 2);
    c.scale(1, -1);
    c.drawImage(c.canvas, 0, floor - deep, w, deep, 0, floor - deep, w, deep);
    c.restore();
  },
});

BB.addVisualizer('Scope', {
  kind: 'Bars and waves',
  hint: 'The sound wave itself. Click to plot the left speaker against the right one',
  gain: 1, across: false,
  start(c, w, h) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    const small = document.createElement('canvas');
    small.width = Math.ceil(w / 4);
    small.height = Math.ceil(h / 4);
    this.glow = small.getContext('2d', { willReadFrequently: true });
  },
  poke() { this.across = !this.across; },
  draw(c, w, h, f, dt, pal) {
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(0, 0, 0, .24)';                     // glowing phosphor takes time to fade
    c.fillRect(0, 0, w, h);
    c.globalAlpha = .1;
    c.fillStyle = pal.css[130];
    for (let i = 1; i < 10; i++) c.fillRect(Math.round(w * i / 10), 0, 1, h);
    for (let i = 1; i < 8; i++) c.fillRect(0, Math.round(h * i / 8), w, 1);

    let peak = .05;
    for (const v of f.wave) peak = Math.max(peak, Math.abs(v));
    this.gain = mix(this.gain, Math.min(4, .85 / peak), .06);
    // Always start where the wave crosses zero going up. Without this the trace
    // would slide sideways; real oscilloscopes call it the trigger.
    let from = 0;
    while (from < 420 && !(f.wave[from] <= 0 && f.wave[from + 1] > 0)) from++;
    if (from === 420) from = 0;

    const trace = (to, size, every, strokes) => {
      to.beginPath();
      for (let i = 0; i <= 600; i += every) {
        const L = f.left[i] * this.gain, R = f.right[i] * this.gain;
        const x = this.across ? w / 2 + (L - R) * h * .45 : i / 600 * w;
        const y = h / 2 - (this.across ? (L + R) * h * .23 : f.wave[from + i] * this.gain * h * .45);
        to.lineTo(x * size, y * size);
      }
      to.lineJoin = 'round';
      for (const [wide, bright, tone] of strokes) {
        to.lineWidth = wide * size;
        to.globalAlpha = bright;
        to.strokeStyle = pal.css[tone];
        to.stroke();
      }
      to.globalAlpha = 1;
    };
    // Every point in a long line costs time, so the sharp line uses every second one.
    // The glow is blurry anyway: draw it small, with even fewer points, and stretch it.
    const { glow } = this;
    glow.clearRect(0, 0, glow.canvas.width, glow.canvas.height);
    trace(glow, .25, 6, [[10 + f.pulse * 8, .12, 150], [5, .3, 185]]);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'lighter';
    c.drawImage(glow.canvas, 0, 0, w, h);
    trace(c, 1, 2, [[1.8, 1, 240]]);
  },
});

BB.addVisualizer('Hyperspace', {
  kind: 'Nostalgia',
  hint: 'Bass is the throttle. Each star listens to its own pitch',
  turn: 0,
  start(c, w, h) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    this.stars = Array.from({ length: 560 }, () => ({ x: rand(-1, 1), y: rand(-1, 1), z: rand(.03, 1), band: Math.floor(rand(0, 48)) }));
  },
  draw(c, w, h, f, dt, pal) {
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(0, 0, 0, .34)';
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';

    const glow = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h * (.2 + f.low * .5));
    glow.addColorStop(0, pal.css[130]);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    c.globalAlpha = .05 + f.low * .1 + f.pulse * .1;
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 1;

    this.turn += dt * (f.mid - .3) * .5;
    const speed = .1 + f.low * .55 + f.pulse * .6, streak = .012 + speed * (.05 + f.pulse * .1);
    const far = Math.max(w, h) * .55, cos = Math.cos(this.turn), sin = Math.sin(this.turn);
    for (const s of this.stars) {
      s.z -= speed * dt;
      const x = (s.x * cos - s.y * sin) * far, y = (s.x * sin + s.y * cos) * far, loud = f.bands[s.band];
      if (s.z < .02 || Math.abs(x) > w * .6 * s.z || Math.abs(y) > h * .6 * s.z) {      // it flew past us, so send it round again
        s.x = rand(-1, 1); s.y = rand(-1, 1); s.z = 1;
        continue;
      }
      c.strokeStyle = pal.css[Math.round(255 * clamp((.45 + loud * .8) * (1.3 - s.z * 1.1)))];
      const wide = Math.max(.7, (1 - s.z) * (1.2 + loud * 3.4));
      c.lineWidth = wide;
      c.lineCap = wide > 2.5 ? 'round' : 'butt';       // round ends are slow, and invisible on a thin line
      c.beginPath();
      c.moveTo(w / 2 + x / (s.z + streak), h / 2 + y / (s.z + streak));
      c.lineTo(w / 2 + x / s.z, h / 2 + y / s.z);
      c.stroke();
    }
  },
});

BB.addVisualizer('String theory', {
  kind: 'Bars and waves',
  hint: 'Three shapes. One listens to the bass, one to the middle, one to the treble',
  start(c, w, h) {
    this.wait = 0;
    this.shapes = [.45, .7, .98].map(tone => ({
      tone, trail: [],
      dots: Array.from({ length: 4 }, () => { const a = rand(0, 7); return { x: rand(0, w), y: rand(0, h), vx: Math.cos(a), vy: Math.sin(a) }; }),
    }));
  },
  draw(c, w, h, f, dt, pal) {
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';
    this.wait += dt;
    const keep = this.wait > .028;
    if (keep) this.wait = 0;
    const levels = [f.low, f.mid, f.high];
    this.shapes.forEach((s, k) => {
      const speed = 50 + 900 * levels[k] ** 2;
      for (const d of s.dots) {
        d.x += d.vx * speed * dt;
        d.y += d.vy * speed * dt;
        if (d.x < 0 || d.x > w) { d.vx = Math.abs(d.vx) * (d.x < 0 ? 1 : -1); d.x = clamp(d.x, 0, w); }
        if (d.y < 0 || d.y > h) { d.vy = Math.abs(d.vy) * (d.y < 0 ? 1 : -1); d.y = clamp(d.y, 0, h); }
      }
      if (keep) { s.trail.push(s.dots.map(d => [d.x, d.y])); if (s.trail.length > 18) s.trail.shift(); }
      s.trail.forEach((shape, i) => {
        const fresh = (i + 1) / s.trail.length;
        c.globalAlpha = fresh ** 1.6;
        c.strokeStyle = pal.css[Math.round(255 * mix(s.tone * .55, s.tone, fresh))];
        c.lineWidth = 1 + fresh * (.6 + f.pulse * 2.6);
        c.beginPath();
        for (const [x, y] of shape) c.lineTo(x, y);
        c.closePath();
        c.stroke();
      });
    });
    c.globalAlpha = 1;
  },
});
})();
