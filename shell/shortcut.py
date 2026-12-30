"""Starting Boombox like any other program: from a shortcut, or from a button you pin to the taskbar."""
import ctypes as C
import sys
from ctypes import wintypes as W
from pathlib import Path

from .com import GUID, Com, ole32

shell32, kernel32 = C.WinDLL("shell32"), C.WinDLL("kernel32")
NAME = "Boombox"
PYTHON = Path(sys.executable).with_name("pythonw.exe")       # the Python that opens no black text window

# What the shortcut runs. It looks for Boombox right next to itself first, so a copy of the
# whole folder starts the copy. A shortcut that was moved away goes back to where it was made.
START = ("import os, runpy, sys; home = sys.argv.pop(1); os.path.exists('Boombox.pyw') or os.chdir(home); "
         "runpy.run_path('Boombox.pyw', run_name='__main__')")

# Windows keeps small facts about files and windows. These are the ones the taskbar reads.
FACTS = GUID("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")
TASKBAR = GUID("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3")
COMMAND, ICON, TITLE, GROUP = 2, 3, 4, 5


class Key(C.Structure):
    _fields_ = [("family", GUID), ("place", W.DWORD)]


class Text(C.Structure):
    _fields_ = [("kind", C.c_ushort), ("unused", C.c_ushort * 3), ("text", C.c_wchar_p), ("more", C.c_void_p)]


def tell_taskbar(facts, texts):
    for place, text in texts.items():
        facts(6, C.byref(Key(TASKBAR, place)), C.byref(Text(31, (0, 0, 0), text)))


def make(home):
    """Put a shortcut in Boombox's folder, or correct the one that is there if the folder has moved."""
    file, icon = home / f"{NAME}.lnk", str(home / "boombox.ico")
    if file.exists() and icon.encode("utf-16-le") in file.read_bytes():
        return
    link = C.c_void_p()
    C.HRESULT(ole32.CoCreateInstance(C.byref(GUID("00021401-0000-0000-C000-000000000046")), None, 1,
                                     C.byref(GUID("000214F9-0000-0000-C000-000000000046")), C.byref(link)))
    link = Com(link)
    link(20, str(PYTHON))
    link(11, f'-c "{START}" "{home}"')
    link(17, icon, 0)
    link(7, "Plays your songs and puts on a show for each one")
    tell_taskbar(link.cast("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), {GROUP: NAME})
    link.cast("0000010B-0000-0000-C000-000000000046")(6, str(file), 1)


def pinnable(hwnd, home):
    """Without this, pinning the window to the taskbar would pin Python, with nothing to run."""
    facts = C.c_void_p()
    C.HRESULT(shell32.SHGetPropertyStoreForWindow(W.HWND(hwnd), C.byref(FACTS), C.byref(facts)))
    command = f'"{short(PYTHON)}" "{short(home / "Boombox.pyw")}"'
    tell_taskbar(Com(facts), {GROUP: NAME, COMMAND: command, TITLE: NAME, ICON: f'{short(home / "boombox.ico")},0'})


def short(path):
    """A fact about a window can't be longer than 255 letters, so use the old names, like PROGRA~1."""
    name = C.create_unicode_buffer(300)
    return name.value if kernel32.GetShortPathNameW(str(path), name, 300) else str(path)
