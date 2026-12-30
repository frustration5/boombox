/* The pages. The buttons on the left choose what the side panel shows. This file also has
   the equalizer. The songs are in js/player.js, the pictures in js/gallery.js and the skins
   in js/window.js. */
(() => {
const { $, make, audio: A, settings: S } = BB;
const tabs = [...$('places').children], pages = $('side').querySelectorAll('[role=tabpanel]'), desk = document.querySelector('main');

const places = BB.places = {
  open(name) {
    S.place = name;
    S.side = true;
    update();
  },
  toggle() {                                         // hide the side panel, so the picture gets its room
    S.side = !S.side;
    update();
  },
  start() {
    update();
    applyEq();
  },
};

function update() {
  const tab = tabs.find(tab => tab.dataset.place === S.place) || tabs[0], name = tab.textContent;
  for (const other of tabs) {
    other.ariaSelected = other === tab;
    other.tabIndex = other === tab ? 0 : -1;
  }
  for (const page of pages) page.hidden = page.id !== tab.dataset.page;
  $('sidetitle').textContent = S.place === 'playing' ? 'Now Playing List' : name;
  $('titletext').textContent = `Boombox - ${name}`;
  $('panel').ariaPressed = S.side;
  // The Media Library is the same list with room for columns, so there the picture steps aside.
  const wide = S.side && tab.dataset.place === 'library';
  desk.className = wide ? 'wide' : S.side ? '' : 'alone';
  desk.style.setProperty('--side', `${S.wide}px`);
  BB.save();
}

for (const tab of tabs) tab.onclick = () => places.open(tab.dataset.place);
$('places').addEventListener('keydown', e => {
  const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!by) return;
  const next = tabs[(tabs.indexOf(e.target.closest('button')) + by + tabs.length) % tabs.length];
  next.click();
  next.focus();
  e.preventDefault();
  e.stopPropagation();
});
$('panel').onclick = places.toggle;

/* Drag the line between the picture and the list. */
$('split').addEventListener('pointerdown', ({ target, pointerId, clientX }) => {
  const right = clientX + $('side').offsetWidth;
  target.setPointerCapture(pointerId);
  target.onpointermove = e => { S.wide = Math.round(BB.clamp(right - e.clientX, 240, innerWidth * .6)); update(); };
  target.onlostpointercapture = () => { target.onpointermove = null; };
});

/* ---------------------------------------------------------------- Equalizer
   Ten sliders, each a gentle hill or valley around one pitch. */
const PRESETS = {
  'Flat':            [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Subwoofer':       [9, 7, 3, 0, 0, 0, 0, 0, 0, 0],
  'Dance':           [7, 5, 1, 0, 0, -3, -4, -4, 0, 0],
  'Rock':            [5, 3, -3, -5, -2, 2, 5, 7, 7, 7],
  'Laptop speakers': [3, 6, 4, -2, -1, 1, 3, 5, 6, 7],
  'Telephone':       [-12, -12, -6, 4, 8, 5, -8, -12, -12, -12],
};
const sliders = A.eqBands.map(hz => {
  const slider = make('input', { type: 'range', min: -12, max: 12, step: 1, ariaLabel: `${hz} hertz`, oninput: () => { S.eq = sliders.map(s => +s.value); applyEq(); } });
  $('sliders').append(make('label', {}, make('div', {}, slider), hz < 1000 ? hz : hz / 1000 + 'k'));
  return slider;
});
$('preset').append(...[...Object.keys(PRESETS), 'My own'].map(name => make('option', { textContent: name })));

function applyEq() {
  sliders.forEach((slider, i) => { slider.value = S.eq[i]; });
  $('eqon').checked = S.eqOn;
  $('preset').value = Object.keys(PRESETS).find(name => PRESETS[name].join() === S.eq.join()) || 'My own';
  A.setEq(S.eqOn ? S.eq : S.eq.map(() => 0));
  BB.save();
}
$('preset').onchange = e => { S.eq = (PRESETS[e.target.value] || S.eq).slice(); applyEq(); };
places.flipEq = () => { S.eqOn = !S.eqOn; applyEq(); };
$('eqon').onchange = places.flipEq;
})();
