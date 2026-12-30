"""Just enough COM to talk to Windows.

COM is how parts of Windows talk to each other, whatever language they were written
in. An object is only a pointer to a table of functions. There are no names at this
level: calling a method means knowing its place in the table, and an interface is a
long number, a GUID, that says which table you want.
"""
import ctypes as C
from ctypes import wintypes as W

ole32 = C.WinDLL("ole32")
NO_SUCH_INTERFACE = -2147467262
_alive = []                                  # Windows holds pointers to these, so Python must not tidy them away


class GUID(C.Structure):
    _fields_ = [("raw", C.c_ubyte * 16)]

    def __init__(self, text):
        super().__init__()
        ole32.CLSIDFromString(C.c_wchar_p("{" + text + "}"), C.byref(self))


class Com:
    """obj(5, "https://…") calls the sixth method in obj's table."""

    def __init__(self, pointer):
        self.pointer = getattr(pointer, "value", pointer)

    def __call__(self, place, *values):
        kinds = [type(v) if isinstance(v, (C._SimpleCData, C.Structure)) else C.c_int if isinstance(v, int)
                 else C.c_wchar_p if isinstance(v, str) else C.c_void_p for v in values]
        table = C.cast(self.pointer, C.POINTER(C.POINTER(C.c_void_p)))[0]
        return C.WINFUNCTYPE(C.HRESULT, C.c_void_p, *kinds)(table[place])(self.pointer, *values)    # raises OSError if it fails

    def get(self, place, *values):
        """For methods that hand back another object."""
        found = C.c_void_p()
        self(place, *values, C.byref(found))
        return Com(found)

    def text(self, place, *values):
        """For methods that hand back text, which is then ours to free."""
        found = C.c_void_p()
        self(place, *values, C.byref(found))
        text = C.wstring_at(found) if found else ""
        ole32.CoTaskMemFree(found)
        return text

    def cast(self, interface):
        """Ask for a newer or different table for the same object. Raises OSError if it has none."""
        return self.get(0, C.byref(GUID(interface)))

    def release(self):
        table = C.cast(self.pointer, C.POINTER(C.POINTER(C.c_void_p)))[0]
        C.WINFUNCTYPE(C.c_ulong, C.c_void_p)(table[2])(self.pointer)


def listener(interface, function, *kinds):
    """The other direction: an object of our own whose one method calls a Python function."""
    known = {bytes(GUID(i).raw) for i in ("00000000-0000-0000-C000-000000000046", interface)}

    def query(this, wanted, out):
        yes = C.string_at(wanted, 16) in known
        out[0] = this if yes else None
        return 0 if yes else NO_SUCH_INTERFACE

    def invoke(this, *values):
        function(*values)
        return 0

    count = C.WINFUNCTYPE(C.c_ulong, C.c_void_p)
    methods = [C.WINFUNCTYPE(C.c_long, C.c_void_p, C.c_void_p, C.POINTER(C.c_void_p))(query),
               count(lambda this: 1), count(lambda this: 1), C.WINFUNCTYPE(C.c_long, C.c_void_p, *kinds)(invoke)]
    table = (C.c_void_p * 4)(*[C.cast(m, C.c_void_p).value for m in methods])
    this = C.c_void_p(C.addressof(table))
    _alive.append((methods, table, this))
    return C.c_void_p(C.addressof(this))
