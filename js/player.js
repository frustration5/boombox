/* The song list, the transport buttons, the seek bar and the volume. */
(() => {
const { $, make, audio: A, settings: S, show } = BB;
let played = [];                 // for shuffle: what has already been on, oldest first
let sorted = '';                 // which column the list was just put in order of

const P = BB.player = {
  songs: [],                     // { id, name, title, artist, album, seconds, kbps, channels, kind, broken }
  at: -1,                        // the one in the player
  picked: 0,                     // the one that is highlighted
  get song() { return P.songs[P.at]; },
  guest: null,                   // someone else who is playing, like js/spotify.js. Then the buttons work for them

  /* Give a guest the stage: the name, the clocks and the buttons are theirs. null takes it back. */
  host(guest) {
    if (guest && A.playing) A.pause();
    P.guest = guest;
    present();
    refresh();
  },

  /* Put a song in the player without starting it. */
  load(i, from = 0) {
    const song = P.songs[i];
    P.at = P.picked = i;
    played = [...played.filter(id => id !== song.id), song.id];
    S.song = song.id;
    BB.save();
    A.load(`api/song/${song.id}#t=${from}`);
    present();
    refresh();
    rows[i].scrollIntoView({ block: 'nearest' });
  },
  async play(i = Math.max(0, P.at), auto = false) {
    const song = P.songs[i];
    if (!song) return;
    if (P.guest) { P.guest.leave(); P.host(null); }
    if (i !== P.at || song.broken) P.load(i);
    try {
      await A.play();
      mark(song, false);
    } catch (err) {
      if (P.song !== song || err.name !== 'NotSupportedError') return;      // another song was picked meanwhile
      mark(song, true);
      if (auto && P.songs.some(s => !s.broken)) return P.next(true);
      BB.tell(`Boombox can't play "${song.title}". The file may have moved, or be in a format it doesn't know.`);
    }
    refresh();
  },
  toggle() { if (P.guest) P.guest.toggle(); else if (A.playing) A.pause(); else if (P.songs.length) P.play(); else P.add('files'); },
  stop() { if (P.guest) { P.guest.leave(); P.host(null); } else A.stop(); },
  next(auto = false) {
    if (P.guest) return P.guest.next();
    const i = upNext();
    if (i >= 0) P.play(i, auto);
    else if (auto) A.stop();
    else P.play(0);
  },
  prev() {
    if (P.guest) return P.guest.prev();
    if (A.position > 3) return A.seek(0);                  // like a CD player: the first press starts it over
    let back = P.at - 1;
    if (S.shuffle) {
      played.pop();
      back = P.songs.findIndex(song => song.id === played.at(-1));
    }
    if (back >= 0) P.play(back); else A.seek(0);
  },
  nudge(seconds) { on().seek(on().position + seconds); },
  volume(v, theirs = false) {                              // theirs: the guest was turned up or down somewhere else, so it already knows
    S.volume = BB.clamp(v);
    A.setVolume(S.volume);
    BB.slide($('volume'), S.volume);
    $('mute').ariaPressed = !S.volume;
    if (!theirs) P.guest?.volume(S.volume);
    BB.save();
  },
  mute() { const was = P.loud || .7; P.loud = S.volume; P.volume(S.volume ? 0 : was); },
  has: name => on().has(name),                             // is shuffle or repeat on?
  flip(name) { if (P.guest) return P.guest.flip(name); S[name] = !S[name]; BB.save(); refresh(); },

  /* Add songs: "files" and "folder" open a Windows dialog, "handed" are the ones that
     were dropped on the window or opened from Explorer. */
  async add(what) {
    const dialog = what !== 'handed', { classList } = document.body;
    if (dialog && classList.contains('asking')) return;    // Windows can need seconds to show its dialog, so people click twice
    if (dialog) classList.add('asking');
    const found = await BB.api('add', what).finally(() => dialog && classList.remove('asking'));
    if (!found) return;                                    // they changed their mind
    if (!found.length) return BB.tell('There is no music in there. Boombox plays MP3, M4A, FLAC, OGG, Opus, WAV and WebM.');
    const have = new Set(P.songs.map(song => song.id)), fresh = found.filter(song => !have.has(song.id)).map(entry);
    P.songs.push(...fresh);
    list();
    keep();
    const first = P.songs.findIndex(song => song.id === found[0].id);
    if (what !== 'folder' || !A.playing) P.play(first);    // adding a folder shouldn't cut off what you're listening to
    readTags(fresh);
  },
  remove(i = P.picked) {
    const [song] = P.songs.splice(i, 1), current = i === P.at, { playing } = A;
    if (!song) return;
    if (current) P.at = -1; else if (i < P.at) P.at--;
    P.picked = Math.min(i, Math.max(0, P.songs.length - 1));
    list();
    keep();
    if (!current) return;
    if (!P.songs.length) empty(); else if (playing) P.play(P.picked, true); else P.load(P.picked);      // the next one moves up
  },
  clear() { P.songs = []; P.at = -1; list(); keep(); empty(); },
  move(by) {
    const a = P.picked, b = a + by, { songs } = P;
    if (!songs[a] || !songs[b]) return;
    [songs[a], songs[b]] = [songs[b], songs[a]];
    if (P.at === a) P.at = b; else if (P.at === b) P.at = a;
    P.picked = b;
    list();
    keep();
  },
  /* Put the whole list in order. Doing it again turns it around. Songs that are equal, like
     two from the same album, stay in the order they were. */
  sort(key) {
    const { song } = P, picked = P.songs[P.picked], way = sorted === key ? -1 : 1;
    const compare = (a, b, key) => (key === 'seconds' ? a[key] - b[key] : a[key].localeCompare(b[key], undefined, { numeric: true, sensitivity: 'base' }));
    P.songs.sort((a, b) => way * (compare(a, b, key) || (key === 'artist' ? compare(a, b, 'album') : 0)));
    P.at = P.songs.indexOf(song);
    P.picked = Math.max(0, P.songs.indexOf(picked));
    list();
    keep();
    sorted = way > 0 ? key : '';
  },

  draw() {
    const { song, duration, position } = on(), whole = BB.clock(duration || song?.seconds || 0), gone = BB.clock(seeking ? $('seek').value / 1000 * duration : position);
    BB.write('gone', gone);
    BB.write('whole', whole);
    BB.write('clock', `${gone} / ${whole}`);
    if (!seeking) BB.slide($('seek'), duration ? position / duration : 0);
    if (hearing !== BB.outside.hears) {                    // another program began to play, or fell silent
      hearing = BB.outside.hears;
      refresh();
    }
  },

  start(songs) {
    P.songs = songs.map(entry);
    P.volume(S.volume);
    list();
    // After F5, carry on where we were, so you hear and see a change right away.
    const { id = S.song, position, playing } = JSON.parse(sessionStorage.getItem('spot')) || {}, last = P.songs.findIndex(song => song.id === id);
    if (P.songs.length) P.load(Math.max(0, last), last < 0 ? 0 : position);
    if (playing) P.play();
    readTags(P.songs).catch(console.error);
  },
};

/* Who is on: the guest, or a song from the list? */
const own = {
  get song() { return P.song; }, get playing() { return A.playing; }, get position() { return A.position; }, get duration() { return A.duration; },
  get words() { return [P.song.kbps && `${P.song.kbps} Kbps`, P.song.kind, { 1: 'mono', 2: 'stereo' }[P.song.channels]].filter(Boolean).join(', '); },
  has: name => S[name], seek: seconds => A.seek(seconds),
};
const on = () => P.guest || own;
let shown = null, hearing = false;
function present() {
  const { song } = on();
  if (song === shown) return;
  shown = song;
  if (!song) return show.end();
  show.begin(song);
  announce(song);
}

addEventListener('pagehide', () => sessionStorage.setItem('spot', JSON.stringify({ id: P.song?.id, position: A.position, playing: A.playing })));

const entry = song => ({ ...song, title: song.name, artist: '', album: '', seconds: 0, broken: false });
const label = song => (song.artist ? `${song.artist} - ${song.title}` : song.title);
/* Save the list. Each save waits for the one before it, so the newest list always lands last. */
let saving = Promise.resolve();
const keep = () => { saving = saving.then(() => BB.api('save', { songs: P.songs.map(song => song.id) })).catch(console.error); };

function empty() {
  P.at = -1;
  A.unload();
  present();
}

/* What comes after this song? -1 means nothing does. */
function upNext() {
  const n = P.songs.length;
  if (!S.shuffle) return P.at + 1 < n ? P.at + 1 : S.repeat && n ? 0 : -1;
  const all = P.songs.map((_, i) => i);
  let left = all.filter(i => !played.includes(P.songs[i].id));
  if (!left.length && S.repeat) {                          // everything has had its turn, so start a new round
    played = played.slice(-1);
    left = all.filter(i => i !== P.at || n === 1);
  }
  return left[Math.floor(Math.random() * left.length)] ?? -1;
}

/* Names arrive after the songs do, because reading a big folder takes a while. */
async function readTags(songs) {
  for (let i = 0; i < songs.length; i += 40) {
    const some = songs.slice(i, i + 40), tags = await BB.api('tags', some.map(song => song.id));
    for (const song of some) {
      const { missing, ...facts } = tags[song.id];
      Object.assign(song, facts, { broken: missing });
      fill(song);
      if (song === on().song) announce(song);
    }
    refresh();
    count();
  }
}

/* Tell Windows what's on. The media keys and the volume pop-up use this. */
function announce({ id, title, artist, album, cover }) {
  navigator.mediaSession.metadata = new MediaMetadata({ title, artist, album, artwork: [{ src: cover || `api/cover/${id}` }] });
}
for (const [key, act] of Object.entries({ play: () => on().playing || P.toggle(), pause: () => on().playing && P.toggle(), stop: P.stop, previoustrack: P.prev, nexttrack: () => P.next() }))
  navigator.mediaSession.setActionHandler(key, act);

/* ------------------------------------------------------------------ The list
   Now Playing and the Media Library both show these rows. One squeezes them into a single
   line of text, the other spreads them over columns. That is all in css/app.css. */
const rows = $('tracks').children;

function list() {
  sorted = '';
  $('tracks').replaceChildren(...P.songs.map((_, i) => make('li', { role: 'option' },
    make('span', { textContent: `${i + 1}.` }), make('span', { className: 'name' }, make('span'), make('span')), make('span', { className: 'album' }), make('span', { className: 'length' }))));
  P.songs.forEach(fill);
  refresh();
  count();
}
function fill(song, i = P.songs.indexOf(song)) {
  const row = rows[i];
  if (!row) return;
  const [, name, album, length] = row.children;
  name.firstChild.textContent = song.title;
  name.lastChild.textContent = song.artist;
  album.textContent = song.album;
  length.textContent = song.seconds ? BB.clock(song.seconds) : '';
  row.title = label(song);
  row.hidden = !matches(song);
  row.classList.toggle('broken', Boolean(song.broken));
}
/* The line below the list. A few kinds of file don't say how long they are until you play them. */
function count() {
  const found = P.songs.filter(matches), all = P.songs.length, time = found.reduce((sum, song) => sum + song.seconds, 0);
  $('total').textContent = `${found.length < all ? `${found.length} of ` : ''}${all} ${all === 1 ? 'track' : 'tracks'} | Total Time: ${BB.clock(time)}`;
}
function mark(song, broken) {
  if (broken === song.broken) return;
  song.broken = broken;
  fill(song);
}
function matches(song) {                                   // every word has to be in there somewhere
  const text = `${song.title} ${song.artist} ${song.album}`.toLowerCase();
  return $('find').value.toLowerCase().split(' ').every(word => text.includes(word));
}
$('find').oninput = () => { P.songs.forEach(fill); count(); };
for (const button of $('columns').children) button.onclick = () => P.sort(button.dataset.sort);
/* A long list gets a scroll bar, which pushes its columns aside. Tell the headings how far. */
new ResizeObserver(() => $('columns').style.setProperty('--bar', `${$('tracks').offsetWidth - $('tracks').clientWidth}px`)).observe($('tracks'));

function refresh() {
  const picked = rows[P.picked], playing = P.guest ? null : rows[P.at];     // only touch rows that change: some people have thousands of songs
  for (const row of $('tracks').querySelectorAll('[aria-selected="true"]')) if (row !== picked) { row.ariaSelected = false; row.tabIndex = -1; }
  for (const row of $('tracks').querySelectorAll('.now')) if (row !== playing) row.classList.remove('now');
  if (picked && picked.ariaSelected !== 'true') { picked.ariaSelected = true; picked.tabIndex = 0; }
  playing?.classList.add('now');
  if (P.song && !P.song.seconds && A.duration) {           // now that it is open, the player knows
    P.song.seconds = A.duration;
    fill(P.song);
    count();
  }
  const { song, playing: busy, position, from } = on();
  $('empty').hidden = P.songs.length > 0 || Boolean(P.guest) || hearing;
  $('credits').hidden = !song;
  $('songtitle').textContent = song ? label(song) : '';
  $('songalbum').textContent = [song?.album, from && `from ${from}`].filter(Boolean).join(', ');
  $('state').textContent = (song ? [busy ? 'Playing' : position ? 'Paused' : 'Stopped', from, on().words].filter(Boolean).join(', ') : 'Ready') + (hearing && !busy ? ' | Following what this PC plays' : '');
  document.body.classList.toggle('playing', busy);
  $('play').ariaLabel = busy ? 'Pause' : 'Play';
  $('shuffle').ariaPressed = P.has('shuffle');
  $('repeat').ariaPressed = P.has('repeat');
  BB.retitle(song && busy ? `${label(song)} - Boombox` : 'Boombox');
}
A.onchange = refresh;
A.onended = () => P.next(true);

const rowAt = e => [...rows].indexOf(e.target.closest('li'));
$('tracks').addEventListener('click', e => {
  const i = rowAt(e), again = i === P.picked;
  if (i < 0) return;
  P.picked = i;
  refresh();
  rows[i].focus();
  if (e.pointerType === 'touch' && again) P.play(i);
});
$('tracks').addEventListener('dblclick', e => { if (rowAt(e) >= 0) P.play(rowAt(e)); });
$('tracks').addEventListener('contextmenu', e => {
  const i = rowAt(e);
  if (i < 0) return;
  P.picked = i;
  refresh();
  BB.menu(rows[i], [['Play', () => P.play(i), 'Enter'], null, ['Move up', () => P.move(-1), 'Alt+↑'], ['Move down', () => P.move(1), 'Alt+↓'], null, ['Remove from the list', () => P.remove(), 'Delete']], e);
  e.preventDefault();
});
$('tracks').addEventListener('keydown', e => {
  const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (by && e.altKey) P.move(by);
  else if (by) {
    let i = P.picked + by;
    while (rows[i]?.hidden) i += by;                       // skip what the search box is hiding
    if (rows[i]) P.picked = i;
    refresh();
  } else if (e.key === 'Enter') P.play(P.picked);
  else if (e.key === 'Delete') P.remove();
  else return;
  rows[P.picked]?.focus();
  e.preventDefault();
  e.stopPropagation();
});
for (const button of document.querySelectorAll('.files')) button.onclick = () => P.add('files');
for (const button of document.querySelectorAll('.folder')) button.onclick = () => P.add('folder');
$('add').onclick = () => BB.menu($('add'), [['Open files…', () => P.add('files'), 'Ctrl+O'], ['Add a folder…', () => P.add('folder')]]);
$('remove').onclick = () => P.remove();
$('clear').onclick = () => P.clear();

/* ------------------------------------------------------------- The transport */
$('play').onclick = P.toggle;
$('stop').onclick = P.stop;
$('next').onclick = () => P.next();
$('prev').onclick = P.prev;
$('shuffle').onclick = () => P.flip('shuffle');
$('repeat').onclick = () => P.flip('repeat');
$('volume').oninput = e => P.volume(e.target.value / 100);
$('mute').onclick = P.mute;

let seeking = false;
$('seek').oninput = e => {
  if (!on().duration) return;
  seeking = true;                                          // both clocks show where you would land
  BB.slide(e.target, e.target.value / 1000);
};
$('seek').onchange = e => {
  seeking = false;
  on().seek(e.target.value / 1000 * on().duration);
};
})();
