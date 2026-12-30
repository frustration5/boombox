"""The window: a plain Windows window with a web view filling it.

Windows 11 comes with WebView2, which is the engine of the Edge browser in a form
other programs can use. This file opens a window, puts a web view in it, and passes
messages between the page and Windows.
"""
import ctypes as C
import json
import os
import traceback
import winreg
from ctypes import wintypes as W

from . import dialogs, shortcut
from .com import Com, listener, ole32

user32, gdi32, dwmapi, shell32, kernel32 = (C.WinDLL(name) for name in ("user32", "gdi32", "dwmapi", "shell32", "kernel32"))
Answer = C.WINFUNCTYPE(C.c_ssize_t, W.HWND, W.UINT, W.WPARAM, W.LPARAM)
for function in (user32.DefWindowProcW, user32.SendMessageW, user32.PostMessageW):
    function.argtypes, function.restype = [W.HWND, W.UINT, W.WPARAM, W.LPARAM], C.c_ssize_t
for function in (user32.CreateWindowExW, user32.FindWindowW, user32.LoadImageW, user32.LoadCursorW, user32.MonitorFromWindow,
                 user32.SetClassLongPtrW, user32.BeginPaint, gdi32.CreateSolidBrush, gdi32.GetStockObject, kernel32.GetModuleHandleW):
    function.restype = C.c_void_p            # these return handles, which don't always fit in the usual 32 bits
user32.GetAsyncKeyState.restype = C.c_short

# Windows' own numbers for its messages, commands and styles
DESTROY, SIZE, FOCUS, CLOSE, COPY_DATA, MOVE, PAINT = 0x02, 0x05, 0x07, 0x10, 0x4A, 0x03, 0x0F
MIN_MAX, SET_ICON, SHAPE, PRESS, COMMAND, NEW_DPI = 0x24, 0x80, 0x83, 0xA1, 0x112, 0x2E0
COMMANDS = {"min": 0xF020, "max": 0xF030, "restore": 0xF120, "close": 0xF060}
NORMAL = 0x00CF0000                          # a window with a title bar and edges you can drag
DEFAULT, SMALLEST = (1220, 700), (760, 500)  # in pixels on an ordinary screen


class Placement(C.Structure):
    _fields_ = [("length", W.UINT), ("flags", W.UINT), ("show", W.UINT), ("min", W.POINT), ("max", W.POINT), ("normal", W.RECT)]


class MonitorInfo(C.Structure):
    _fields_ = [("size", W.DWORD), ("all", W.RECT), ("work", W.RECT), ("flags", W.DWORD)]


class CopyData(C.Structure):
    _fields_ = [("kind", C.c_size_t), ("size", W.DWORD), ("data", C.c_char_p)]


class WindowClass(C.Structure):
    _fields_ = [("style", W.UINT), ("answer", Answer), ("extra", C.c_int), ("extra2", C.c_int), ("instance", C.c_void_p), ("icon", C.c_void_p),
                ("cursor", C.c_void_p), ("brush", C.c_void_p), ("menu", W.LPCWSTR), ("name", W.LPCWSTR)]


def complain(text):
    user32.MessageBoxW(None, text, "Boombox", 0x10)


def hand_over(name, paths):
    """If Boombox is already open, give it the songs and bring it to the front."""
    other = user32.FindWindowW(name, None)
    if other:
        data = json.dumps(paths).encode()
        user32.SendMessageW(other, COPY_DATA, 0, C.addressof(CopyData(0, len(data), data)))
        if user32.IsIconic(W.HWND(other)):
            user32.SendMessageW(other, COMMAND, COMMANDS["restore"], 0)
        user32.SetForegroundWindow(W.HWND(other))
    return bool(other)


