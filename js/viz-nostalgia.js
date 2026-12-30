/* Cards, Defrag and Fatal groove: things you stared at in the nineties, set to music. */
(() => {
const { clamp, rand } = BB;

/* ---- Cards: the end of a solitaire game. Nothing is ever erased, so each card
   leaves a trail of copies of itself. */
const RANKS = ['K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2', 'A'], SUITS = ['♠', '♥', '♣', '♦'];
const rows = (x, ...ys) => ys.map(y => [x, y]), sides = (...ys) => [...rows(.3, ...ys), ...rows(.7, ...ys)];
const PIPS = {
  A: rows(.5, .5), 2: rows(.5, .2, .8), 3: rows(.5, .2, .5, .8), 4: sides(.2, .8), 5: [...sides(.2, .8), [.5, .5]],
  6: sides(.2, .5, .8), 7: [...sides(.2, .5, .8), [.5, .35]], 8: [...sides(.2, .5, .8), [.5, .35], [.5, .65]],
  9: [...sides(.2, .4, .6, .8), [.5, .5]], 10: [...sides(.2, .4, .6, .8), [.5, .3], [.5, .7]],
};
function card(rank, suit, w, h, sharp) {
  const cv = document.createElement('canvas'), c = cv.getContext('2d'), red = suit === '♥' || suit === '♦';
  cv.width = Math.round(w * sharp);
  cv.height = Math.round(h * sharp);
  c.scale(cv.width / 71, cv.height / 96);                    // the classic card was 71 by 96 pixels
  c.fillStyle = '#000';
  c.beginPath(); c.roundRect(0, 0, 71, 96, 4); c.fill();
  c.fillStyle = '#fff';
  c.beginPath(); c.roundRect(1, 1, 69, 94, 3.5); c.fill();
  const ink = red ? '#e00000' : '#000', put = (text, x, y, size) => {
    c.font = `${size}px "Segoe UI Symbol", "Arial Unicode MS", Arial, sans-serif`;
    c.fillText(text, x, y);
  };
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = ink;
  const glyph = suit + '\uFE0E';                             // ask for the plain symbol, not an emoji
  const half = () => {
    c.fillStyle = ink;
    c.font = 'bold 13px Arial, sans-serif';
    c.fillText(rank, 8.5, 10);
    put(glyph, 8.5, 22, 11);
  };
  half();
  c.save(); c.translate(71, 96); c.rotate(Math.PI); half(); c.restore();
  if (PIPS[rank]) for (const [x, y] of PIPS[rank]) {
    c.save();
    c.translate(x * 71, y * 96);
    if (y > .5) c.rotate(Math.PI);
    put(glyph, 0, 1, rank === 'A' ? 34 : 17);
    c.restore();
  } else {
    c.fillStyle = red ? '#ffd23c' : '#4d7de0';
    c.fillRect(17, 12, 37, 72);
    c.strokeStyle = '#000';
    c.strokeRect(17.5, 12.5, 36, 71);
    c.fillStyle = ink;
    c.font = 'bold 34px Georgia, "Times New Roman", serif';
    c.fillText(rank, 35.5, 50);
  }
  return cv;
}

BB.addVisualizer('Cards', {
  kind: 'Nostalgia',
  hint: 'You win! Every beat throws a card, and bass makes the table springier. Click to throw your own',
  start(c, w, h) {
    const size = clamp(h / 430, .62, 1.5), sharp = c.getTransform().a;
    Object.assign(this, { cw: 71 * size, ch: 96 * size, size });
    this.deck = RANKS.flatMap(rank => SUITS.map((suit, pile) => ({ pile, face: card(rank, suit, this.cw, this.ch, sharp) })));
    this.deal(c, w, h);
  },
  deal(c, w, h) {
    this.thrown = 0;
    this.flying = [];
    this.wait = this.owed = 0;
    c.fillStyle = '#008000';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) c.drawImage(this.deck[i].face, ...this.home(i, w), this.cw, this.ch);
  },
  home(pile, w) { return [w - (4 - pile) * (this.cw + 12), 14]; },
  poke() { this.now = true; },
  draw(c, w, h, f, dt) {
    this.wait += dt;
    if ((f.beat || this.now || this.wait > 4) && this.thrown < 52) {
      const next = this.deck[this.thrown], [x, y] = this.home(next.pile, w), under = this.deck[this.thrown + 4];
      if (under) c.drawImage(under.face, x, y, this.cw, this.ch);
      const way = Math.random() < .25 ? 1 : -1;
      this.flying.push({ face: next.face, x, y, vx: way * rand(70, 250) * this.size, vy: rand(-190, 30) * this.size });
      this.thrown++;
      this.wait = 0;
      this.now = false;
    }
    const step = 1 / 60, bounce = .74 + f.low * .2;
    for (this.owed = Math.min(this.owed + dt, .1); this.owed >= step; this.owed -= step) {
      for (const k of this.flying) {
        k.vy += 1000 * this.size * step;
        k.x += k.vx * step;
        k.y += k.vy * step;
        if (k.y > h - this.ch) { k.y = h - this.ch; k.vy *= -bounce; }
        c.drawImage(k.face, k.x, k.y, this.cw, this.ch);
      }
      this.flying = this.flying.filter(k => k.x > -this.cw && k.x < w);
    }
    if (this.thrown === 52 && !this.flying.length) this.deal(c, w, h);
  },
});

/* ---- Defrag: the most soothing chore a computer ever had. */
const FREE = 0, MESSY = 1, TIDY = 2;
const DULL = ['#ffffff', '#9ed3d3', '#a3aeea'], VIVID = ['#dfe3ee', '#009a9a', '#1020d0'];
BB.addVisualizer('Defrag', {
  kind: 'Nostalgia',
  hint: 'Columns are pitches, low to high. Every beat tidies some blocks. Click to make a mess',
  start(c, w, h) {
    const cell = this.cell = clamp(Math.round(w / 64), 7, 16);
    this.panel = 66;
    this.cols = Math.floor((w - 12) / cell);
    this.rows = Math.max(3, Math.floor((h - this.panel - 12) / cell));
    this.left = Math.round((w - this.cols * cell) / 2);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, w, h);
    this.mess();
  },
  mess() {
    const n = this.cols * this.rows;
    this.disk = Uint8Array.from({ length: n }, () => (Math.random() < .64 ? MESSY : FREE));
    this.flash = new Float32Array(n);                        // above 0 is reading, below 0 is writing
    this.shown = Array(n).fill('');
    this.total = this.disk.filter(Boolean).length;
    this.front = 0;
    this.rest = 0;
  },
  poke() { this.mess(); },
  tidy() {
    if (this.front >= this.total) return;
    if (this.disk[this.front] === FREE) {                    // fetch a block from further down
      let from = this.front + 1 + Math.floor(Math.random() * (this.disk.length - this.front - 1));
      while (this.disk[from] !== MESSY) from = from + 1 < this.disk.length ? from + 1 : this.front + 1;
      this.disk[from] = FREE;
      this.flash[from] = .28;
    }
    this.disk[this.front] = TIDY;
    this.flash[this.front++] = -.28;
  },
  draw(c, w, h, f, dt) {
    if (f.beat) for (let i = Math.round(this.total / 70 * (.6 + f.low)); i > 0; i--) this.tidy();
    if (this.front >= this.total && (this.rest += dt) > 2.5) this.mess();
    const { cell, cols, rows, left } = this;
    for (let i = 0; i < this.disk.length; i++) {
      const col = i % cols, row = Math.floor(i / cols), level = f.bands[Math.floor(col / cols * 48)] * rows;
      this.flash[i] -= Math.sign(this.flash[i]) * Math.min(dt, Math.abs(this.flash[i]));
      const colour = this.flash[i] > 0 ? '#00d400' : this.flash[i] < 0 ? '#ff1a1a' : (rows - row <= level ? VIVID : DULL)[this.disk[i]];
      if (colour === this.shown[i]) continue;                // only repaint blocks that changed
      this.shown[i] = colour;
      c.fillStyle = colour;
      c.fillRect(left + col * cell, 6 + row * cell, cell - 1, cell - 1);
    }

    const top = h - this.panel, share = this.front / this.total, bar = w - 28;
    c.fillStyle = '#c0c0c0';
    c.fillRect(0, top, w, this.panel);
    c.fillStyle = '#fff';
    c.fillRect(0, top, w, 1);
    c.font = '13px "Microsoft Sans Serif", Tahoma, sans-serif';
    c.textBaseline = 'middle';
    c.fillStyle = '#000';
    c.fillText(share < 1 ? `Defragmenting the groove... ${Math.floor(share * 100)}% complete` : 'Your groove is no longer fragmented.', 14, top + 13);
    c.fillStyle = '#808080';
    c.fillRect(13, top + 23, bar + 2, 16);
    c.fillStyle = '#fff';
    c.fillRect(14, top + 24, bar + 1, 15);
    c.fillStyle = '#000080';
    for (let x = 0; x < bar * share - 8; x += 11) c.fillRect(16 + x, top + 26, 9, 11);
    let x = 14;
    for (const [name, colour] of [['Messy', VIVID[1]], ['Tidy', VIVID[2]], ['Reading', '#00d400'], ['Writing', '#ff1a1a'], ['Silence', '#fff']]) {
      c.fillStyle = '#000';
      c.fillRect(x, top + 47, 11, 11);
      c.fillStyle = colour;
      c.fillRect(x + 1, top + 48, 9, 9);
      c.fillStyle = '#000';
      c.fillText(name, x + 16, top + 53);
      x += c.measureText(name).width + 32;
    }
  },
});

