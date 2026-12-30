"""Boombox: a music player with pictures that move to the sound.

Start it with the Boombox shortcut next to this file. Your song list and settings are
kept in the data folder.
"""
import argparse
import hashlib
import sys
import tempfile
import threading
import traceback
from pathlib import Path

from shell import dialogs, window
from shell.library import Library
from shell.server import Server

HERE = Path(__file__).resolve().parent


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("songs", nargs="*", help="music files or folders to add and play")
    options.add_argument("--data", type=Path, default=HERE / "data", help="keep the song list somewhere else")
    options.add_argument("--no-window", action="store_true", help="only run the server, to work on the page in a normal browser")
    options = options.parse_args()
    data = options.data.resolve()
    name = f"Boombox {hashlib.sha1(str(data).lower().encode()).hexdigest()[:8]}"       # one window per song list
    songs = [str(Path(song).resolve()) for song in options.songs]

    if options.no_window:
        server = Server(HERE, Library(data), dialogs.pick, port=8098, key="", folders=("art", "css", "js", "tests"))
        print(server.url, flush=True)
        return server.serve_forever()
    if window.hand_over(name, songs):
        return

    data.mkdir(parents=True, exist_ok=True)
    if sys.stderr is None:                   # without a console, mistakes would vanish, so write them down
        sys.stdout = sys.stderr = open(data / "log.txt", "w", encoding="utf-8", buffering=1)
    library = Library(data)
    app = window.Window(name, library, HERE, Path(tempfile.gettempdir(), name), songs)
    server = Server(HERE, library, app.pick)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    app.run(server.url)


if __name__ == "__main__":
    try:
        main()
    except Exception as problem:
        traceback.print_exc()
        window.complain(f"Boombox had to stop.\n\n{problem}")