class Window:
    def __init__(self, name, library, home, profile, handed=()):
        self.name, self.library, self.home, self.profile = name, library, home, profile
        self.handed = list(handed)           # songs from outside the page: dropped on it, or opened from Explorer
        self.saved = {"place": None, "face": "#e6eef6", **(library.saved["window"] or {})}
        self.hwnd = self.view = self.page = self.before_full = None
        self.drawn = False
        self.answer = Answer(self.on_message)
        self.answers = {SHAPE: self.on_shape, MIN_MAX: self.on_min_max, SIZE: self.on_size, MOVE: self.on_move, FOCUS: self.on_focus,
                        NEW_DPI: self.on_new_dpi, COPY_DATA: self.on_copy_data, CLOSE: self.on_close, DESTROY: self.on_destroy, PAINT: self.on_paint}

    def pick(self, what):
        """Find new songs. The server calls this from its own thread, so the window stays alive meanwhile."""
        if what == "handed":
            paths, self.handed = self.handed, []
            return paths
        return dialogs.pick(what, self.hwnd)

    def run(self, url):
        self.url = url
        user32.SetProcessDpiAwarenessContext(C.c_void_p(-4))
        shell32.SetCurrentProcessExplicitAppUserModelID("Boombox")       # our own taskbar button, not Python's
        ole32.CoInitializeEx(None, 2)
        self.open()
        try:
            shortcut.make(self.home)
            shortcut.pinnable(self.hwnd, self.home)
        except OSError:                      # handy, but no reason not to start
            traceback.print_exc()
        self.start_web_view()
        message = W.MSG()
        while user32.GetMessageW(C.byref(message), None, 0, 0) > 0:
            user32.TranslateMessage(C.byref(message))
            user32.DispatchMessageW(C.byref(message))

    # ------------------------------------------------------------ The window

    def open(self):
        here = C.c_void_p(kernel32.GetModuleHandleW(None))
        kind = WindowClass(0, self.answer, 0, 0, here, None, user32.LoadCursorW(None, C.c_void_p(32512)), None, None, self.name)
        user32.RegisterClassW(C.byref(kind))
        user32.CreateWindowExW(0, self.name, "Boombox", NORMAL, 0, 0, *DEFAULT, None, None, here, None)
        for big, size in ((0, 49), (1, 11)):
            size = user32.GetSystemMetrics(size)
            image = user32.LoadImageW(None, str(self.home / "boombox.ico"), 1, size, size, 0x10)
            user32.SendMessageW(self.hwnd, SET_ICON, big, image or 0)
        self.paint(self.saved["face"])
        place = Placement(C.sizeof(Placement))
        if self.saved["place"]:
            place.show, *edges = self.saved["place"]
            place.normal = W.RECT(*edges)
        else:                                # the first time: in the middle of the screen
            room = W.RECT()
            user32.SystemParametersInfoW(0x30, 0, C.byref(room), 0)
            wide, high = room.right - room.left, room.bottom - room.top
            w, h = (min(self.scale(want), limit * 9 // 10) for want, limit in zip(DEFAULT, (wide, high)))
            left, top = room.left + (wide - w) // 2, room.top + (high - h) // 2
            place.show, place.normal = 1, W.RECT(left, top, left + w, top + h)
        user32.SetWindowPlacement(W.HWND(self.hwnd), C.byref(place))     # also moves it back if that screen is gone
        user32.SetForegroundWindow(W.HWND(self.hwnd))

    def scale(self, pixels):
        return pixels * user32.GetDpiForWindow(W.HWND(self.hwnd)) // 96

    def place(self):
        place = Placement(C.sizeof(Placement))
        user32.GetWindowPlacement(W.HWND(self.hwnd), C.byref(place))
        return place

    @property
    def is_max(self):
        return bool(user32.IsZoomed(W.HWND(self.hwnd)))

    def on_message(self, hwnd, message, w, l):
        self.hwnd = hwnd
        result = None
        if answer := self.answers.get(message):
            try:
                result = answer(w, l)
            except Exception:                # a mistake here must never leave a window that won't close
                traceback.print_exc()
        return user32.DefWindowProcW(hwnd, message, w, l) if result is None else result

    def on_shape(self, w, l):
        """Hide the title bar: the page starts at the very top. The other three edges keep their normal borders."""
        edges = C.cast(l, C.POINTER(W.RECT))[0]
        top = edges.top
        user32.DefWindowProcW(self.hwnd, SHAPE, w, l)
        dpi = user32.GetDpiForWindow(W.HWND(self.hwnd))
        beyond = user32.GetSystemMetricsForDpi(33, dpi) + user32.GetSystemMetricsForDpi(92, dpi)
        edges.top = top + (beyond if self.is_max and not self.before_full else 0)    # a maximized window hangs over the screen's edge
        return 0

    def on_min_max(self, w, l):
        points = C.cast(l, C.POINTER(W.POINT * 5))[0]
        points[3] = W.POINT(*map(self.scale, SMALLEST))
        return 0

    def on_size(self, w, l):
        if self.view:
            self.view(4, int(w != 1))        # draw nothing while minimized
            if w != 1:
                self.fill()
                self.tell_state()

    def on_move(self, w, l):
        if self.view:
            self.view(23)                    # so drop-down lists open in the right place

    def on_focus(self, w, l):
        if self.view:
            self.view(12, 0)

    def on_new_dpi(self, w, l):              # moved to a screen with another scale
        to = C.cast(l, C.POINTER(W.RECT))[0]
        user32.SetWindowPos(W.HWND(self.hwnd), None, to.left, to.top, to.right - to.left, to.bottom - to.top, 0x14)
        return 0

    def on_paint(self, w, l):
        """Starting the web view takes a few seconds. Say so, until the page covers this up."""
        if self.drawn:
            return None
        hwnd, paper, room = W.HWND(self.hwnd), C.create_string_buffer(72), W.RECT()
        ink = C.c_void_p(user32.BeginPaint(hwnd, paper))
        user32.GetClientRect(hwnd, C.byref(room))
        gdi32.SelectObject(ink, C.c_void_p(gdi32.GetStockObject(17)))    # the ordinary Windows font
        gdi32.SetBkMode(ink, 1)
        user32.DrawTextW(ink, "Boombox is starting…", -1, C.byref(room), 0x25)       # in the middle
        user32.EndPaint(hwnd, paper)
        return 0

    def on_copy_data(self, w, l):
        parcel = C.cast(l, C.POINTER(CopyData))[0]
        self.take(json.loads(C.string_at(parcel.data, parcel.size)))
        return 1

    def on_close(self, w, l):
        place = self.before_full or self.place()
        spot = place.normal
        self.library.save(window={**self.saved, "place": [3 if place.show == 3 else 1, spot.left, spot.top, spot.right, spot.bottom]})

    def on_destroy(self, w, l):
        if self.view:
            self.view(24)
        user32.PostQuitMessage(0)

    # ---------------------------------------------------------- The web view

    def start_web_view(self):
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\ClientState\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}") as key:
                folder = winreg.QueryValueEx(key, "EBWebView")[0]
            engine = C.WinDLL(os.path.join(folder, "EBWebView", "x64", "EmbeddedBrowserWebView.dll"))
        except OSError:
            raise RuntimeError("Boombox needs Microsoft's WebView2 Runtime, which normally comes with Windows 11 and Edge. It wasn't found on this computer.")
        # Browsers normally keep quiet until you click something. This page is ours, so let it play right away.
        extra = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--autoplay-policy=no-user-gesture-required {extra}"
        start = engine.CreateWebViewEnvironmentWithOptionsInternal
        start.argtypes, start.restype = [C.c_bool, C.c_int, C.c_wchar_p, C.c_void_p, C.c_void_p], C.HRESULT
        start(True, 0, str(self.profile), None, listener("4E8A3389-C9D8-4BD2-B6B5-124FEE6CC14D", self.on_engine, C.c_long, C.c_void_p))

    def on_engine(self, result, engine):
        if self.worked(result):
            Com(engine)(3, C.c_void_p(self.hwnd), listener("6C4819F3-C9B7-4260-8127-C9F5BDE7F68C", self.on_view, C.c_long, C.c_void_p))

    def on_view(self, result, view):
        if not self.worked(result):
            return
        self.view = Com(view)
        self.view(1)                         # AddRef: we are keeping this one
        self.page = self.view.get(25)
        self.view.cast("C979903E-D4CA-4228-92EB-47EE3FA96EAB")(27, C.c_uint32(0))         # see-through until the page draws
        settings = self.page.get(3)
        settings(10, 0)                      # no status bar
        settings(14, 0)                      # no browser menu on right-click
        settings(18, 0)                      # no zooming with Ctrl and the wheel
        self.page(34, listener("57213F19-00E6-49FA-8E07-898EA01ECBD2", self.on_ask, C.c_void_p, C.c_void_p), C.byref(C.c_longlong()))
        self.fill()
        self.page(5, self.url)
        self.view(12, 0)

    def worked(self, result):
        if result < 0:
            complain(f"Windows couldn't start the web view (error {result & 0xFFFFFFFF:08X}). Closing other copies of Boombox may help.")
            user32.DestroyWindow(W.HWND(self.hwnd))
        return result >= 0

    def fill(self):
        room = W.RECT()
        user32.GetClientRect(W.HWND(self.hwnd), C.byref(room))
        self.view(6, room)

    # ------------------------------------------------ Talking with the page

    def tell(self, **news):
        if self.page:
            self.page(32, json.dumps(news))

    def tell_state(self):
        self.tell(max=self.is_max, full=bool(self.before_full))

    def take(self, paths):
        """Keep these songs until the page comes to collect them."""
        self.handed += paths
        if self.handed:
            self.tell(handed=True)

    def on_ask(self, page, message):
        """The page asks for something by name: {"do": "title", "text": "…"} calls do_title(text="…")."""
        message = Com(message)
        ask = json.loads(message.text(4))
        what = ask.pop("do")
        if what == "drop":
            self.take(files_in(message))
        elif what in COMMANDS:
            what = "restore" if what == "max" and self.is_max else what
            user32.PostMessageW(self.hwnd, COMMAND, COMMANDS[what], 0)
        else:
            getattr(self, "do_" + what)(**ask)

    def do_ready(self):
        self.tell_state()
        self.take([])

    def do_drawn(self):
        self.drawn = True

    def do_title(self, text):
        user32.SetWindowTextW(W.HWND(self.hwnd), text)

    def do_look(self, face, edge, round):
        """Match the parts that Windows draws to the skin: the backdrop, the outline and the corners."""
        self.saved["face"] = face
        self.paint(face)
        for attribute, value in ((33, 2 if round else 1), (34, rgb(edge) if edge else 0xFFFFFFFE)):      # the last one means no outline
            dwmapi.DwmSetWindowAttribute(W.HWND(self.hwnd), attribute, C.byref(W.DWORD(value)), 4)

    def do_drag(self, edge):
        """Windows can move and size windows itself, if it believes the press was on its own title bar or border."""
        button = 2 if user32.GetSystemMetrics(23) else 1                 # left-handed mice swap them
        if user32.GetAsyncKeyState(button) < 0:                          # still held down?
            at = W.POINT()
            user32.GetCursorPos(C.byref(at))
            user32.ReleaseCapture()
            user32.PostMessageW(self.hwnd, PRESS, edge, (at.y & 0xFFFF) << 16 | at.x & 0xFFFF)

    def do_full(self):
        hwnd, info = W.HWND(self.hwnd), MonitorInfo(C.sizeof(MonitorInfo))
        style = user32.GetWindowLongW(hwnd, -16)
        if self.before_full:
            place, self.before_full = self.before_full, None
            user32.SetWindowLongW(hwnd, -16, style | NORMAL)
            user32.SetWindowPlacement(hwnd, C.byref(place))
            user32.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x227)
        else:
            self.before_full = self.place()
            user32.GetMonitorInfoW(C.c_void_p(user32.MonitorFromWindow(hwnd, 2)), C.byref(info))
            screen = info.all
            user32.SetWindowLongW(hwnd, -16, style & ~NORMAL)
            user32.SetWindowPos(hwnd, None, screen.left, screen.top, screen.right - screen.left, screen.bottom - screen.top, 0x220)
        self.tell_state()

    def paint(self, face):
        """The colour you see before the page has drawn, and at the edges while you resize."""
        old = user32.SetClassLongPtrW(W.HWND(self.hwnd), -10, C.c_void_p(gdi32.CreateSolidBrush(rgb(face))))
        gdi32.DeleteObject(C.c_void_p(old))
        user32.InvalidateRect(W.HWND(self.hwnd), None, True)


def rgb(text):
    """'#rrggbb' as a number. Windows wants the red part lowest."""
    return int.from_bytes(bytes.fromhex(text[1:]), "little")


def files_in(message):
    """The paths of files dropped on the page. Pages never see paths, but the web view tells us."""
    files, count = message.cast("06FC7AB7-C90C-4297-9389-33CA01CF6D5E").get(6), W.UINT()
    files(3, C.byref(count))
    return [files.get(4, W.UINT(i)).cast("F2C19559-6BC1-4583-A757-90021BE9AFEC").text(3) for i in range(count.value)]
