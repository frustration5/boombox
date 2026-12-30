/* The sound engine: plays a song and, 60 times a second, measures it.

     song -> equalizer -> delay -> analysers (the visualizers read these)
                       -> volume -> speakers

   With no song on, it measures what the rest of this PC is playing instead. That comes
   from js/outside.js.

   The analysers sit before the volume control, so the picture is just as lively
   when the sound is turned down. All they know is what is playing right now: not
   which song it is, or what comes next. */
(() => {
const BANDS = 48, LOW = 40, HIGH = 16000;
const EQ = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];

const player = new Audio();             // streams the song from the server, a piece at a time
let input, filters, delay, volume, spectrum, left, right;
const db = new Float32Array(1024), raw = new Float32Array(BANDS), ears = [40, 1000].map(from => ({ from, level: Array(5).fill(0), jumps: [] }));
let loudest = .3, sinceBeat = 0, hummed = 0;

const A = BB.audio = {
  ctx: null, everPlayed: false,
  onended: null, onchange: null,
  eqBands: EQ,

  /* What every visualizer gets to see. */
  frame: {
    bands: new Float32Array(BANDS),   // loudness of 48 pitches, low to high, 0 to 1
    wave: new Float32Array(1024),     // the shape of the sound right now, -1 to 1
    left: new Float32Array(1024), right: new Float32Array(1024),
    low: 0, mid: 0, high: 0,          // the bands averaged into three regions
    beat: false, beats: 0,            // did a beat land on this frame, and how many so far
    pulse: 0,                         // jumps to 1 on a beat, then fades
    time: 0,
  },

  load(url) { player.src = url; },
  unload() { player.pause(); player.removeAttribute('src'); player.load(); },
  play() {
    if (!this.ctx) build();
    this.ctx.resume();
    this.everPlayed = true;
    return player.play();             // fails if the file is missing or not really music
  },
  pause() { player.pause(); },
  stop() { player.pause(); this.seek(0); },
  seek(seconds) { if (this.duration) player.currentTime = BB.clamp(seconds, 0, this.duration - .05); },
  get playing() { return !player.paused && !player.ended && !player.error; },
  get live() { return this.playing || Boolean(BB.outside?.hears); },      // is there any real sound to show?
  get duration() { return Number.isFinite(player.duration) ? player.duration : 0; },
  get position() { return player.currentTime; },

  setVolume(v) { if (volume) volume.gain.setTargetAtTime(v * v, this.ctx.currentTime, .015); },
  setEq(gains) { filters?.forEach((f, i) => f.gain.setTargetAtTime(gains[i], this.ctx.currentTime, .02)); },

  measure(dt) {
    const f = this.frame;
    f.time += dt;
    if (this.live) listen(f, dt, !this.playing); else pretend(f, dt, this.everPlayed ? .3 : 1);
    f.pulse = f.beat ? 1 : f.pulse * Math.exp(-6 * dt);
    if (f.beat) f.beats++;
    const average = (from, to) => { let s = 0; for (let i = from; i < to; i++) s += f.bands[i]; return s / (to - from); };
    f.low = average(0, 11);      // up to about 150 Hz
    f.mid = average(16, 34);     // 300 Hz to 2.8 kHz
    f.high = average(37, 48);    // 4 kHz and up
    return f;
  },
};

player.onended = () => A.onended?.();
player.onerror = () => { if (player.currentTime) A.onended?.(); };      // damaged halfway through, so carry on with the next one
for (const type of ['play', 'pause', 'loadedmetadata', 'error', 'emptied']) player.addEventListener(type, () => A.onchange?.());

function build() {
  const ctx = A.ctx = new AudioContext();
  input = ctx.createMediaElementSource(player);
  filters = EQ.map(frequency => new BiquadFilterNode(ctx, { type: 'peaking', frequency, Q: 1.1 }));
  const last = filters.reduce((from, filter) => from.connect(filter), input);
  spectrum = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
  left = new AnalyserNode(ctx, { fftSize: 1024 });
  right = new AnalyserNode(ctx, { fftSize: 1024 });
  const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
  last.connect(delay = new DelayNode(ctx));
  delay.connect(spectrum);
  delay.connect(split);
  split.connect(left, 0);
  split.connect(right, 1);
  volume = new GainNode(ctx, { gain: BB.settings.volume ** 2 });
  last.connect(volume).connect(ctx.destination);
  A.setEq(BB.settings.eqOn ? BB.settings.eq : EQ.map(() => 0));
}

function listen(f, dt, outside) {
  // Sound takes a moment to reach the speakers, and much longer over Bluetooth. Noticing a
  // beat takes about 0.04 s, so hold back only what is left, and the two arrive together.
  const wait = BB.clamp((A.ctx?.outputLatency || 0) - .04, 0, .9);
  if (outside) BB.outside.read(f.left, f.right, db, Math.round(wait * BB.outside.rate));
  else {
    if (Math.abs(wait - delay.delayTime.value) > .02) delay.delayTime.value = wait;
    spectrum.getFloatFrequencyData(db);
    left.getFloatTimeDomainData(f.left);
    right.getFloatTimeDomainData(f.right);
  }
  for (let k = 0; k < db.length; k++) if (db[k] < -200) db[k] = -200;   // silence reads as -Infinity, which poisons any maths
  for (let i = 0; i < f.wave.length; i++) f.wave[i] = (f.left[i] + f.right[i]) / 2;

  // The FFT gives evenly spaced frequencies, but we hear pitch in octaves. So
  // regroup them: each band covers the same musical distance, not the same Hz.
  const hzPerBin = (outside ? BB.outside.rate : A.ctx.sampleRate) / (2 * db.length);
  let top = 0;
  for (let i = 0; i < BANDS; i++) {
    const lo = LOW * (HIGH / LOW) ** (i / BANDS) / hzPerBin, hi = LOW * (HIGH / LOW) ** ((i + 1) / BANDS) / hzPerBin;
    let level = -200;
    if (hi - lo < 1.5) {
      const k = (lo + hi) / 2, n = Math.floor(k);
      level = BB.mix(db[n], db[n + 1], k - n);
    } else {
      for (let k = Math.round(lo); k < hi; k++) level = Math.max(level, db[k]);
    }
    raw[i] = BB.clamp((level + 88) / 68 + i / BANDS * .12);
    top = Math.max(top, raw[i]);
  }
  // Automatic gain: compare with the loudest recent moment, so quiet songs still move.
  loudest = Math.max(top, loudest * .5 ** (dt / 6), .3);
  for (let i = 0; i < BANDS; i++) {
    const now = raw[i] / loudest, old = f.bands[i];
    f.bands[i] = now > old ? BB.mix(old, now, .7) : Math.max(now, old - dt * 1.5);
  }

  f.beat = hit(hzPerBin, dt);
}

/* Find the beat as it happens. A drum hit is a moment when the sound suddenly gets
   stronger, so see how far it jumps, and compare that with the last few seconds. Two
   ears listen separately, or a heavy bass would drown out the snare: one for the kick
   drum, and one for snares and claps, which stops below the hi-hats. To see how well that
   works, run "python Boombox.pyw --no-window" and open http://localhost:8098/tests/. */
function hit(hzPerBin, dt) {
  let found = false;
  for (const ear of ears) {
    let jump = 0;
    for (let i = 0; i < 5; i++) {                            // five bands, each half as wide again as the last
      const from = Math.round(ear.from * 1.5 ** i / hzPerBin), to = Math.max(from + 1, Math.round(ear.from * 1.5 ** (i + 1) / hzPerBin));
      let power = 0;
      for (let k = from; k < to; k++) power += 10 ** (db[k] / 10);
      const now = power ** .3;                               // ten times the power only sounds twice as loud
      jump += Math.max(0, now - ear.level[i]) / 5;
      ear.level[i] = BB.mix(ear.level[i], now, 1 - Math.exp(-10 * dt));
    }
    // The middle one of the recent jumps says how restless this music is. An average
    // wouldn't do: the drums themselves would push it up.
    const sorted = ear.jumps.toSorted((a, b) => a - b), middle = sorted[sorted.length >> 1] || 0, biggest = sorted.at(-1) || 0;
    if (jump > .002 && jump > middle * 7 && jump > biggest * .6) found = true;
    ear.jumps.push(jump);
    if (ear.jumps.length > 150) ear.jumps.shift();           // two and a half seconds' worth
  }
  sinceBeat += dt;
  if (!found || sinceBeat < .18) return false;
  sinceBeat = 0;
  return true;
}

/* With no song playing, hum a made-up signal so the screen isn't dead. */
function pretend(f, dt, amount) {
  const t = f.time, beat = Math.floor(t * 1.8), thump = (1 - t * 1.8 % 1) ** 3;
  f.beat = amount === 1 && beat !== hummed;
  hummed = beat;
  for (let i = 0; i < BANDS; i++) {
    const wander = .34 + .3 * Math.sin(i * .33 + t * 1.3) * Math.sin(t * .7 - i * .12);
    const goal = amount * BB.clamp(wander + (i < 11 ? thump * .55 : 0) + BB.rand(-.05, .05));
    f.bands[i] = BB.mix(f.bands[i], goal, .2);
  }
  for (let i = 0; i < 1024; i++) {
    const swell = amount * (.45 + .4 * thump);
    f.left[i] = swell * (.5 * Math.sin(i * .0184 + t * 3) + .28 * Math.sin(i * .049 - t * 4));
    f.right[i] = swell * (.5 * Math.sin(i * .0184 + t * 3 + 1.1) + .28 * Math.sin(i * .061 + t * 3.3));
    f.wave[i] = (f.left[i] + f.right[i]) / 2;
  }
}
})();
