/* The window: title bar, menus, message boxes, looks and keyboard. The page draws all of
   it. Moving, sizing and closing are asked of shell/window.py, which owns the real one. */
(() => {
const { $, make, settings: S, player: P, stage, show, places } = BB;

/* ---------------------------------------------------------------- The shell
   Missing when the page runs in an ordinary browser, which is handy while working on it. */
const webview = window.chrome?.webview;
if (webview) {
  const send = (what, more) => webview.postMessage({ do: what, ...more });
  BB.shell = { send };
  webview.addEventListener('message', ({ data }) => {
    if (data.handed) P.add('handed');                  // songs were dropped on the window, or opened from Explorer
    if ('full' in data) {
      document.body.classList.toggle('max', data.max || data.full);
      document.querySelector('[data-do=max]').ariaLabel = data.max ? 'Restore' : 'Maximize';
      stage.cover(data.full);
    }
  });
  for (const button of document.querySelectorAll('#title button')) button.onclick = () => send(button.dataset.do);
  // mousedown rather than click: once Windows starts moving the window, no click ever arrives
  $('title').addEventListener('mousedown', e => {
    if (!e.button && !e.target.closest('button')) send(e.detail === 2 ? 'max' : 'drag', e.detail === 2 ? {} : { edge: 2 });
  });
  for (const edge of document.querySelectorAll('[data-edge]')) edge.addEventListener('mousedown', e => { if (!e.button) send('drag', { edge: +edge.dataset.edge }); });
}
document.body.classList.toggle('framed', Boolean(webview));
BB.retitle = text => {
  if (text === document.title) return;
  document.title = text;
  BB.shell?.send('title', { text });                   // for the taskbar
};
const wake = () => document.body.classList.toggle('active', document.hasFocus());
addEventListener('focus', wake);
addEventListener('blur', wake);
wake();

addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dropping'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('dropping');
  const { files } = e.dataTransfer;
  if (!files.length) return;
  if (webview) webview.postMessageWithAdditionalObjects({ do: 'drop' }, files);        // a page can't see where files are, but the shell can
  else BB.tell('Dropping files only works in the Boombox window. In a browser, use Open files.');
});

/* -------------------------------------------------------------- Message boxes */
const box = $('box');
function dialog(title, ...content) {
  $('boxtitle').textContent = title;
  $('boxbody').replaceChildren(...content);
  if (!box.open) box.showModal();
}
BB.tell = text => dialog('Boombox', make('p', { textContent: text }));
$('boxok').onclick = () => box.close();

/* --------------------------------------------------------------------- Skins
   What they look like is in css/skins.css. These are the parts that Windows itself draws. */
const SKINS = {
  xp: { name: 'XP', about: 'Blue plastic and swooping curves', face: '#e6eef6', edge: '#2b5878', round: true },
  98: { name: '98', about: 'Grey, with a title bar that fades', face: '#c0c0c0', edge: null, round: false },
  95: { name: '95', about: 'Grey, and proud of it', face: '#c0c0c0', edge: null, round: false },
};
const swatches = ['xp', '98', '95'].map(skin => make('button', { type: 'button', value: skin, onclick: () => dress(skin) },
  make('img', { src: `art/skin-${skin}.svg`, alt: '' }), make('b', { textContent: SKINS[skin].name }), make('span', { textContent: SKINS[skin].about })));
$('skins').append(...swatches);

function dress(skin) {
  S.skin = SKINS[skin] ? skin : 'xp';
  document.documentElement.dataset.skin = S.skin;
  for (const swatch of swatches) swatch.ariaPressed = swatch.value === S.skin;
  const { face, edge, round } = SKINS[S.skin];
  BB.shell?.send('look', { face, edge, round });
  BB.save();
}

