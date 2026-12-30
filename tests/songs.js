/* The house band. There are no recordings in here: every sample is worked out below,
   44,100 times a second.
     drums   one character per sixteenth note: x = hit, . = rest
     tunes   one word per slot: a4 = play a note, - = hold it, . = rest */
BB.houseBand = () => {
const RATE = 44100, TAU = Math.PI * 2;
const SCALE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const hz = note => 440 * 2 ** ((note - 69) / 12);
function pitch(name) {                                       // 'a4' is MIDI note 69
  if (!/^[a-g][0-8]$/.test(name)) throw new Error(`"${name}" is not a note. Try a4, or - to hold, or . to rest.`);
  return 12 * (+name[1] + 1) + SCALE[name[0]];
}

const hits = (pattern, play) => [...pattern].forEach((ch, step) => ch === 'x' && play(step));

function tune(text, slot, play) {
  const words = text.trim().split(/[\s|]+/);
  words.forEach((word, i) => {
    if (word === '.' || word === '-') return;
    let hold = 1;
    while (words[i + hold] === '-') hold++;
    play(i * slot, pitch(word), hold * slot);
  });
}

/* Wave shapes. p is the position within one cycle, from 0 to 1, and d is how far it
   moves per sample. A saw or square wave jumps, and a bare jump makes harsh notes
   that aren't in the tune, so soft() rounds off the two samples next to it. */
const soft = (p, d) => {
  if (p < d) { p /= d; return p + p - p * p - 1; }
  if (p > 1 - d) { p = (p - 1) / d; return p * p + p + p + 1; }
  return 0;
};
const WAVES = {
  sawtooth(x, n, d, p) {
    for (let i = 0; i < n; i++) { x[i] += 2 * p - 1 - soft(p, d); p += d; if (p >= 1) p -= 1; }
  },
  square(x, n, d, p) {
    for (let i = 0; i < n; i++) { x[i] += (p < .5 ? 1 : -1) + soft(p, d) - soft(p < .5 ? p + .5 : p - .5, d); p += d; if (p >= 1) p -= 1; }
  },
  triangle(x, n, d, p) {
    for (let i = 0; i < n; i++) { x[i] += 1 - 4 * Math.abs(p - .5); p += d; if (p >= 1) p -= 1; }
  },
};

/* A resonant filter. Two memories chase the input; what they catch is the low end,
   what they miss is the high end. */
class Filter {
  constructor(freq, Q = .8) { this.a = this.b = this.band = this.high = 0; this.k = 1 / Q; this.tune(freq); }
  tune(freq) {
    const g = Math.tan(Math.PI * Math.min(freq, 18000) / RATE);
    this.c1 = 1 / (1 + g * (g + this.k));
    this.c2 = g * this.c1;
    this.c3 = g * this.c2;
  }
  low(x) {
    const d = x - this.b, band = this.c1 * this.a + this.c2 * d, low = this.b + this.c2 * this.a + this.c3 * d;
    this.a = 2 * band - this.a;
    this.b = 2 * low - this.b;
    this.band = band * this.k;
    this.high = x - this.band - low;
    return low;
  }
}

class Band {
  constructor(seconds, step) {
    const tape = () => new Float32Array(Math.ceil(seconds * RATE));
    this.music = [tape(), tape()];      // left and right
    this.drums = tape();
    this.toHall = tape();               // how much of each sound goes to the reverb
    this.toEcho = tape();
    this.duck = tape().fill(1);         // turns the music down whenever a kick lands
    this.dip = .7;
    this.step = step;
    this.sound = new Float32Array(RATE * 8);                 // scratch space for one note
    this.hits = [];                     // when a kick, snare or clap landed
  }

  /* Mix the note in the scratch space onto the tape. */
  pour(t, n, { vol, pan = 0, hall = 0, echo = 0 }) {
    const { sound, toHall, toEcho, music: [L, R] } = this, from = Math.round(t * RATE);
    const l = Math.cos((pan + 1) * Math.PI / 4) * vol, r = Math.sin((pan + 1) * Math.PI / 4) * vol;
    n = Math.min(n, L.length - from);
    for (let i = 0, j = from; i < n; i++, j++) {
      L[j] += sound[i] * l;
      R[j] += sound[i] * r;
      toHall[j] += sound[i] * vol * hall;
      toEcho[j] += sound[i] * vol * echo;
    }
  }

  /* One note: oscillators, then a low-pass filter, then a volume envelope. */
  note(t, note, len, { wave = 'sawtooth', detune = [0], cut = 4000, open = 1, attack = .005, hold = .6, release = .12, vol = .2, ...where }) {
    const { sound } = this, n = Math.min(sound.length, Math.ceil((len + release * 1.7) * RATE));
    sound.fill(0, 0, n);
    detune.forEach((cents, i) => WAVES[wave](sound, n, hz(note + cents / 100) / RATE, i ? Math.random() : 0));

    const filter = new Filter(cut * open), sweep = Math.max(.05, len * .6) * RATE;
    const rise = attack * RATE, held = len * RATE, settle = 1 / (.12 * RATE), fade = 3 / (release * RATE);
    for (let i = 0, level = 0; i < n; i++) {
      if (open !== 1 && i % 32 === 0) filter.tune(cut * open ** Math.max(0, 1 - i / sweep));
      level = i < rise ? i / rise : i < held ? level + (hold - level) * settle : level - level * fade;
      sound[i] = filter.low(sound[i]) * level;
    }
    this.pour(t, n, { ...where, vol: vol / Math.sqrt(detune.length) });
  }

  /* A bell or electric piano: one sine wave wobbling another, the trick inside most
     1980s keyboards. ratio sets the colour, bite how bright the strike is. */
  bell(t, note, len, { ratio = 3, bite = .9, vol = .2, hall = .3, ...where }) {
    const { sound } = this, n = Math.min(sound.length, Math.ceil(len * RATE));
    const speed = TAU * hz(note) / RATE, fall = .001 ** (1 / n), dull = .03 ** (1 / (n * .7));
    for (let i = 0, level = 1; i < n; i++, level *= fall, bite *= dull)
      sound[i] = Math.sin(i * speed + bite * Math.sin(i * speed * ratio)) * level * Math.min(1, i / 180);
    this.pour(t, n, { ...where, vol, hall });
  }

  /* Drums are filtered noise that dies away quickly. */
  burst(t, len, vol, type, freq, Q) {
    const { drums } = this, filter = new Filter(freq, Q), from = Math.round(t * RATE);
    const n = Math.min(len * RATE, drums.length - from), fall = .001 ** (1 / (len * RATE));
    for (let i = 0; i < n; i++, vol *= fall) {
      filter.low(Math.random() * 2 - 1);
      drums[from + i] += filter[type] * vol;
    }
  }
  snare(t, vol) { this.hits.push(t); this.burst(t, .19, vol, 'band', 2100, .5); this.burst(t, .09, vol, 'band', 330, .9); }
  clap(t, vol) { this.hits.push(t); for (const late of [0, .012, .025]) this.burst(t + late, late ? .17 : .02, vol, 'band', 1300, 1.1); }
  hat(t, vol, len = .045) { this.burst(t, len, vol, 'high', 7800); }
  crash(t) { this.burst(t, 1.8, .2, 'high', 5200); }

  /* A kick is a sine wave that falls from 165 Hz to 48 Hz in a blink. */
  kick(t, vol = .9) {
    const { drums, duck, dip } = this, from = Math.round(t * RATE), fall = .001 ** (1 / (.34 * RATE));
    this.hits.push(t);
    this.burst(t, .02, vol * .25, 'high', 2000);
    for (let i = 0, j = from, at = 0; i < RATE * .4 && j < drums.length; i++, j++, vol *= fall) {
      const s = i / RATE;
      at += (48 + 117 * Math.exp(-s / .028)) / RATE;
      drums[j] += Math.sin(at * TAU) * vol;
      duck[j] = Math.min(duck[j], 1 - (1 - dip) * Math.min(1, s / .004) * Math.exp(-Math.max(0, s - .05) / .07));
    }
  }

  riser(t, len, vol = .16) {
    const { drums } = this, filter = new Filter(300, 1.4), from = Math.round(t * RATE), n = len * RATE;
    for (let i = 0; i < n; i++) {
      if (i % 32 === 0) filter.tune(300 * 23 ** (i / n));
      filter.low(Math.random() * 2 - 1);
      drums[from + i] += filter.band * vol * .01 ** (1 - i / n);
    }
  }

  /* Each phone key is two sine waves at once, one for its row and one for its column. */
  dial(t, digits) {
    const beep = (freq, start, len, vol) => {
      const from = Math.round(start * RATE), n = Math.round(len * RATE);
      for (let i = 0; i < n; i++) this.drums[from + i] += Math.sin(i * freq / RATE * TAU) * vol * Math.min(1, i / 90, (n - i) / 90);
    };
    [...digits].forEach((d, i) => {
      const key = d === '0' ? 10 : d - 1;
      beep([697, 770, 852, 941][Math.floor(key / 3)], t + i * .14, .09, .07);
      beep([1209, 1336, 1477][key % 3], t + i * .14, .09, .07);
    });
    t += digits.length * .14 + .25;
    beep(2100, t, .4, .05);
    for (let i = 0; i < 26; i++) beep(i % 2 ? 1200 : 1650 + (i % 5) * 150, t + .5 + i * .026, .024, .04);
    this.burst(t + 1.15, .9, .16, 'band', 1700, .9);
  }

  /* Echo, reverb and ducking, then squash the peaks so nothing clips. */
  master() {
    const { music, drums, duck, toHall, toEcho } = this, n = drums.length;
    const gap = Math.round(this.step * 3 * RATE), echo = [new Float32Array(n), new Float32Array(n)];
    for (let i = gap; i < n; i++) {                          // echoes bounce left, right, left…
      echo[0][i] = toEcho[i - gap] + echo[1][i - gap] * .45;
      echo[1][i] = echo[0][i - gap] * .8;
    }
    let peak = 0;
    const sides = [0, 1].map(side => {
      const out = music[side], room = reverb(toHall, side);
      for (let i = 0; i < n; i++) {
        out[i] = Math.tanh((out[i] + echo[side][i] + room[i] * .09) * duck[i] + drums[i]);
        peak = Math.max(peak, Math.abs(out[i]));
      }
      return out;
    });
    for (const out of sides) for (let i = 0; i < n; i++) out[i] *= .9 / peak;
    return sides;
  }
}

/* Reverb: sound bouncing around a room is just echoes, too many to count. Six
   delays of unrelated lengths feed back into themselves, then two more smear the
   result. The right ear gets slightly longer delays, which makes the room wide. */
function reverb(input, side) {
  const n = input.length, out = new Float32Array(n);
  for (const size of [1557, 1617, 1491, 1422, 1277, 1356]) {
    const line = new Float32Array(size + side * 23);
    for (let i = 0, at = 0, dull = 0; i < n; i++) {
      const y = line[at];
      dull = y * .72 + dull * .28;                           // walls soak up treble
      line[at] = input[i] + dull * .87;
      if (++at === line.length) at = 0;
      out[i] += y;
    }
  }
  for (const size of [556, 225]) {
    const line = new Float32Array(size + side * 23);
    for (let i = 0, at = 0; i < n; i++) {
      const y = line[at];
      line[at] = out[i] + y * .5;
      out[i] = y - out[i];
      if (++at === line.length) at = 0;
    }
  }
  return out;
}

/* play() adds one bar at a time. */
const SONGS = [
  {
    title: 'Dial-Up Sunrise', bpm: 112, bars: 33, intro: 3.3, swing: 0,
    chords: [[53, 57, 60, 64], [55, 59, 62, 64], [52, 55, 59, 62], [55, 57, 60, 64],
             [53, 57, 60, 64], [55, 59, 62, 64], [55, 60, 64, 67], [55, 60, 64, 67]],
    roots: [41, 43, 40, 45, 41, 43, 48, 48],
    melody: `
      a4 . c5 . e5 - d5 c5 | d5 - - b4 . g4 . a4 | b4 . d5 . g5 - e5 d5 | e5 - - c5 . a4 . . |
      a4 . c5 . e5 - g5 a5 | b5 - g5 - d5 - e5 d5 | c5 - - - . g4 c5 e5 | g5 - - - - - . .`,
    play(b, bar, at, step) {
      const chord = this.chords[bar % 8], root = this.roots[bar % 8];
      if (bar === 0) { b.dip = .82; b.dial(.15, '5550198'); }
      if (bar === 32) return [48, 55, 60, 64, 71].forEach((n, i) => b.bell(at(bar, i * .5), n, 3.4, { vol: .12, hall: .6 }));

      chord.forEach((n, i) => b.note(at(bar), n, step * 15, {
        vol: .06, detune: [-9, 9], cut: 950, attack: .25, hold: .9, release: .7, pan: (i - 1.5) * .4, hall: .5 }));
      [0, 1, 2, 3, 2, 1, 2, 3].forEach((k, i) => b.note(at(bar, i * 2), chord[k] + 12, step * 1.5, {
        wave: 'square', vol: .045, cut: 2400, hold: .25, pan: i % 2 ? .5 : -.5, echo: .4 }));

      if (bar === 8 || bar === 24) tune(this.melody, 2, (s, n, len) => {
        b.bell(at(bar, s), n, step * len + .5, { vol: .17, ratio: 3, bite: .9, hall: .4, echo: .2 });
        if (bar === 24 && s >= 64) b.bell(at(bar, s), n + 12, step * len + .3, { vol: .05, hall: .5 });
      });
      if (bar === 16) tune('e5 - - - c5 - - - | d5 - - - b4 - - - | b4 - - - g4 - - - | c5 - - - - - . .', 2, (s, n, len) =>
        b.bell(at(bar, s), n, step * len + .8, { vol: .14, ratio: 2, bite: .7, hall: .7, echo: .3 }));

      if (bar < 4) return;
      hits('x.x.x.x.x.x.x.x.', s => b.hat(at(bar, s), s % 4 ? .09 : .14));
      if (bar >= 16 && bar < 20) return;                     // the drums take a breath
      hits('x.......x.x.....', s => b.kick(at(bar, s), .8));
      hits('....x.......x...', s => b.snare(at(bar, s), .4));
      hits('x..x..x...x.....', s => b.note(at(bar, s), root, step * 2.2, { wave: 'triangle', vol: .3, cut: 700, hold: .5 }));
    },
  },
  {
    title: 'Defrag Disco', bpm: 134, bars: 41, intro: .1, swing: 0,
    chords: [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]],
    roots: [45, 41, 48, 43],
    hook: `
      a4 . . c5 . . e5 . . e5 . d5 . c5 . . | a4 . . c5 . . f5 . . e5 . d5 . c5 . . |
      g4 . . c5 . . e5 . . e5 . d5 . c5 . . | b4 . . d5 . . g5 . . f5 . e5 . d5 . .`,
    play(b, bar, at, step) {
      const chord = this.chords[bar % 4], root = this.roots[bar % 4], breakdown = bar >= 16 && bar < 24;
      const bright = bar < 8 ? 500 + bar * 260 : breakdown ? 700 + (bar - 16) * 420 : 3200;
      if (bar === 0) b.dip = .35;
      if ([8, 24, 32, 40].includes(bar)) b.crash(at(bar));
      if (bar === 40) {
        b.kick(at(bar));
        return b.note(at(bar), 45, 2, { vol: .3, detune: [-7, 7], cut: 600, open: 3, release: 1, hall: .3 });
      }

      for (let s = 0; s < 16; s++) b.note(at(bar, s), chord[s % 3] + (s % 6 < 3 ? 12 : 24), step * .8, {
        wave: 'square', vol: .04, cut: bright, open: 1.6, hold: .2, pan: Math.sin(s * 1.3) * .6, echo: .25 });
      if (breakdown || bar >= 24) chord.forEach((n, i) => b.note(at(bar), n, step * 15.5, {
        vol: .075, detune: [-12, 0, 12], cut: breakdown ? bright : 1500, attack: .06, hold: .9, release: .3, pan: i - 1, hall: .4 }));
      if ([8, 12, 24, 28, 32, 36].includes(bar)) tune(this.hook, 1, (s, n) => {
        const lead = { vol: .15, detune: [-14, -5, 5, 14], cut: 2600, open: 2.2, hold: .5, release: .16, hall: .25, echo: .3 };
        b.note(at(bar, s), n, step * 1.8, lead);
        if (bar >= 32) b.note(at(bar, s), n + 12, step * 1.8, { ...lead, vol: .08 });
      });

      if (bar === 20) b.riser(at(bar), step * 64);
      if (bar === 22) for (let s = 0; s < 32; s += s < 16 ? 2 : 1) b.snare(at(bar, s), .08 + s * .009);
      if (breakdown) return;
      hits('x...x...x...x...', s => b.kick(at(bar, s)));
      hits('..x...x...x...x.', s => b.hat(at(bar, s), .15, .13));
      if (bar < 4) return;
      hits('..x...x...x...x.', s => b.note(at(bar, s), root, step * 1.7, { vol: .3, cut: 420, open: 4, hold: .5 }));
      hits('x.xxx.xxx.xxx.xx', s => b.hat(at(bar, s), .06));
      if (bar >= 8) hits('....x.......x...', s => b.clap(at(bar, s), .3));
    },
  },
  {
    title: 'Rolling Hills', bpm: 92, bars: 29, intro: .2, swing: .17,
    chords: [[53, 57, 60, 64], [53, 57, 59, 64], [52, 55, 59, 62], [55, 59, 60, 64]],
    roots: [38, 43, 36, 45],
    melody: `
      e5 - d5 c5 - a4 . . | g4 - a4 - . . b4 . | c5 - d5 e5 - g5 . . | e5 - - - . . . . |
      a5 - g5 e5 - d5 . . | e5 - d5 - . b4 . . | c5 - d5 - e5 - g4 - | a4 - - - - - . .`,
    play(b, bar, at, step) {
      const chord = this.chords[bar % 4], root = this.roots[bar % 4], last = bar % 4 === 3;
      if (bar === 0) b.dip = .85;
      if (bar === 28) return [45, 55, 59, 60, 64, 71].forEach((n, i) =>
        b.bell(at(bar, i * .4), n, 3.2, { vol: .1, ratio: 1, bite: 1, hall: .6 }));

      hits('x.....x....x....', s => chord.forEach((n, i) => b.bell(at(bar, s), n, step * (s ? 5 : 7), {
        vol: s ? .06 : .09, ratio: 1, bite: 1.2, pan: (i - 1.5) * .35, hall: .35 })));
      chord.forEach((n, i) => b.note(at(bar), n + 12, step * 15.5, {
        wave: 'triangle', vol: .035, detune: [-6, 6], cut: 1600, attack: .7, hold: 1, release: 1, pan: 1.5 - i, hall: .8 }));
      for (let i = 0; i < 9; i++) b.burst(at(bar, Math.random() * 16), .006, .05, 'high', 3000);   // vinyl dust
      if (bar === 12 || bar === 20) tune(this.melody, 2, (s, n, len) => b.note(at(bar, s), n, step * len, {
        wave: 'triangle', vol: .17, detune: [-4, 4], cut: 2600, attack: .03, hold: .8, release: .3, hall: .4, echo: .25 }));

      if (bar < 4) return;
      hits(last ? 'x......x..x..x..' : 'x......x..x.....', s => b.kick(at(bar, s), .85));
      hits(last ? '....x..x....x..x' : '....x.......x...', s => b.snare(at(bar, s), s === 4 || s === 12 ? .38 : .12));
      hits('x.xxx.x.x.xxx.x.', s => b.hat(at(bar, s), s % 4 ? .07 : .12));
      hits('x......x..x.....', s => b.note(at(bar, s), root, step * (s ? 2.6 : 5), { wave: 'triangle', vol: .34, cut: 420, hold: .7 }));
      if (bar >= 20) for (let s = 0; s < 16; s += 2) b.note(at(bar, s), chord[(s / 2 * 3) % 4] + 24, step, {
        wave: 'triangle', vol: .04, cut: 3000, hold: .2, pan: s % 4 ? .7 : -.7, echo: .5 });
    },
  },
];

const stepOf = song => 15 / song.bpm;                        // seconds per sixteenth note
const lengthOf = song => song.intro + song.bars * 16 * stepOf(song) + 2;

function render(song) {
  const step = stepOf(song), band = new Band(lengthOf(song), step);
  const at = (bar, s = 0) => song.intro + (bar * 16 + s + (s % 2 === 1 ? song.swing : 0)) * step;
  for (let bar = 0; bar < song.bars; bar++) song.play(band, bar, at, step);
  const [left, right] = band.master();
  return { left, right, rate: RATE, hits: [...new Set(band.hits)].sort((a, b) => a - b) };
}
return { SONGS, render };
};
