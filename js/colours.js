/* Palettes: a few key colours, dark to light, blended into 256 steps. Four are named after
   tubes of oil paint. The first one is mixed for each song. */
(() => {
const { clamp, mix } = BB;
const NAMED = {
  'Neon wave':         ['#04061a', '#25197a', '#6a45d8', '#3b8bea', '#45e0e6', '#eaffff'],
  'Cadmium sunset':    ['#0a0208', '#5b0d2a', '#c8281e', '#f26a1b', '#ffc814', '#fff7da'],
  'Ultramarine night': ['#03040f', '#17157a', '#2f49d8', '#3fa2ff', '#a6ecff', '#ffffff'],
  'Viridian':          ['#010b0a', '#05463f', '#0f8f72', '#53d99b', '#d9ffa8', '#ffffff'],
  'Quinacridone rose': ['#0c0214', '#4b0b5c', '#b01a86', '#f2508f', '#ffb59c', '#fff3e4'],
  'Green phosphor':    ['#000300', '#013d0a', '#04a52a', '#3dff5f', '#d6ffd9'],
  'Hot dog stand':     ['#000000', '#a80000', '#ff0000', '#ff8000', '#ffff00', '#ffffff'],
};
const OWN = 'From the song', ramps = {};
for (const name in NAMED) ramps[name] = ramp(NAMED[name].map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))));
ramps[OWN] = ramps['Neon wave'];                        // until there is a song

BB.colours = {
  names: [OWN, ...Object.keys(NAMED)],
  get now() { return ramps[BB.settings.colours] || ramps[OWN]; },
  get own() { return ramps[OWN]; },

  /* Mix this song's own palette. */
  fromCover(picture) {
    const hues = mainHues(picture);
    ramps[OWN] = blend(hues, hues.length ? 1 : .08);
  },
  /* No cover? Then its id picks a place on the colour wheel, the same one every time. */
  fromId(id) {
    const hue = parseInt(id.slice(0, 4), 16) / 65536 * 2 * Math.PI;
    ramps[OWN] = blend([hue, hue + 1.1], 1);
  },
};
BB.palette = () => BB.colours.now;

/* Line up some hues from dark to light. */
function blend(hues, strength) {
  const [a, b = a + .5, c = b] = hues;
  return ramp([[.1, .04, a], [.3, .13, a], [.52, .2, mix(a, b, .15)], [.7, .19, b], [.87, .13, c], [.98, .03, c]]
    .map(([light, chroma, hue]) => fromLch(light, chroma * strength, hue)));
}

/* Which hues does a picture use most? Shrink it, sort its pixels into 24 bins around
   the colour wheel, and take up to three bins that are well apart, darkest first. */
function mainHues(picture) {
  const size = 32, c = new OffscreenCanvas(size, size).getContext('2d'), bins = Array.from({ length: 24 }, () => ({ weight: 0, light: 0, x: 0, y: 0 }));
  c.drawImage(picture, 0, 0, size, size);
  const { data } = c.getImageData(0, 0, size, size);
  for (let i = 0; i < data.length; i += 4) {
    const [light, chroma, hue] = toLch(data[i], data[i + 1], data[i + 2]);
    if (chroma < .035) continue;                        // too grey to have an opinion
    const bin = bins[Math.floor((hue / (2 * Math.PI) + 1) * 24) % 24];
    bin.weight += chroma;
    bin.light += chroma * light;
    bin.x += chroma * Math.cos(hue);
    bin.y += chroma * Math.sin(hue);
  }
  const apart = (a, b) => Math.abs((a - b + 36) % 24 - 12), found = [];
  for (const [bin, at] of bins.map((bin, at) => [bin, at]).sort((a, b) => b[0].weight - a[0].weight)) {
    const enough = found.length ? found[0].bin.weight * .12 : size * size * .0015;
    if (bin.weight > enough && found.length < 3 && found.every(f => apart(f.at, at) >= 3)) found.push({ bin, at });
  }
  return found.map(f => f.bin).sort((a, b) => a.light / a.weight - b.light / b.weight).map(bin => Math.atan2(bin.y, bin.x));
}

/* OKLCH describes a colour the way an eye sees it: how light, how strong, which hue. */
function toLch(...rgb) {
  const [r, g, b] = rgb.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const l = Math.cbrt(.4122 * r + .5363 * g + .0514 * b), m = Math.cbrt(.2119 * r + .6807 * g + .1074 * b), s = Math.cbrt(.0883 * r + .2817 * g + .63 * b);
  const x = 1.978 * l - 2.4286 * m + .4506 * s, y = .0259 * l + .7828 * m - .8087 * s;
  return [.2105 * l + .7936 * m - .0041 * s, Math.hypot(x, y), Math.atan2(y, x)];
}
function fromLch(light, chroma, hue) {
  const x = chroma * Math.cos(hue), y = chroma * Math.sin(hue);
  const l = (light + .3963 * x + .2158 * y) ** 3, m = (light - .1056 * x - .0639 * y) ** 3, s = (light - .0895 * x - 1.2915 * y) ** 3;
  return [4.0767 * l - 3.3077 * m + .231 * s, -1.2684 * l + 2.6098 * m - .3413 * s, -.0042 * l - .7034 * m + 1.7076 * s]
    .map(v => Math.round(255 * clamp(v <= .0031 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)));
}

/* Blend key colours into 256 steps, in each format the visualizers need. */
function ramp(rgb) {
  const at = x => {
    const p = x * (rgb.length - 1), i = Math.min(Math.floor(p), rgb.length - 2);
    return rgb[i].map((c, k) => Math.round(mix(c, rgb[i + 1][k], p - i)));
  };
  const pack = ([r, g, b]) => (255 << 24 | b << 16 | g << 8 | r) >>> 0;
  const out = {
    css: [],                        // 'rgb(…)' strings for canvas drawing
    float: [],                      // [r, g, b] from 0 to 1 for WebGL
    packed: new Uint32Array(256),   // one number per colour for raw pixels
    loop: new Uint32Array(256),     // dark to light and back, so it can rotate
  };
  for (let i = 0; i < 256; i++) {
    const c = at(i / 255);
    out.css.push(`rgb(${c})`);
    out.float.push(c.map(v => v / 255));
    out.packed[i] = pack(c);
    out.loop[i] = pack(at(i < 128 ? i / 127 : (255 - i) / 127));
  }
  return out;
}
})();
