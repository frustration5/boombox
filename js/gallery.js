/* The Visualizations page: every picture at once, small and alive. Drawing all of them on
   every frame would be too much, so they take turns, two at a time. */
(() => {
const { $, make, settings: S, stage, show } = BB;
let thumbs = [], turn = 0;

BB.gallery = {
  draw(frame, dt) {
    if (!S.side || S.place !== 'pictures' || stage.full) return;
    if (thumbs.length !== BB.visualizers.length) build();               // the first time, or after a broken picture has left
    for (const thumb of thumbs) {
      thumb.waited += dt;
      thumb.beat ||= frame.beat;                                        // nobody should miss a beat while waiting
    }
    for (let i = 0; i < 2 && thumbs.length; i++) {
      const thumb = thumbs[turn++ % thumbs.length];
      stage.sample(thumb.v, thumb.c, { ...frame, beat: thumb.beat }, Math.min(thumb.waited, .1));
      thumb.waited = 0;
      thumb.beat = false;
    }
  },
};

function build() {
  thumbs = [];
  $('gallery').replaceChildren(...BB.visualizers.map(small));
  mark();
}
function small(v) {
  const canvas = make('canvas', { width: 160, height: 100 });
  const button = make('button', { type: 'button', title: v.hint, onclick: () => show.pick(v.name) }, canvas, v.name);
  thumbs.push({ v, button, c: canvas.getContext('2d'), waited: 0, beat: false });
  return button;
}
function mark() {
  for (const { v, button } of thumbs) button.ariaPressed = v === stage.active;
  $('hint').textContent = stage.active.hint;
}
stage.onchange = mark;

$('colours').append(...BB.colours.names.map(name => make('option', { textContent: name })));
$('colours').onchange = e => { S.colours = e.target.value; BB.save(); };
BB.gallery.start = () => { $('colours').value = S.colours; };
})();
