/* The stage: owns the canvases, draws one visualizer at a time and crossfades when it
   changes. The strip along the top says which one it is. */
(() => {
const { $ } = BB;
const box = $('stage'), screen = $('screen');
let active = null;

const stage = BB.stage = {
  get active() { return active; },
  get full() { return box.matches('.cover, :fullscreen'); },

  show(name) {
    const v = ready(name), old = active;
    if (!v || v === old) return;
    active = v;
    v.canvas.hidden = false;
    void v.canvas.offsetWidth;                      // let the browser notice before fading in
    v.canvas.classList.add('on');
    if (old) {
      old.canvas.classList.remove('on');
      setTimeout(() => { if (old !== active) old.canvas.hidden = true; }, 400);
    }
    stage.onchange?.();
  },

  draw(frame, dt) {
    if (!active || !box.checkVisibility()) return;  // the Media Library needs all the room
    paint(active, frame, dt);
    BB.write('scene', `${active.kind}: ${[active.name, active.detail?.()].filter(Boolean).join(' / ')}`);
  },

  /* A small copy of any picture, for the Visualizations page. */
  sample(v, onto, frame, dt) {
    if (v !== active) { if (!ready(v.name)) return; paint(v, frame, dt); }
    onto.drawImage(v.canvas, 0, 0, onto.canvas.width, onto.canvas.height);
  },

  toggleFull() {
    if (BB.shell) BB.shell.send('full');            // the window grows, then tells us to cover it
    else if (document.fullscreenElement) document.exitFullscreen();
    else box.requestFullscreen();
  },
  cover(on) { box.classList.toggle('cover', on); rest(); },
};

/* Find a visualizer and get it ready to draw at the current size. */
function ready(name) {
  const v = BB.visualizers.find(v => v.name === name) || BB.visualizers.find(v => v.name === 'Bars') || BB.visualizers[0];
  if (!v) return null;
  try {
    if (!v.canvas) open(v);
    fit(v);
  } catch (err) { return drop(v, err); }
  return v;
}
function paint(v, frame, dt) {
  if (!v.size) return;                              // the window is too small to have a size
  try { v.draw(v.ctx, v.w, v.h, frame, dt, BB.palette()); } catch (err) { drop(v, err); }
}
/* A broken scene leaves the show, and the show goes on. */
function drop(v, err) {
  console.error(`${v.name} stopped working:`, err);
  BB.visualizers.splice(BB.visualizers.indexOf(v), 1);
  if (v === active) stage.show('Bars');
  return null;
}

function open(v) {
  const canvas = BB.make('canvas', { hidden: true });
  // The chunky ones are so small that they draw faster without the graphics chip,
  // and this flag is how you ask for that.
  const ctx = v.gl ? canvas.getContext('webgl2', { alpha: false, antialias: false })
    : canvas.getContext('2d', { willReadFrequently: Boolean(v.width) });
  if (!ctx) throw new Error('no WebGL here');
  Object.assign(v, { canvas, ctx });
  screen.append(canvas);
}

/* Three kinds of canvas: chunky pixels for the 8-bit effects, a capped size for
   WebGL, and full screen resolution for everything with sharp edges or text. */
function fit(v) {
  const W = screen.clientWidth, H = screen.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2), size = `${W} ${H} ${dpr}`;
  if (!W || !H || v.size === size) return;
  const scale = v.width ? 1 / Math.max(1, Math.round(W / v.width)) : v.gl ? Math.min(dpr, 1280 / W) : dpr;
  v.canvas.width = Math.max(2, Math.round(W * scale));
  v.canvas.height = Math.max(2, Math.round(H * scale));
  const sharp = !v.gl && !v.width;
  if (sharp) v.ctx.scale(scale, scale);
  v.w = sharp ? W : v.canvas.width;
  v.h = sharp ? H : v.canvas.height;
  v.start(v.ctx, v.w, v.h);
  v.size = size;
}

let queued = false;
new ResizeObserver(() => {
  if (queued || !active) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; ready(active.name); });
}).observe(screen);

screen.addEventListener('pointerdown', e => {
  if (!active?.poke || e.button) return;
  const r = active.canvas.getBoundingClientRect();
  active.poke((e.clientX - r.left) / r.width * active.w, (e.clientY - r.top) / r.height * active.h);
});
screen.addEventListener('dblclick', () => {
  active?.unpoke?.();                               // the two clicks were meant for the window, not for the picture
  stage.toggleFull();
});

/* In full screen, hide the mouse pointer and the two strips when the mouse has been still for a while. */
let idle;
function rest() {
  box.classList.remove('idle');
  clearTimeout(idle);
  idle = setTimeout(() => box.classList.add('idle'), 2000);
}
box.addEventListener('pointermove', rest);
})();
