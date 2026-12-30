/* What's on: the picture you picked, and the name and cover of the song. A picture stays on
   until someone picks another one. */
(() => {
const { $, settings: S, stage } = BB;
let song = null, news;

const show = BB.show = {
  /* A new song has been put on. Its cover goes on the picture, and gives the colours. */
  async begin(track) {
    song = track;
    if ('cover' in track) {                                                            // from Spotify: show the cover, but leave its colours alone
      BB.colours.fromId(track.id);
      $('cover').src = track.cover || record();
    } else {
      const reply = await fetch(`api/cover/${track.id}`), picture = reply.status === 200 && await reply.blob();
      const cover = picture && await createImageBitmap(picture).catch(() => null);     // a damaged cover is no cover
      if (song !== track) return;                                                      // another song was picked meanwhile
      if (cover) BB.colours.fromCover(cover); else BB.colours.fromId(track.id);
      $('cover').src = cover ? reply.url : record();
    }
    $('credits').classList.add('new');                       // so the name shows for a few seconds, even in full screen
    clearTimeout(news);
    news = setTimeout(() => $('credits').classList.remove('new'), 5000);
  },
  end() { song = null; },

  pick(name) {
    S.scene = name;
    BB.save();
    stage.show(name);
  },
  /* The next picture, or the previous one. If a picture comes in several looks, each of them counts. */
  step(by) {
    const stops = BB.visualizers.flatMap(v => (v.looks || [0]).map((_, look) => ({ v, look })));
    const at = stops.findIndex(({ v, look }) => v === stage.active && (!v.looks || look === S.look));
    const { v, look } = stops.at((at + by) % stops.length);
    if (v.looks) S.look = look;
    show.pick(v.name);
  },
};

$('cover').onerror = () => { $('cover').src = record(); };       // no internet, perhaps

/* No cover? Paint a record in the song's own colours. */
function record() {
  const c = BB.make('canvas', { width: 220, height: 220 }).getContext('2d'), { css } = BB.colours.own, light = c.createLinearGradient(0, 0, 220, 220);
  [60, 130, 190, 90].forEach((shade, i) => light.addColorStop(i / 3, css[shade]));
  const disc = (radius, colour) => { c.fillStyle = colour; c.beginPath(); c.arc(110, 110, radius, 0, 7); c.fill(); };
  c.fillStyle = light;
  c.fillRect(0, 0, 220, 220);
  disc(92, '#0b0d12');
  c.strokeStyle = '#ffffff1f';
  for (let r = 40; r < 90; r += 5) { c.beginPath(); c.arc(110, 110, r, 0, 7); c.stroke(); }
  disc(32, light);
  disc(5, '#0b0d12');
  return c.canvas.toDataURL();
}
})();
