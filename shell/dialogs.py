"""The normal Windows dialogs for picking files or a folder."""
import ctypes as C
from ctypes import wintypes as W

from .com import GUID, Com, ole32
from .library import KINDS

shell32 = C.WinDLL("shell32")
CANCELLED = -2147023673
FOLDERS, REAL_FILES, MANY, MUST_EXIST = 0x20, 0x40, 0x200, 0x1000


class Filter(C.Structure):
    _fields_ = [("name", W.LPCWSTR), ("pattern", W.LPCWSTR)]


def pick(what, owner=None):
    """Ask for "files", a "folder" or "soloist". Returns the paths, or nothing if they changed their mind."""
    ole32.CoInitializeEx(None, 2)
    try:
        dialog = C.c_void_p()
        C.HRESULT(ole32.CoCreateInstance(C.byref(GUID("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")), None, 1,
                                         C.byref(GUID("D57C7288-D4AD-4768-BE02-9D969532D960")), C.byref(dialog)))
        dialog = Com(dialog)
        options = W.DWORD()
        dialog(10, C.byref(options))
        dialog(9, W.DWORD(options.value | REAL_FILES | MUST_EXIST | {"folder": FOLDERS, "files": MANY, "soloist": 0}[what]))
        dialog(17, {"folder": "Add a folder of music", "files": "Open music", "soloist": "Where is soloist.exe?"}[what])
        if what == "soloist":
            dialog(4, W.UINT(1), (Filter * 1)(("Soloist", "soloist.exe")))
        if what == "files":
            music = ";".join("*" + ending for ending in KINDS)
            filters = (Filter * 2)(("Music", music), ("Everything", "*.*"))
            dialog(4, W.UINT(2), filters)
        start = C.c_void_p()                 # the first time, begin in the Music folder; after that Windows remembers
        folder = "374DE290-123F-4565-9164-39C4925E467B" if what == "soloist" else "4BD8D571-6D19-48D3-BE97-422220080E43"
        if shell32.SHGetKnownFolderItem(C.byref(GUID(folder)), 0, None,
                                        C.byref(GUID("43826D1E-E718-42EE-BC55-A1E261C37BFE")), C.byref(start)) == 0:
            dialog(12 if what == "soloist" else 11, start)          # always look for Soloist in Downloads
        try:
            dialog(3, C.c_void_p(owner))
        except OSError as err:
            if err.winerror == CANCELLED:
                return []
            raise
        chosen, count = dialog.get(27), W.DWORD()
        chosen(7, C.byref(count))
        return [chosen.get(8, W.DWORD(i)).text(5, C.c_int(0x80058000 - (1 << 32))) for i in range(count.value)]
    finally:
        ole32.CoUninitialize()