/* A 16 by 16 icon in the 16 colours every PC had. One letter per pixel. */
const VGA = { k: '#000', w: '#fff', g: '#c0c0c0', b: '#000080', C: '#00ffff', R: '#ff0000', Y: '#ffff00', N: '#00ff00' };
const ICON = `|....kkkkkkkk....|...kk......kk...|...k........k...|kkkkkkkkkkkkkkkk|kggggggggggggggk|kgkkkgYYYYgkkkgk|
  kkwwwkbbbbkwwwkk|kkwkwkbCCbkwkwkk|kkwwwkbbbbkwwwkk|kgkkkggggggkkkgk|kggggRgNgYgggggk|kkkkkkkkkkkkkkkk`;
{
  const canvas = make('canvas', { width: 16, height: 16 }), c = canvas.getContext('2d');
  ICON.split('|').forEach((row, y) => [...row.trim()].forEach((letter, x) => {
    if (VGA[letter]) { c.fillStyle = VGA[letter]; c.fillRect(x, y, 1, 1); }
  }));
  $('logo').src = canvas.toDataURL();
}

/* --------------------------------------------------------------------- Menus */
const MENUS = {
  File: () => [
    ['Open files…', () => P.add('files'), 'Ctrl+O'], ['Add a folder…', () => P.add('folder')], null,
    ['Clear the list', P.clear], ...(webview ? [null, ['Exit', () => BB.shell.send('close')]] : [])],
  View: () => [
    ...[...$('places').children].map(tab => [tab.textContent, tab.onclick, '', S.side && tab.ariaSelected === 'true']), null,
    ['Side panel', places.toggle, 'P', S.side], ['Full screen', stage.toggleFull, 'F']],
  Play: () => [
    [document.body.matches('.playing') ? 'Pause' : 'Play', P.toggle, 'Space'], ['Stop', P.stop, 'V'], null,
    ['Previous song', P.prev, 'Z'], ['Next song', () => P.next(), 'B'], null,
    ['Shuffle', () => P.flip('shuffle'), 'S', P.has('shuffle')], ['Repeat', () => P.flip('repeat'), 'R', P.has('repeat')], null,
    ['Mute', P.mute, 'M', !S.volume]],
  Tools: () => [
    ['Next picture', () => show.step(1), ']'], ['Previous picture', () => show.step(-1), '['], null,
    ['Equalizer', places.flipEq, 'E', S.eqOn], ['Follow what this PC plays', BB.outside.flip, '', S.outside]],
  Help: () => [['Shortcuts and tips', () => places.open('help'), 'F1']],
};
let popup = null, anchor = null;

/* Open a menu below a button (above it, at the bottom of the window), or at a point, for a right click. */
BB.menu = (button, items, point) => {
  shut();
  popup = make('div', { className: 'menu', role: 'menu' }, ...items.map(entry));
  document.body.append(popup);
  const { left, top, bottom } = button.getBoundingClientRect(), { offsetWidth: w, offsetHeight: h } = popup;
  const [x, y] = point ? [point.clientX, point.clientY] : [left, bottom + h > innerHeight ? top - h : bottom];
  popup.style.left = Math.max(2, Math.min(x, innerWidth - w - 2)) + 'px';
  popup.style.top = Math.max(2, Math.min(y, innerHeight - h - 2)) + 'px';
  anchor = button;
  anchor.classList.add('open');
  popup.querySelector('button').focus();
};
function entry(item) {
  if (!item) return make('hr');
  const [label, act, keycap = '', ticked] = item;
  return make('button', { type: 'button', role: 'menuitem', onclick: () => { const from = anchor; shut(); from.focus(); act(); } },
    make('span', { className: 'tick', textContent: ticked ? '✓' : '' }), make('span', { textContent: label }), make('span', { className: 'keycap', textContent: keycap }));
}
function shut() {
  popup?.remove();
  anchor?.classList.remove('open');
  popup = anchor = null;
}
for (const name in MENUS) {
  const button = make('button', { type: 'button', role: 'menuitem', ariaHasPopup: 'menu', textContent: name });
  button.onclick = () => (anchor === button ? shut() : BB.menu(button, MENUS[name]()));
  button.onpointerenter = () => { if (popup && anchor !== button) button.click(); };
  $('menubar').append(button);
}
addEventListener('pointerdown', e => { if (!e.target.closest('.menu, #menubar button')) shut(); }, true);
addEventListener('blur', shut);

