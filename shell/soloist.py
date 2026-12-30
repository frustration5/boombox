"""Starts and stops Soloist, Spotify's own player without a window.

Soloist plays the music. Once it runs, js/spotify.js talks to it directly. It needs a
personal key from Spotify, which you type into Soloist's own window: Boombox never sees it.
"""
import ctypes as C
import os
import re
import socket
import subprocess
import threading
import time
from collections import deque
from pathlib import Path

HOME = Path(os.environ.get("LOCALAPPDATA", ""), "soloist", "data")           # where Soloist keeps its key and its login
PAGES = {"key": "https://developer.spotify.com/dashboard/soloist",
         "download": "https://developer.spotify.com/documentation/soloist/reference/downloads-and-updates"}
BLOCKED = (5, 1260, 4551)                   # what Windows says when a PC only allows programs it knows
TOO_OLD = 10                                 # Soloist stops with this number 90 days after it was made

kernel32 = C.WinDLL("kernel32")
kernel32.CreateJobObjectW.restype = C.c_void_p


class Soloist:
    def __init__(self, library, home=HOME):
        self.library, self.home = library, home
        self.running, self.said, self.lock = None, deque(maxlen=20), threading.Lock()
        # Windows closes everything in this job when Boombox ends, even if Boombox crashes.
        self.job = C.c_void_p(kernel32.CreateJobObjectW(None, None))
        limits = bytearray(144)
        limits[16:20] = (0x2000).to_bytes(4, "little")
        kernel32.SetInformationJobObject(self.job, 9, bytes(limits), len(limits))

    def do(self, what, more=None):
        """What the page can ask for. Always answers with how things stand."""
        if what == "page":
            os.startfile(PAGES[more])
        elif what == "show":                 # a song or album, in Spotify itself
            if not (link := re.fullmatch(r"spotify:([a-z]+):(\w+)", more)):
                raise ValueError(more)
            os.startfile(f"https://open.spotify.com/{link[1]}/{link[2]}")
        with self.lock:
            if what == "stop":
                self.stop()
            elif what == "key":
                return self.ask_key(more)
            elif what == "start":
                return self.start(more)
        return self.stand()

    def stand(self, port=None, need=None, why=""):
        """need: what has to happen first. "program", "key", "update", "allowed", or "trouble" when it's anyone's guess."""
        return {"found": self.path is not None, "port": port, "need": need, "why": why}

    @property
    def path(self):
        path = self.library.saved["soloist"]
        return path if path and os.path.isfile(path) else None

    def start(self, volume):
        """Volume is 0 to 100. Returns once Soloist listens, or has given up."""
        if port := self.port():              # still running, or started by hand
            return self.stand(port)
        if not self.path:
            return self.stand(need="program")
        self.stop()
        self.said.clear()
        try:
            running = self.running = subprocess.Popen(
                [self.path, "--device-name", "Boombox", "--ws", "127.0.0.1:0", "--initial-volume", str(int(volume))],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError as problem:
            return self.refused(problem)
        kernel32.AssignProcessToJobObject(self.job, C.c_void_p(int(running._handle)))
        reader = threading.Thread(target=self.hear_out, args=(running,), daemon=True)
        reader.start()
        end = time.monotonic() + 20
        while running.poll() is None and time.monotonic() < end:
            if port := self.port():
                return self.stand(port)
            time.sleep(.1)
        if running.poll() is None:
            self.stop()
            return self.stand(need="trouble", why="It started, but didn't open its connection.")
        reader.join(1)
        if running.returncode == TOO_OLD:
            return self.stand(need="update")
        said = " ".join(self.said)
        return self.stand(need="key" if re.search(r"api[ -_]?key", said, re.I) else "trouble", why=self.said[-1] if self.said else f"It stopped with number {running.returncode}.")

    def refused(self, problem):
        return self.stand(need="allowed" if problem.winerror in BLOCKED else "trouble", why=f"Windows said: {problem.strerror}")

    def hear_out(self, running):
        """Remember the last things it said, in case it stops. If nobody listened, it would get stuck."""
        with running.stdout:
            for line in running.stdout:
                if line := re.sub(r"\x1b\[[\d;]*m", "", line.decode("utf-8", "replace")).strip():
                    self.said.append(line[:300])

    def ask_key(self, volume):
        """Open Soloist's own black window, wait until the key is in, and start."""
        if not self.path:
            return self.stand(need="program")
        self.stop()
        try:
            done = subprocess.run([self.path, "setup-api-key"], creationflags=subprocess.CREATE_NEW_CONSOLE)
        except OSError as problem:
            return self.refused(problem)
        return self.start(volume) if done.returncode == 0 else self.stand(need="key", why="No key was saved.")

    def stop(self):
        if self.running and self.running.poll() is None:
            self.running.kill()
            self.running.wait(5)
        self.running = None

    def port(self):
        """Soloist writes down where it listens. After a crash that note is out of date, so knock first."""
        try:
            port = int((self.home / "ws.port").read_text())
            socket.create_connection(("127.0.0.1", port), timeout=1).close()
            return port
        except (OSError, ValueError, OverflowError):
            return None
