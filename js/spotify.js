/* Spotify, through Soloist: Spotify's own player without a window. shell/soloist.py starts
   it, and it plays the sound itself. All we get is what's on, and all we send is what the
   buttons ask for, as small messages over a WebSocket, a line that stays open both ways:
     https://developer.spotify.com/documentation/soloist/reference/websocket-api
   While it plays, it is the guest of js/player.js. The pictures hear it through js/outside.js. */
(() => {
const { $, make, settings: S, player: P } = BB;
const NOTHING = { loggedIn: false, active: false, status: 'idle', item: null, tier: '', options: {}, clock: { position_ms: 0, timestamp_ms: 0, speed: 0 } };
let now = { ...NOTHING }, line = null, stand = {}, going = false, note = '', busy = false;
let loudness = null, wish = 0, waiting = 0, touched = 0;

const Z = BB.spotify = {
  /* ------------------------------------------- What a guest of the player needs */
  song: null, from: 'Spotify',
  get playing() { return going; },
  get duration() { return Z.song?.seconds || 0; },
  get position() {                                       // the last known spot, plus the time since then
    const { position_ms, timestamp_ms, speed } = now.clock;
    return BB.clamp((position_ms + (Date.now() - timestamp_ms) * speed) / 1000, 0, Z.duration);
  },
  get words() { return now.tier === 'lossless' ? 'lossless' : ''; },
  has: name => (name === 'shuffle' ? Boolean(now.options.shuffle) : (now.options.repeat || 'off') !== 'off'),
  toggle() { send(going ? 'pause' : 'play'); },
  leave() { send('pause'); },
  next() { send('skip_next'); },
  prev() { send('skip_prev'); },
  seek(seconds) {
    const position_ms = Math.round(BB.clamp(seconds, 0, Z.duration) * 1000);
    now.clock = { ...now.clock, position_ms, timestamp_ms: Date.now() };       // don't wait for the answer, or the slider jumps back
    send('seek', { position_ms });
  },
  volume(v) {                                            // dragging asks many times a second, and ten is plenty
    wish = Math.round(v * 100);
    touched = Date.now();
    waiting ||= setTimeout(() => { waiting = 0; send('set_volume', { volume: wish }); }, 100);
  },
  flip(name) {
    const enabled = !Z.has(name);
    if (name === 'shuffle') return send('set_shuffle', { enabled });
    send('set_repeat_track', { enabled: false });
    send('set_repeat_context', { enabled });
  },

  /* ---------------------------------------------------------------- On and off */
  async start() {
    if (S.spotify) return ask('start', 'Starting Soloist…', volume());
    stand = await BB.api('soloist', { do: 'look' });
    draw();
  },
};
const volume = () => Math.round(S.volume * 100);
const send = (command, more) => { if (line?.readyState === 1) line.send(JSON.stringify({ type: 'command', command, ...more })); };

/* Ask shell/soloist.py for something. It always answers with how things stand. */
async function ask(what, words, more) {
  if (busy) return;
  busy = true;
  note = words;
  draw();
  stand = await BB.api('soloist', { do: what, more }).catch(() => ({ need: 'trouble', why: 'Boombox could not do that.' }));
  busy = false;
  note = { program: 'First, show Boombox where soloist.exe is.', key: 'Soloist needs your key. Paste it in with step 3.',
    allowed: 'This PC blocks soloist.exe, so the buttons here can\'t work. The pictures still can: play Spotify in its app or in your browser, and they follow it.', trouble: `Soloist didn't start. ${stand.why}`,
    update: 'This Soloist is more than 90 days old, and then it stops working. Download the new one and show Boombox where it is.' }[stand.need] || '';
  if (stand.port) connect(stand.port);
  draw();
}

function connect(port) {
  const mine = line = new WebSocket(`ws://127.0.0.1:${port}`);
  mine.onopen = () => { S.spotify = true; BB.save(); draw(); };
  mine.onmessage = ({ data }) => { if (line === mine) hear(JSON.parse(data)); };
  mine.onclose = () => { if (line === mine) hangUp('Soloist stopped.'); };
}
function hangUp(why) {
  const old = line;
  line = null;
  old?.close();
  now = { ...NOTHING };
  note = why;
  settle();
  $('spotnext').replaceChildren();
}

/* ------------------------------------------------------------ What Soloist says */
function hear(news) {
  switch (news.type) {
    case 'auth_state':
      if (news.logged_in && !now.loggedIn) send('get_queue', { limit: 10 });
      Object.assign(now, { loggedIn: news.logged_in, active: news.is_active && news.logged_in });
      if (!news.logged_in) now.item = null;
      break;
    case 'playback_state':
      Object.assign(now, { status: news.status, item: news.item, active: news.is_active, clock: news.position, options: news.options || {}, tier: news.audio_quality?.tier });
      heardVolume(news.volume);
      break;
    case 'track_changed': now.item = news.item; break;
    case 'playback_changed': now.status = news.status; break;
    case 'position_sync': now.clock = news.position; break;
    case 'options_changed': now.options = news.options; break;
    case 'device_changed': now.active = news.is_active; break;
    case 'volume_changed': heardVolume(news.volume); break;
    case 'queue_changed': return $('spotnext').replaceChildren(...news.upcoming.slice(0, 10).map(({ item }) => make('li', { textContent: label(about(item)) })));
    case 'error': note = `Spotify says: ${news.message}`; return draw();
    default: return;
  }
  if (news.type !== 'position_sync') note = '';
  settle();
}

/* Is Spotify playing here? Then it gets the stage. It keeps it during a pause, until you
   play a song of your own, or Spotify moves to another device. */
function settle() {
  const was = going, song = about(now.item);
  going = Boolean(song) && now.active && (now.status === 'playing' || now.status === 'buffering');      // "playing" can arrive before the song does
  if (JSON.stringify(song) !== JSON.stringify(Z.song)) Z.song = song;
  if (going && !was) P.host(Z);
  else if (P.guest === Z) P.host(now.active && song ? Z : null);
  if (P.guest === Z && loudness !== null) { P.volume(loudness / 100, true); loudness = null; }
  draw();
}
function heardVolume(v) {                                // its own echo comes back late, so while you drag, don't listen
  if (Number.isFinite(v) && Date.now() - touched > 1000) loudness = v;
}

/* Turn Spotify's description of a song into ours. */
function about(item) {
  if (!item?.uri && !item?.entity_type) return null;
  const { identity, creators = [], parent, visual_identity, playback } = item.decorations || {}, covers = visual_identity?.cover || [];
  const cover = ['large', 'xlarge', 'default'].map(size => covers.find(c => c.size === size)).find(Boolean) || covers[0];
  return {
    id: fingerprint(item.uri), uri: item.uri, title: identity?.name || (item.entity_type === 'ad' ? 'Advertisement' : 'Unknown'),
    artist: creators.map(c => c.entity?.decorations?.identity?.name).filter(Boolean).join(', '), album: parent?.entity?.decorations?.identity?.name || '',
    seconds: (playback?.duration_ms || 0) / 1000, cover: cover?.url || '',
  };
}
const label = song => (song ? [song.title, song.artist].filter(Boolean).join(' - ') : '');
const fingerprint = text => { let n = 7; for (const letter of text || '') n = Math.imul(n ^ letter.charCodeAt(), 16777619) >>> 0; return n.toString(16).padStart(8, '0'); };

/* ------------------------------------------------------------------- The page */
const LINK = /(?:^spotify:|open\.spotify\.com\/(?:intl-\w+\/)?)(track|album|playlist|artist|show|episode)[:/](\w+)/;

function draw() {
  const { song } = Z, on = line?.readyState === 1;
  $('spotnote').textContent = note || (!on ? '' : !now.loggedIn ? 'Ready. In the Spotify app, play something and pick “Boombox” from the list of devices.' : song ? '' : 'Connected. Play something in the Spotify app, or paste a link here.');
  $('spotnote').hidden = !$('spotnote').textContent;
  $('spotsetup').hidden = on;
  $('spotstart').hidden = !stand.found;
  $('spotfound').textContent = stand.found ? 'Boombox knows where it is.' : 'Show Boombox where soloist.exe is.';
  $('spoton').hidden = !on;
  $('spotplayer').hidden = !on || !now.loggedIn;
  $('spotnow').hidden = !song;
  $('spotname').textContent = song?.title || '';
  $('spotartist').textContent = song?.artist || '';
  $('spotresume').textContent = going ? 'Pause' : 'Play';
  $('spotshow').hidden = !LINK.test(song?.uri);
  for (const button of $('spotify').querySelectorAll('button')) button.disabled = busy;
}
$('spotdownload').onclick = () => BB.api('soloist', { do: 'page', more: 'download' });
$('spotmakekey').onclick = () => BB.api('soloist', { do: 'page', more: 'key' });
$('spotfind').onclick = async () => { await ask('find', 'Waiting for you to pick soloist.exe…'); if (stand.found) ask('start', 'Starting Soloist…', volume()); };
$('spotkey').onclick = () => ask('key', 'Paste your key in the black window and press Enter. It stays invisible.', volume());
$('spotstart').onclick = () => ask('start', 'Starting Soloist…', volume());
$('spotoff').onclick = () => { S.spotify = false; BB.save(); hangUp(''); ask('stop', ''); };
$('spotresume').onclick = Z.toggle;
$('spotshow').onclick = () => BB.api('soloist', { do: 'show', more: Z.song.uri });
$('spotlink').onsubmit = e => {
  e.preventDefault();
  const [, kind, id] = LINK.exec($('spoturl').value.trim()) || [];
  if (!kind) return BB.tell('That is not a Spotify link. In Spotify, right-click a song, album or playlist, then choose Share and Copy link.');
  send('play', { uri: `spotify:${kind}:${id}` });
  $('spoturl').value = '';
  $('spoturl').blur();
};
draw();
})();
