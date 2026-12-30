"""Hears what this PC is playing, whichever program it comes from.

Windows calls this loopback: a copy of the sound on its way to the speakers. It is not
the microphone. Nothing is kept. Each piece goes straight to the page, which only looks
at the last second.
"""
import ctypes as C
import struct
import time
from ctypes import wintypes as W

from .com import GUID, Com, ole32

LOOPBACK, CONVERT, GOOD_ENOUGH = 0x20000, 0x80000000, 0x08000000
SILENT = 2
FRAME = 8                                    # bytes: a left and a right sample, 4 each


def listen(rate):
    """Yields pieces of sound for as long as anyone wants them: left, right, left, right…"""
    ole32.CoInitializeEx(None, 0)
    try:
        while True:
            try:
                yield from hear(rate)        # returns when the sound moves to other speakers
            except OSError:                  # no speakers, or another program has them all to itself
                yield bytes(FRAME)           # nobody there any more? Then this is where we find out
                time.sleep(1)
    finally:
        ole32.CoUninitialize()


def hear(rate):
    finder = C.c_void_p()
    C.HRESULT(ole32.CoCreateInstance(C.byref(GUID("BCDE0395-E52F-467C-8E3D-C4579291692E")), None, 1,
                                     C.byref(GUID("A95664D2-9614-4F35-A746-DE8DB63617E6")), C.byref(finder)))
    finder = Com(finder)
    speakers = finder.get(4, 0, 0)           # the ones Windows uses now
    name = speakers.text(5)
    client = speakers.get(3, C.byref(GUID("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2")), 1, None)
    sound = None
    try:
        shape = struct.pack("<HHIIHHH", 3, 2, rate, rate * FRAME, FRAME, 32, 0)         # floating point, two channels
        client(3, 0, W.DWORD(LOOPBACK | CONVERT | GOOD_ENOUGH), C.c_longlong(2_000_000), C.c_longlong(0), shape, None)
        sound = client.get(14, C.byref(GUID("C8ADBD64-E71E-48A0-A4DE-185C395CD317")))
        client(10)
        last = checked = time.monotonic()
        while True:
            time.sleep(.008)
            now, piece = time.monotonic(), take(sound)
            if piece or now - last > .1:     # with nothing playing, Windows says nothing at all, so say "silence" ourselves
                last = now
                yield piece or bytes(FRAME * 4096)
            if now - checked > 1:
                checked, current = now, finder.get(4, 0, 0)
                moved = current.text(5) != name
                current.release()
                if moved:
                    return
    finally:
        for thing in (sound, client, speakers, finder):
            if thing:
                thing.release()


def take(sound):
    """Everything that came in since last time."""
    pieces, waiting = [], W.UINT()
    while sound(5, C.byref(waiting)) == 0 and waiting.value:
        data, frames, flags = C.c_void_p(), W.UINT(), W.DWORD()
        sound(3, C.byref(data), C.byref(frames), C.byref(flags), None, None)
        size = frames.value * FRAME
        pieces.append(bytes(size) if flags.value & SILENT else C.string_at(data, size))
        sound(4, W.UINT(frames.value))
    return b"".join(pieces)
