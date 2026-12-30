"""Checks how Boombox starts Soloist, with a small Python script in its place. Run with: python -m unittest discover tests"""
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent.parent))
from shell.library import Library
from shell.soloist import Soloist

LISTENS = """import pathlib, socket, sys, time
door = socket.create_server(("127.0.0.1", 0))
pathlib.Path(sys.argv[1], "ws.port").write_text(str(door.getsockname()[1]))
print("noise " * 50000)
time.sleep(60)"""


class Starting(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        self.library = Library(self.home / "data")
        self.soloist = Soloist(self.library, self.home)
        self.addCleanup(self.soloist.stop)

    def start(self, script):
        """Start, with this Python script playing the part of soloist.exe."""
        self.library.save(soloist=sys.executable)
        real = subprocess.Popen
        with mock.patch("shell.soloist.subprocess.Popen", lambda command, **how: real([sys.executable, "-c", script, str(self.home)], **how)):
            return self.soloist.do("start", 40)

    def test_nothing_to_start(self):
        self.assertEqual(self.soloist.do("start", 40)["need"], "program")
        self.library.save(soloist=str(self.home / "gone.exe"))
        self.assertFalse(self.soloist.do("look")["found"], "it was there once")

    def test_it_starts_and_stops(self):
        port = self.start(LISTENS)["port"]
        self.assertEqual(self.soloist.do("start", 40)["port"], port, "it already runs")
        self.soloist.do("stop")
        with socket.socket() as line:
            line.settimeout(1)
            self.assertNotEqual(line.connect_ex(("127.0.0.1", port)), 0)
        self.assertIsNone(self.soloist.port(), "its note is out of date now")

    def test_it_explains_what_went_wrong(self):
        for script, need in (("import sys; print('No API key found'); sys.exit(1)", "key"), ("import sys; sys.exit(10)", "update"), ("import sys; print('\\x1b[31mNo speakers\\x1b[0m'); sys.exit(1)", "trouble")):
            answer = self.start(script)
            self.assertEqual(answer["need"], need)
        self.assertEqual(answer["why"], "No speakers")

    def test_a_pc_that_blocks_it(self):
        self.library.save(soloist=sys.executable)
        for name, ask in (("Popen", "start"), ("run", "key")):
            with mock.patch(f"shell.soloist.subprocess.{name}", side_effect=OSError(0, "Blocked", None, 1260)):
                self.assertEqual(self.soloist.do(ask, 40)["need"], "allowed")

    def test_only_spotify_links_open(self):
        with mock.patch("shell.soloist.os.startfile") as opened:
            self.soloist.do("show", "spotify:track:abc123")
            opened.assert_called_once_with("https://open.spotify.com/track/abc123")
            for bad in ("https://evil.example", "spotify:track:../x", "calc.exe"):
                with self.assertRaises(ValueError):
                    self.soloist.do("show", bad)


if __name__ == "__main__":
    unittest.main()
