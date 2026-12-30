"""Checks the song list and the private server. Run with: python -m unittest discover tests"""
import http.client
import json
import socket
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent.parent))
from shell.library import Library
from shell.server import Server

SONG = bytes(range(256)) * 40


class Shell(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        for name in ("music/2 Two.mp3", "music/10 Ten.mp3", "music/more/Deep.FLAC", "music/cover.txt", "app/index.html", "app/secret.txt", "app/js/run.js", "app/art/sun.svg"):
            path = self.home / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(SONG)
        self.library = self.open()

    def open(self):
        return Library(self.home / "data")

    def test_folders_in_a_sensible_order(self):
        self.assertEqual([song["name"] for song in self.library.add([self.home / "music"])], ["2 Two", "10 Ten", "Deep"])
        self.assertEqual(self.library.add([self.home / "music/cover.txt"]), [])

    def test_the_list_survives_a_restart(self):
        two, ten, deep = [song["id"] for song in self.library.add([self.home / "music"])]
        self.library.save(songs=[deep, two, "made-up"], settings={"skin": "95"})
        again = self.open()
        self.assertEqual((again.order, again.saved["settings"]), ([deep, two], {"skin": "95"}))
        again.save(window={"face": "#c0c0c0"})
        self.assertEqual(self.open().order, [deep, two], "saving one thing keeps the others")

    def test_saving_waits_for_a_virus_scanner(self):
        self.library.save(settings={"skin": "95"})
        scanner = open(self.home / "data/library.json")      # Windows won't replace a file while someone is reading it
        threading.Timer(.3, scanner.close).start()
        self.library.save(settings={"skin": "98"})
        self.assertEqual(self.open().saved["settings"], {"skin": "98"})

    def test_a_damaged_list_starts_empty(self):
        (self.home / "data/library.json").write_text('{"songs": [', "utf-8")
        self.assertEqual(self.open().order, [])

    def test_the_same_file_keeps_its_id(self):
        two = self.library.add([self.home / "music/2 Two.mp3"])[0]["id"]
        self.assertEqual(self.open().add([str(self.home / "music/more/../2 TWO.mp3")])[0]["id"], two)

    def test_a_missing_song_is_marked(self):
        two, ten = [song["id"] for song in self.library.add([self.home / "music/2 Two.mp3", self.home / "music/10 Ten.mp3"])]
        (self.home / "music/2 Two.mp3").unlink()
        self.assertEqual({song: about["missing"] for song, about in self.library.tags([two, ten, "made-up"]).items()}, {two: True, ten: False})

    def serve(self, paths=()):
        server = Server(self.home / "app", self.library, lambda what: paths)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        line = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        self.addCleanup(line.close)

        def ask(path, method="GET", body=None, home=server.home, **headers):
            line.request(method, home + path, body, {name.replace("_", "-"): value for name, value in headers.items()})
            reply = line.getresponse()
            return reply.status, reply.read(), reply
        return ask

    def test_songs_come_in_pieces(self):
        ask = self.serve()
        song = "api/song/" + self.library.add([self.home / "music/2 Two.mp3"])[0]["id"]
        self.assertEqual(ask(song)[:2], (200, SONG))
        for wanted, piece in (("bytes=0-", SONG), ("bytes=10-19", SONG[10:20]), ("bytes=10000-", SONG[10000:]), ("bytes=10200-99999", SONG[10200:])):
            status, data, reply = ask(song, Range=wanted)
            self.assertEqual((status, data), (206, piece), wanted)
            self.assertTrue(reply.getheader("Content-Range").endswith(f"/{len(SONG)}"))
        self.assertEqual(ask(song, Range="bytes=99999-")[0], 416)
        self.assertEqual(ask("api/song/made-up")[0], 404)

    def test_only_the_page_gets_in(self):
        ask = self.serve()
        self.assertEqual(ask("")[0], 200)
        self.assertEqual(ask("js/run.js")[0], 200)
        self.assertEqual(ask("art/sun.svg")[2].getheader("Content-Type"), "image/svg+xml", "or the drawing won't show")
        for path in ("secret.txt", "js/../secret.txt", "js/..%2Fsecret.txt", "js/..%5Csecret.txt", "js/C:%5CWindows%5Cwin.ini", "shell/server.py", "js/missing.js", "js/"):
            self.assertEqual(ask(path)[0], 404, path)
        self.assertEqual(ask("", home="/")[0], 404, "without the key")
        self.assertEqual(ask("", Host="evil.example")[0], 404, "a website posing as this computer")
        self.assertEqual(ask("api/save", "POST", "{}", Content_Type="text/plain")[0], 403, "a form on another website")

    def test_a_crowd_can_wait_in_line(self):
        server = Server(self.home / "app", self.library, None)               # open, but too busy to answer yet
        self.addCleanup(server.server_close)
        for _ in range(30):                                                  # the page asks for everything at once
            self.addCleanup(socket.create_connection(("127.0.0.1", server.server_port), timeout=5).close)

    def test_the_sound_of_this_pc(self):
        ask = self.serve()
        with mock.patch("shell.server.listen.listen", lambda rate: (piece for piece in (b"left", b"right"))):
            status, data, reply = ask("api/listen/48000")
        self.assertEqual((status, data, reply.getheader("Access-Control-Allow-Origin")), (200, b"leftright", None))
        self.assertEqual(ask("api/listen/1")[0], 404)

    def test_adding(self):
        ask = self.serve([self.home / "music"])
        status, data, _ = ask("api/add", "POST", '"folder"', Content_Type="application/json")
        self.assertEqual((status, len(json.loads(data))), (200, 3))
        self.assertEqual(self.serve()("api/add", "POST", '"files"', Content_Type="application/json")[1], b"null", "changed their mind")


if __name__ == "__main__":
    unittest.main()
