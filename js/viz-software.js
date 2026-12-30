/* Plasma, Fire and Tunnel: no graphics card, the way a 1995 PC did it.

   The screen is 8-bit. Every pixel holds a number from 0 to 255, and a palette
   says which colour each number means. */
(() => {
const SIN = Uint8Array.from({ length: 256 }, (_, i) => 127.5 + 127.5 * Math.sin(i / 128 * Math.PI));   // sines were slow, so look them up

function screen(c, w, h, extra = 0) {
  const image = c.createImageData(w, h), out = new Uint32Array(image.data.buffer);
  return {
    px: new Uint8Array(w * (h + extra)),
    show(colours, shift = 0) {
      for (let i = 0; i < out.length; i++) out[i] = colours[(this.px[i] + shift) & 255];
      c.putImageData(image, 0, 0);
    },
  };
}

BB.addVisualizer('Plasma', {
  kind: 'Ambience',
  width: 300,
  hint: 'Four sine waves added together. Beats spin the palette, not the picture. Click to move the centre',
  t: 0, shift: 0, cx: .4, cy: .6,
  start(c, w, h) {
    this.screen = screen(c, w, h);
    this.far = new Uint16Array(w * h);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) this.far[i] = Math.hypot(x - w * this.cx, y - h * this.cy) * 1.6;
  },
  poke(x, y) { const { w, h, ctx } = this; this.cx = x / w; this.cy = y / h; this.start(ctx, w, h); },
  draw(c, w, h, f, dt, pal) {
    this.t += dt * (16 + 70 * f.low);
    this.shift += dt * (24 + f.pulse * 260);
    const { px } = this.screen, { far, t } = this, bend = 14 + f.low * 60;
    for (let y = 0, i = 0; y < h; y++) {
      const wobble = (SIN[(y * 2 + t * 1.7) & 255] - 128) * bend / 128, row = SIN[(y * 1.6 - t) & 255];
      for (let x = 0; x < w; x++, i++) {
        const u = x + wobble;
        px[i] = (SIN[(u * 1.4 + t) & 255] + row + SIN[(u * .9 + y * 1.1 + t * .6) & 255] + SIN[(far[i] - t * 2) & 255]) >> 1;
      }
    }
    this.screen.show(pal.loop, this.shift);
  },
});

BB.addVisualizer('Fire', {
  kind: 'Ambience',
  width: 280,
  hint: 'The music is the fuel: loud pitches burn taller. Click to throw a fireball',
  start(c, w, h) { this.screen = screen(c, w, h, 3); },      // three hidden rows hold the fuel
  poke(x, y) {
    const { px } = this.screen, r = Math.round(this.h / 9);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const X = Math.round(x + dx), Y = Math.round(y + dy);
      if (dx * dx + dy * dy < r * r && X >= 0 && X < this.w && Y >= 0 && Y < this.h) px[Y * this.w + X] = 255;
    }
  },
  draw(c, w, h, f, dt, pal) {
    const { px } = this.screen, cool = 560 / h;
    for (let n = BB.clamp(Math.round(dt * 60), 1, 2); n--;) {
      for (let x = 0; x < w; x++) {
        const loud = f.bands[Math.floor(x / w * 48)], lit = Math.random() < .25 + loud * .8;
        const heat = lit ? 255 * BB.clamp(.3 + loud * .9 + f.pulse * .15) : 0;
        px[w * h + x] = px[w * (h + 1) + x] = px[w * (h + 2) + x] = heat;
      }
      // Each pixel becomes the average of the ones below it, minus a little heat.
      for (let i = 0; i < w * h; i++) {
        const v = (px[i + w - 1] + px[i + w] + px[i + w + 1] + px[i + w * 2]) / 4 - Math.random() * cool;
        px[i] = v > 0 ? v : 0;
      }
    }
    this.screen.show(pal.packed);
  },
});

BB.addVisualizer('Tunnel', {
  kind: 'Ambience',
  width: 320,
  hint: 'The walls are the last few seconds of the music, with the newest sound at the far end',
  start(c, w, h) {
    this.screen = screen(c, w, h);
    // For every pixel, work out once how far away and in which direction its bit
    // of wall is. The tables are twice the screen size, so the view can wander.
    const W = w * 2, H = h * 2;
    this.depth = new Uint8Array(W * H);
    this.angle = new Uint8Array(W * H);
    this.light = new Uint8Array(W * H);
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const dx = x - w, dy = y - h, r = Math.hypot(dx, dy) + .01, far = h * 21 / r;
      this.depth[i] = Math.min(255, far);
      this.angle[i] = (Math.atan2(dy, dx) / Math.PI + 1) * 64;
      this.light[i] = far > 255 ? 0 : 255 * BB.clamp(1.25 - far / 215);
    }
    this.walls ??= new Uint8Array(256 * 128);                // 256 moments, 128 directions
    this.newest ??= 0;
    this.flown ??= 256;                                      // so the walls start out full
    this.spin ??= 0;
  },
  draw(c, w, h, f, dt, pal) {
    this.flown += dt * (55 + 60 * f.low);
    this.spin += dt * (4 + 14 * f.mid);
    for (; this.newest < this.flown; this.newest++) {
      const row = (this.newest & 255) * 128, joint = this.newest % 16 === 0;
      for (let a = 0; a < 128; a++) {
        const band = Math.floor((a < 64 ? a : 127 - a) * .74), loud = f.bands[band];
        this.walls[row + a] = Math.min(255, 26 + loud * loud * 215 + (joint || a % 16 === 0 ? 34 : 0) + f.pulse * 22);
      }
    }
    const { px } = this.screen, { depth, angle, light, walls } = this, W = w * 2;
    const ox = Math.round(w * (.5 + .26 * Math.sin(f.time * .6))), oy = Math.round(h * (.5 + .26 * Math.cos(f.time * .47)));
    const back = this.newest - 256 & 255, spin = this.spin | 0;
    for (let y = 0, i = 0; y < h; y++) {
      let j = (y + oy) * W + ox;
      for (let x = 0; x < w; x++, i++, j++) px[i] = walls[(back + depth[j] & 255) * 128 + (angle[j] + spin & 127)] * light[j] >> 8;
    }
    this.screen.show(pal.packed);
  },
});
})();
