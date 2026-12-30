/* Test songs that come with an answer key. The house band in songs.js can play
   anything, so here it plays pop songs of every tempo, key and shape, plus a few
   awkward ones. Because we wrote them, we know exactly when each drum hit lands. */
BB.answers = (() => {
const { SONGS, render } = BB.houseBand();
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

const hits = (pattern, play) => [...pattern].forEach((ch, step) => ch === 'x' && play(step));
function dice(seed) {                                        // the same "random" numbers every time
  return () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const DRUMS = {
  rock:   { kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' },
  house:  { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' },
  trap:   { kick: 'x.....x...x.....', snare: '........x.......', hat: 'xxxxxxxxxxxxxxxx' },
  jungle: { kick: 'x.........x.....', snare: '....x..x.x..x...', hat: 'x.x.x.x.x.x.x.x.' },
};

/* form: one letter per section. i = intro, v = verse, c = chorus, b = bridge. */
function pop({ title, bpm, key, chords, drums, form, seed, wobble = 0 }) {
  const [tonic, mode] = key.split(' '), home = NAMES.indexOf(tonic), scale = SCALES[mode], rand = dice(seed);
  const note = (degree, base) => base + (home - base % 12 + 12) % 12 + scale[(degree % 7 + 7) % 7] + 12 * Math.floor(degree / 7);
  const bars = [...form].flatMap(part => Array(part === 'i' ? 4 : 8).fill(part));
  const lead = Array.from({ length: 32 }, () => (rand() < .62 ? Math.floor(rand() * 5) : null));
  const beat = 60 / bpm, intro = .3, kit = DRUMS[drums];
  // A live drummer is never quite even: the pace drifts, and every hit is a little off.
  const live = t => t + wobble * (Math.sin(t / 9) * .6 + (rand() - .5) * .012);
  const song = render({
    title, bpm, bars: bars.length + 1, intro, swing: 0,
    play(b, bar, at0, step) {
      const at = (n, s = 0) => live(at0(n, s)), part = bars[bar], d = chords[bar % chords.length];
      if (bar === bars.length) return b.note(at(bar), note(chords[0], 48), 1.5, { vol: .2, cut: 700, release: .8 });
      const loud = part === 'c' ? 1 : part === 'v' ? .7 : .55;
      [0, 2, 4].forEach((k, i) => b.note(at(bar), note(d + k, 52), step * 15, {
        vol: .07 * loud, detune: [-8, 8], cut: part === 'c' ? 2600 : 900, attack: .05, hold: .8, release: .3, pan: i - 1, hall: .3 }));
      if (part !== 'c') for (let s = 0; s < 16; s += 2) b.note(at(bar, s), note(d + [0, 2, 4, 2][s / 2 % 4], 64), step * 1.4, {
        wave: 'square', vol: .035, cut: 1800, hold: .2, pan: s % 4 ? .5 : -.5 });
      if (part === 'c' || part === 'b') lead.forEach((n, i) => {
        if (n !== null && i >> 3 === bar % 4) b.note(at(bar, i % 8 * 2), note(d + n, part === 'b' ? 76 : 64), step * 1.8, {
          vol: .13, detune: [-10, 10], cut: 3000, open: 1.8, hold: .5, release: .15, hall: .3 });
      });
      if (part === 'i' || part === 'b') return;
      hits(kit.kick, s => b.kick(at(bar, s), .85));
      hits(kit.snare, s => (part === 'c' ? b.clap(at(bar, s), .32) : b.snare(at(bar, s), .32)));
      hits(kit.hat, s => b.hat(at(bar, s), part === 'c' ? .14 : .08, part === 'c' ? .11 : .045));
      hits('x..x..x.x..x..x.', s => b.note(at(bar, s), note(d, 33), step * 2, { wave: 'triangle', vol: .32, cut: 600, hold: .6 }));
    },
  });
  return {
    ...song,
    beats: Array.from({ length: bars.length * 4 }, (_, i) => live(intro + i * beat)),
  };
}

/* The three demo songs from the first version of Boombox. */
function demo(i) {
  const s = SONGS[i], beat = 60 / s.bpm;
  return {
    ...render(s),
    beats: Array.from({ length: (s.bars - 1) * 4 }, (_, k) => s.intro + k * beat),
  };
}

const quiet = seconds => ({ left: new Float32Array(44100 * seconds), right: new Float32Array(44100 * seconds) });

return [
  ['Dial-Up Sunrise', () => demo(0)],
  ['Defrag Disco', () => demo(1)],
  ['Rolling Hills', () => demo(2)],
  ['Rock in G', () => pop({ bpm: 124, key: 'G major', chords: [0, 4, 5, 3], drums: 'rock', form: 'ivcvcbc', seed: 1 })],
  ['Slow rock in Eb', () => pop({ bpm: 76, key: 'Eb major', chords: [0, 5, 3, 4], drums: 'rock', form: 'ivcvc', seed: 2 })],
  ['House in F minor', () => pop({ bpm: 126, key: 'F minor', chords: [0, 5, 2, 6], drums: 'house', form: 'ivcbvc', seed: 3 })],
  ['Trap in C# minor', () => pop({ bpm: 142, key: 'C# minor', chords: [0, 0, 5, 6], drums: 'trap', form: 'ivcvcb', seed: 4 })],
  ['Jungle in E minor', () => pop({ bpm: 172, key: 'E minor', chords: [0, 3, 5, 6], drums: 'jungle', form: 'ivcvcbc', seed: 5 })],
  ['Live drummer in D', () => pop({ bpm: 104, key: 'D major', chords: [0, 3, 0, 4], drums: 'rock', form: 'ivcvcbc', seed: 6, wobble: 1 })],
  ['Ballad in Bb minor', () => pop({ bpm: 68, key: 'Bb minor', chords: [0, 5, 3, 4], drums: 'rock', form: 'ivcbc', seed: 7 })],
  ['Fast rock in A', () => pop({ bpm: 158, key: 'A major', chords: [0, 3, 4, 3], drums: 'rock', form: 'ivcvcbc', seed: 8 })],
  ['House in B', () => pop({ bpm: 118, key: 'B major', chords: [0, 4, 1, 3], drums: 'house', form: 'ivvcbc', seed: 9 })],
  // These have no drums, so Boombox should hardly ever flash.
  ['Silence', () => quiet(20)],
  ['Rain', () => { const s = quiet(40); for (let i = 0; i < s.left.length; i++) s.left[i] = s.right[i] = (Math.random() - .5) * .3; return s; }],
  ['Slow pads', () => render({ bpm: 60, bars: 14, intro: .2, swing: 0, play(b, bar, at) {
    [[53, 57, 60], [55, 59, 62], [52, 55, 59], [57, 60, 64]][bar % 4].forEach((n, i) => b.note(at(bar) + i * .7, n, 4.5, { vol: .1, detune: [-6, 6], cut: 800, attack: 1.6, hold: 1, release: 1.5, hall: .7 }));
  } })],
  ['Two seconds', () => { const s = quiet(2); for (let i = 0; i < s.left.length; i++) s.left[i] = s.right[i] = Math.sin(i * .06) * .3; return s; }],
];
})();
