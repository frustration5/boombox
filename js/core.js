/* Shared helpers. Everything hangs off one global, BB. index.html loads the files in
   order, so each one can use whatever the files before it added. */
window.BB = { visualizers: [] };

BB.$ = id => document.getElementById(id);
BB.clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
BB.mix = (a, b, t) => a + (b - a) * t;
BB.rand = (lo, hi) => lo + Math.random() * (hi - lo);
BB.clock = s => {                                       // 134 seconds is 02:14
  const two = n => String(Math.floor(n)).padStart(2, '0'), hours = Math.floor(s / 3600);
  return `${hours ? `${hours}:` : ''}${two(s / 60 % 60)}:${two(s % 60)}`;
};
BB.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Change some text, but only if it is different, so asking 60 times a second costs nothing. */
BB.write = (id, text) => { const el = BB.$(id); if (el.textContent !== text) el.textContent = text; };
/* How far along a slider is, so css/skins.css can colour that part of it. */
BB.slide = (slider, share) => { slider.value = share * slider.max; slider.style.setProperty('--at', share); };

/* make('button', { type: 'button', textContent: 'OK' }, child, child…) */
BB.make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

/* Ask the server in shell/server.py for something. With data, hand it something instead. */
BB.api = async (path, data) => {
  const reply = await fetch(`api/${path}`, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  if (!reply.ok) throw new Error(`The server said ${reply.status} to ${path}`);
  return reply.json();
};

/* Settings are kept by the server, in data/library.json. */
BB.settings = {
  skin: 'xp', scene: BB.calm ? 'Bars' : 'Warp', look: 0, colours: 'From the song',
  volume: .7, eq: Array(10).fill(0), eqOn: true, shuffle: false, repeat: true,
  place: 'playing', side: true, wide: 388, song: '', outside: true, spotify: false,
};
BB.restore = saved => {
  for (const key in BB.settings)
    if (typeof saved?.[key] === typeof BB.settings[key]) BB.settings[key] = saved[key];
};
let saving;
BB.save = () => {                                       // dragging a slider changes a setting many times a second, so wait for a pause
  clearTimeout(saving);
  saving = setTimeout(() => BB.api('save', { settings: BB.settings }).catch(console.error), 300);
};

/* A visualizer is an object with start(ctx, w, h) and draw(ctx, w, h, frame, dt, palette).
     kind    which family it belongs to
     hint    what the music is doing to the picture
     width   optional: draw at about this many pixels across, for chunky pixels
     gl      optional: true to get a WebGL2 context instead of a 2D one
     poke    optional: called with a position when someone clicks the picture
     unpoke  optional: takes back two pokes, because a double click was meant for the window
     detail  optional: returns a few words about what it is doing right now
     looks   optional: a list, if it comes in several looks. BB.settings.look says which one is on */
BB.addVisualizer = (name, v) => BB.visualizers.push({ name, ...v });
