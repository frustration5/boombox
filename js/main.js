/* Starts everything, then runs the loop: measure the music, then draw it. */
(async () => {
const { $, audio, stage, gallery, player, settings } = BB;
let last = performance.now();

function loop(now) {
  requestAnimationFrame(loop);
  const ms = now - last;
  if (ms < 12) return;                    // on a 120 Hz screen, draw every second frame
  last = now;
  const dt = Math.min(ms / 1000, .1);     // after a stall, don't jump too far ahead
  const frame = audio.measure(dt);
  stage.draw(frame, dt);
  gallery.draw(frame, dt);
  player.draw();
  $('play').style.setProperty('--pulse', audio.live ? frame.pulse.toFixed(2) : 0);      // its ring glows on the beat
}

const { songs, settings: saved } = await BB.api('library');
if (document.body.matches('.stuck')) return;          // there is a mistake in one of the files, and index.html has said where
BB.restore(saved);
BB.window.start();
BB.places.start();
gallery.start();
stage.show(settings.scene);
player.start(songs);
BB.outside.start();
BB.spotify.start();
requestAnimationFrame(loop);
document.body.classList.add('started');
BB.shell?.send('ready');
new PerformanceObserver(() => BB.shell?.send('drawn')).observe({ type: 'paint', buffered: true });      // the page is on the screen for the first time
})();