/* ---- Fatal groove: a blue screen in 80 columns of text. */
const hex = (n, size) => Math.floor(Math.abs(n)).toString(16).toUpperCase().padStart(size, '0').slice(-size);
function wrap(text, cols) {
  const lines = [''];
  for (const word of text.split(' ')) {
    if ((lines.at(-1) + word).length >= cols) lines.push('');
    lines[lines.length - 1] += word + ' ';
  }
  return lines;
}
BB.addVisualizer('Fatal groove', {
  kind: 'Nostalgia',
  hint: 'The numbers are real: beats so far, plus live bass and treble readings',
  start() { this.words = null; },
  draw(c, w, h, f) {
    const line = clamp(h / 23, 12, 30);
    c.font = `${line * .8}px "Lucida Console", Consolas, "Courier New", monospace`;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    const letter = c.measureText('M').width, cols = Math.min(72, Math.floor(w / letter) - 4), left = Math.floor((w - cols * letter) / 2);
    if (f.beat || !this.words) this.words = [
      ...wrap(`A fatal groove ${hex(f.beats, 2)} has occurred at 0028:${hex(f.low * 65535, 4)}${hex(f.high * 65535, 4)} in VXD KICKDRUM(01) + ${hex(f.mid * 1048575, 8)}. The current song will be continued.`, cols), '',
      ...wrap('*  Press any key to keep dancing.', cols),
      ...wrap('*  Press SPACE to pause the music. You will lose any unsaved moves.', cols),
    ];
    c.fillStyle = '#0000a8';
    c.fillRect(0, 0, w, h);
    const title = ' Boombox ';
    c.fillStyle = '#a8a8a8';
    c.fillRect(w / 2 - title.length * letter / 2, line, title.length * letter, line);
    c.fillStyle = '#0000a8';
    c.fillText(title, w / 2 - title.length * letter / 2, line * 1.55);
    c.fillStyle = '#fff';
    this.words.forEach((text, i) => c.fillText(text, left, line * (3.5 + i)));

    // Bars made of character cells, fading out through the old shading blocks.
    const top = line * (4.2 + this.words.length), base = h - line * 2.4, cell = line / 2, high = Math.floor((base - top) / cell);
    const bars = Math.floor(cols / 3), span = cols * letter / bars;
    for (let b = 0; b < bars; b++) {
      const level = f.bands[Math.round(b / (bars - 1) * 47)] * high;
      for (let y = 0; y < level; y++) {
        c.globalAlpha = level - y < 1 ? .35 : level - y < 2 ? .7 : 1;
        c.fillStyle = y > high * .7 ? '#ffff55' : y > high * .4 ? '#fff' : '#a8a8a8';
        c.fillRect(left + b * span, base - (y + 1) * cell, span - letter, cell - 1);
      }
    }
    c.globalAlpha = 1;
    c.fillStyle = '#fff';
    const prompt = BB.audio.live ? 'Press F for full screen, if you dare ' : 'Press SPACE to continue ';
    c.fillText(prompt + (f.time % 1 < .5 ? '_' : ''), w / 2 - prompt.length * letter / 2, h - line * 1.2);
  },
});
})();
