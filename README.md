# Boombox

A music player for Windows with pictures that move to the sound, dressed up like Windows XP, 98 or 95.

![Boombox playing a song, with the Warp picture](docs/screenshot.png)

- **Plays your own music:** MP3, M4A, FLAC, OGG, Opus, WAV and WebM. Songs stay where they are and are never changed.
- **Twelve pictures** that react to the sound as it plays, from plasma and fire to pipes, playing cards and a very musical disk defragmenter.
- **Follows any sound on the PC.** Play Spotify, a video or anything else, and the pictures move to it. Nothing is recorded.
- **Three skins,** a ten-band equalizer, and colours taken from the album cover.
- **No packages to install.** Plain Python, JavaScript, HTML and CSS, with no build step.

This is a hobby project, made to learn from.

## Start it

You need Windows 11, which comes with the WebView2 engine that Boombox uses, and [Python](https://www.python.org/downloads/) 3.11 or newer. It was made and tested with Python 3.13.

In the project folder, run:

```
python Boombox.pyw
```

The first start also makes a **Boombox** shortcut in the same folder. From then on, double-click that. While Boombox is open, you can right-click its taskbar button to pin it.

Then drop songs or whole folders on the window. Press **F1** for all the shortcuts. The main ones:

| Key | What it does |
|---|---|
| Space | Play or pause |
| Z, B | Previous or next song |
| [ and ] | Previous or next picture |
| F | Full screen |
| F5 | Load the page again, to see code you changed |

## Spotify

**Just the pictures:** nothing to set up. Stop the song in Boombox and play Spotify in its own app or in a browser.

**Title, cover and buttons too:** this goes through [Soloist](https://developer.spotify.com/documentation/soloist), Spotify's own player without a window. You need Spotify Premium, your own copy of Soloist and your own key. The Spotify page in Boombox walks you through it.

> [!NOTE]
> The Soloist part was built from Spotify's documentation and tested with a stand-in. It hasn't been tried with the real Soloist yet.

Spotify's [developer policy](https://developer.spotify.com/policy) restricts analyzing its music and syncing it to visuals. Read it before you use this part. Boombox is not made or endorsed by Spotify.

## How it works

Boombox is two halves that talk to each other:

- **Python** opens a real window with a web page in it, and does what a page isn't allowed to: read your files, and hear what the PC plays.
- **JavaScript** is that page. It plays the songs, measures the sound about 60 times a second, and draws the pictures.

They talk through a small web server that only this computer can reach, at an address with a random key in it.

| Folder | What's in it |
|---|---|
| `Boombox.pyw` | Starts everything |
| `shell/` | The Python half: window, server, song list, tags, the PC's sound, Soloist |
| `js/` | The page: player, sound, pictures, menus |
| `css/`, `art/` | The layout, the skins and the drawings |
| `tests/` | Tests for both halves |

`data/` appears when you start Boombox. It holds your song list and settings, and isn't part of the project.

### Add a picture

Make a file like `js/viz-mine.js`:

```js
BB.addVisualizer('My picture', {
  kind: 'Mine',
  hint: 'The circle grows with the bass',
  start() {},
  draw(ctx, w, h, frame, dt, palette) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = palette.css[200];
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, h * (.1 + .3 * frame.low), 0, 7);
    ctx.fill();
  },
});
```

Add a `<script>` line for it in `index.html`, next to the other `viz-` files, and press F5. `js/core.js` lists everything a picture can have, and `js/audio.js` everything it gets to see in `frame`.

## Tests

```
python -m unittest discover tests
```

To see how well Boombox hears the beat, run `python Boombox.pyw --no-window` and open <http://localhost:8098/tests/>. That page plays made-up songs through the real sound code and scores the result.