/* ------------------------------------------------------------------ Keyboard */
const KEYS = [
  ['Space', 'Play or pause', P.toggle], ['Z', 'Previous song', P.prev], ['V', 'Stop', P.stop], ['B', 'Next song', () => P.next()],
  ['← →', 'Jump 5 seconds'], ['↑ ↓', 'Volume'], ['M', 'Mute', P.mute],
  ['S', 'Shuffle', () => P.flip('shuffle')], ['R', 'Repeat', () => P.flip('repeat')],
  ['[ ]', 'Previous or next picture'],
  ['E', 'Equalizer on or off', places.flipEq], ['F', 'Full screen', stage.toggleFull], ['P', 'Show or hide the side panel', places.toggle],
  ['Ctrl+F', 'Search your songs'], ['Alt+↑ ↓', 'Move the highlighted song'], ['Delete', 'Take it off the list'],
  ['F5', 'Load the page again, to see code you changed'], ['F12', 'Developer tools'],
];
const HOT = {
  arrowleft: () => P.nudge(-5), arrowright: () => P.nudge(5), arrowup: () => P.volume(S.volume + .05), arrowdown: () => P.volume(S.volume - .05),
  '[': () => show.step(-1), ']': () => show.step(1), f1: () => places.open('help'),
};
for (const [key, , act] of KEYS) if (act) HOT[key === 'Space' ? ' ' : key.toLowerCase()] = act;
$('keylist').append(...KEYS.map(([key, what]) => make('tr', {}, make('th', { textContent: key }), make('td', { textContent: what }))));

let clicked = false;                     // was the mouse used more recently than the Tab key?
addEventListener('pointerdown', () => { clicked = true; }, true);

addEventListener('keydown', e => {
  const key = e.key.toLowerCase();
  if (key === 'tab') clicked = false;
  if (box.open) return;                                                  // it handles Escape itself
  if (key === 'escape') {
    if (anchor) { const from = anchor; shut(); from.focus(); }
    else if (stage.full) stage.toggleFull();
    else if (e.target === $('find')) { $('find').value = ''; $('find').oninput(); $('find').blur(); }
    return;
  }
  if (anchor && key.startsWith('arrow')) {
    e.preventDefault();
    const by = key === 'arrowdown' || key === 'arrowright' ? 1 : -1, across = key === 'arrowleft' || key === 'arrowright';
    const list = [...(across ? $('menubar') : popup).querySelectorAll('button')];
    const next = list[(list.indexOf(across ? anchor : document.activeElement) + by + list.length) % list.length];
    return across ? next.click() : next.focus();
  }
  if (e.ctrlKey) {
    if (key === 'o') P.add('files');
    if (key === 'f') { places.open(S.place === 'library' ? 'library' : 'playing'); $('find').select(); }
    if ('ofpsugj'.includes(key)) e.preventDefault();                     // the browser's own ideas, like printing
    return;
  }
  if (e.altKey || !HOT[key] || e.target.closest('select, [type=search]')) return;
  const control = e.target.closest('button, input');
  if (key === ' ' && control) {
    if (!clicked || anchor) return;                                      // reached with Tab, so Space presses it
    control.blur();                                                      // left over from a click, so Space means play
  }
  if (key.startsWith('arrow') && e.target.closest('input:not(#seek)')) return;      // arrows already move it
  e.preventDefault();
  HOT[key]();
});

$('sceneprev').onclick = () => show.step(-1);
$('scenenext').onclick = () => show.step(1);
$('full').onclick = stage.toggleFull;

BB.window = { start() { dress(S.skin); } };
})();
