/* The sound from outside: whatever else this PC is playing, like Spotify or a video.
   shell/listen.py sends it as plain numbers. Only the last second is kept, to look at, and
   it never goes to the speakers, because that is where it came from. */
(() => {
const RATE = 48000, SIZE = 2048;                       // samples a second, and how many to look at in one go
const ears = [new Float32Array(RATE), new Float32Array(RATE)];     // left and right: round and round, the newest over the oldest
let at = 0, spare = new Uint8Array(0), line = null, noise = -Infinity, loudest = 0;

const O = BB.outside = {
  rate: RATE,
  /* Is there anything to hear? A pause between two songs doesn't count as silence yet. */
  get hears() { return BB.settings.outside && performance.now() - noise < 1500; },

  start() {
    BB.$('outside').checked = BB.settings.outside;
    if (BB.settings.outside) follow();
  },
  flip() {
    BB.settings.outside = !BB.settings.outside;
    BB.save();
    line?.abort();
    O.start();
  },

  /* Fill in the shape of the sound, and how loud each pitch is in decibels. "ago" looks back a few samples.
     This sound has already been turned down by whoever plays it, so turn it back up. */
  read(left, right, db, ago) {
    const gain = 1 / Math.max(loudest, .002);
    latest(ears[0], left, ago, gain);
    latest(ears[1], right, ago, gain);
    for (let i = 0; i < SIZE; i++) {
      const j = (at - ago - SIZE + i + 2 * RATE) % RATE;
      re[MIRROR[i]] = (ears[0][j] + ears[1][j]) / 2 * gain * FADE[i];
    }
    im.fill(0);
    transform();
    for (let k = 0; k < db.length; k++) db[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / SIZE);
  },
};

async function follow() {
  const { signal } = line = new AbortController();
  while (!signal.aborted) {
    try {
      const reader = (await fetch(`api/listen/${RATE}`, { signal })).body.getReader();
      for (let piece; !(piece = await reader.read()).done;) keep(piece.value);
    } catch (err) {
      if (!signal.aborted) console.warn('Lost the sound of this PC:', err.message);
    }
    await new Promise(done => setTimeout(done, 2000));               // then try again
  }
}

/* A piece can end in the middle of a sample. Keep what is left over for the next one. */
function keep(bytes) {
  const all = new Uint8Array(spare.length + bytes.length);
  all.set(spare);
  all.set(bytes, spare.length);
  const whole = all.length - all.length % 8, samples = new Float32Array(all.buffer, 0, whole / 4);
  spare = all.slice(whole);
  let loud = 0;
  for (let i = 0; i < samples.length; i += 2) {
    ears[0][at] = samples[i];
    ears[1][at] = samples[i + 1];
    at = (at + 1) % RATE;
    loud = Math.max(loud, Math.abs(samples[i]), Math.abs(samples[i + 1]));
  }
  // While Boombox plays a song itself, that song is what we hear, so it doesn't count.
  loudest = O.hears ? Math.max(loud, loudest * .5 ** (samples.length / 2 / RATE / 2)) : loud;      // after something loud, forget half of it every 2 seconds
  if (loud > .0002 && !BB.audio.playing) noise = performance.now();
}
BB.$('outside').onchange = O.flip;
addEventListener('pagehide', () => line?.abort());
function latest(ear, into, ago, gain) {
  for (let i = 0, from = at - ago - into.length + 2 * RATE; i < into.length; i++) into[i] = ear[(from + i) % RATE] * gain;
}

/* The Fourier transform: which pitches is this sound made of? The browser has one, but only
   for sound that it plays itself. This is the famous fast way. It splits the samples into
   ever smaller groups (MIRROR is the order that ends up in), then joins them two by two.
   FADE softens both ends of the piece, because a sudden cut would sound like a click. */
const re = new Float32Array(SIZE), im = new Float32Array(SIZE), turn = i => 2 * Math.PI * i / SIZE;
const FADE = Float32Array.from(re, (_, i) => .42 - .5 * Math.cos(turn(i)) + .08 * Math.cos(2 * turn(i)));
const COS = Float32Array.from(re, (_, i) => Math.cos(turn(i))), SIN = Float32Array.from(re, (_, i) => Math.sin(turn(i)));
const MIRROR = Uint16Array.from(re, (_, i) => { let back = 0; for (let bit = 1; bit < SIZE; bit *= 2) back = back * 2 + (i & bit ? 1 : 0); return back; });

function transform() {
  for (let half = 1; half < SIZE; half *= 2)
    for (let start = 0; start < SIZE; start += 2 * half)
      for (let i = 0; i < half; i++) {
        const a = start + i, b = a + half, w = i * SIZE / (2 * half);
        const x = re[b] * COS[w] + im[b] * SIN[w], y = im[b] * COS[w] - re[b] * SIN[w];
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
}
})();
