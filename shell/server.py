"""Hands the page its files and your songs.

The window is a web page, so it needs somewhere to load from. This server only
listens on this computer, and every address starts with a random key, so other
programs and websites can't guess their way to your music.
"""
import contextlib
import json
import re
import secrets
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

from . import listen, tags
from .library import KINDS
from .soloist import Soloist

TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml"}


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 100                 # the page asks for 30 files at once, and Windows turns away whoever doesn't fit in the line

    def __init__(self, root, library, pick, port=0, key=None, folders=("art", "css", "js")):
        super().__init__(("127.0.0.1", port), Handler)
        self.root, self.library, self.pick, self.folders = root, library, pick, folders
        self.soloist = Soloist(library)
        self.key = secrets.token_urlsafe(16) if key is None else key
        self.home = f"/{self.key}/" if self.key else "/"
        self.url = f"http://127.0.0.1:{self.server_port}{self.home}"

    def handle_error(self, request, address):
        if not isinstance(sys.exception(), ConnectionError):  # skipping a song hangs up mid-sentence, which is normal
            super().handle_error(request, address)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"            # keeps connections open, so many small files load quickly
    disable_nagle_algorithm = True           # send small pieces right away, or the pictures lag behind the sound
    log_message = lambda *_: None

    def do_GET(self):
        self.answer(self.get)

    def do_POST(self):
        # A web page elsewhere can send a form here, but not JSON without asking first. So insist on JSON.
        data = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.headers.get("Content-Type") != "application/json":
            return self.send(403)
        self.answer(lambda *where: self.post(json.loads(data or b"null"), *where))

    def answer(self, reply):
        path = unquote(urlsplit(self.path).path)
        host = self.headers.get("Host", "").rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost") or not path.startswith(self.server.home):
            return self.send(404)
        try:
            reply(*path[len(self.server.home):].split("/"))
        except ConnectionError:
            raise
        except (FileNotFoundError, KeyError, ValueError):
            self.send(404)
        except OSError:
            traceback.print_exc()
            self.send(500)

    def get(self, *where):
        library = self.server.library
        match where:
            case ["api", "library"]:
                self.send_json({"songs": library.describe(library.order), "settings": library.saved["settings"]})
            case ["api", "song", song]:
                self.send_file(library.paths[song], KINDS[library.paths[song].suffix.lower()])
            case ["api", "cover", song]:
                picture = tags.cover(library.paths[song])
                self.send(200, *picture) if picture else self.send(204)
            case ["api", "listen", rate]:
                self.send_sound(int(rate))
            case [""]:
                self.send_file(self.server.root / "index.html", TYPES[".html"])
            case [folder, name] if folder in self.server.folders:
                path = self.server.root / folder / (name or "index.html")
                if path.parent != self.server.root / folder:
                    raise ValueError(name)
                self.send_file(path, TYPES[path.suffix])
            case _:
                self.send(404)

    def post(self, data, *where):
        library = self.server.library
        match where:
            case ["api", "add"]:
                paths = self.server.pick(data)
                self.send_json(library.add(paths) if paths else None)
            case ["api", "soloist"]:
                if data["do"] == "find":     # the path comes from the Windows dialog, never from the page
                    for path in self.server.pick("soloist"):
                        if path.lower().endswith("\\soloist.exe"):
                            library.save(soloist=path)
                    data = {"do": "look"}
                self.send_json(self.server.soloist.do(data["do"], data.get("more")))
            case ["api", "tags"]:
                self.send_json(library.tags(data))
            case ["api", "save"]:
                library.save(**{key: data[key] for key in ("songs", "settings") if key in data})
                self.send_json(True)
            case _:
                self.send(404)

    def send_json(self, data):
        self.send(200, "application/json", json.dumps(data).encode())

    def send(self, status, kind="text/plain", data=b""):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")         # so a refresh always shows the latest edit
        self.end_headers()
        self.wfile.write(data)

    def send_sound(self, rate):
        """What this PC is playing, for as long as the page wants it. No other reply can follow on this connection."""
        if not 8000 <= rate <= 192000:
            raise ValueError(rate)
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        with contextlib.closing(listen.listen(rate)) as sound:
            for piece in sound:
                self.wfile.write(piece)

    def send_file(self, path, kind):
        """Players ask for a song in pieces, and jump ahead by asking for a later piece."""
        with open(path, "rb") as file:
            size = file.seek(0, 2)
            wanted = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            first = int(wanted[1]) if wanted else 0
            last = min(int(wanted[2]) if wanted and wanted[2] else size - 1, size - 1)
            if wanted and first > last:
                return self.send(416)
            self.send_response(206 if wanted else 200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(last - first + 1))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-store")
            if wanted:
                self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            self.end_headers()
            file.seek(first)
            left = last - first + 1
            while left > 0 and (piece := file.read(min(left, 1 << 17))):
                self.wfile.write(piece)
                left -= len(piece)
