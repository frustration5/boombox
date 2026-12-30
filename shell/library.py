"""The songs you have added.

The list and your settings live in one small file, library.json. The songs themselves
stay where they are, and are never copied or changed.
"""
import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path

from . import tags

KINDS = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac",
         ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".webm": "audio/webm"}


class Library:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.paths = {}                      # every song met so far, by its id
        self.saved = {"songs": [], "settings": {}, "window": None, "soloist": None}
        try:
            self.saved.update(json.loads((self.folder / "library.json").read_text("utf-8")))
        except (OSError, ValueError, TypeError):
            pass                             # the first run, or a damaged file: start empty
        self.order = [self.meet(path) for path in self.saved["songs"]]

    def meet(self, path):
        """Give a song an id. The same file always gets the same one."""
        path = os.path.abspath(path)
        song = hashlib.sha1(os.path.normcase(path).encode("utf-8", "surrogatepass")).hexdigest()[:12]
        self.paths[song] = Path(path)
        return song

    def add(self, paths):
        """Take in files and whole folders. Returns the songs found, whether or not they are new."""
        found = []
        for path in map(Path, paths):
            if path.is_dir():
                inside = [Path(where, name) for where, _, names in os.walk(path) for name in names]
                found += sorted((p for p in inside if p.suffix.lower() in KINDS), key=in_order)
            elif path.suffix.lower() in KINDS:
                found.append(path)
        return self.describe([self.meet(path) for path in found])

    def describe(self, songs):
        return [{"id": song, "name": self.paths[song].stem} for song in songs]

    def tags(self, songs):
        return {song: {**tags.read(path), "kind": path.suffix[1:].upper(), "missing": not path.is_file()} for song in songs if (path := self.paths.get(song))}

    def save(self, **changes):
        """Keep the list, the settings, the window's place, or where Soloist is."""
        with self.lock:
            if "songs" in changes:
                self.order = [song for song in changes.pop("songs") if song in self.paths]
            self.saved.update(changes, songs=[str(self.paths[song]) for song in self.order])
            write(self.folder / "library.json", json.dumps(self.saved, indent=1, ensure_ascii=False))


def in_order(path):
    """Sort the way a person would: track 2 before track 10."""
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", str(path))]


def write(path, text):
    """Write beside the old file first, then swap, so a crash can't leave half a file."""
    fresh = path.with_suffix(".new")
    fresh.write_text(text, "utf-8")
    for patience in (.05, .1, .2, .4, .8, 0):
        try:
            return os.replace(fresh, path)
        except PermissionError:              # a virus scanner is probably reading it, which won't take long
            if not patience:
                raise
            time.sleep(patience)
