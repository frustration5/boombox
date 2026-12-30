"""What a music file says about itself: title, artist, album, cover picture, and how long it plays.

Every format hides this in its own way, so there is one small reader for each:
  MP3         an ID3 tag, a list of frames with short names (TIT2 is the title)
  FLAC        blocks at the start of the file, with NAME=value comments
  OGG, OPUS   the same comments, packed into the second packet
  M4A, MP4    boxes inside boxes inside boxes
  WAV         chunks, one of which may be a LIST of facts or a whole ID3 tag

They only look at the edges of a file, never at all the music, so a big folder goes quickly.
"""
import io
import re
import struct
from base64 import b64decode
from itertools import chain
from pathlib import Path

MOST = 24 << 20                 # a bigger tag than this is damaged, not generous
FRAMES = {b"TIT2": "title", b"TPE1": "artist", b"TALB": "album", b"TT2": "title", b"TP1": "artist", b"TAL": "album"}
COMMENTS = {"TITLE": "title", "ARTIST": "artist", "ALBUM": "album"}
BOXES = {b"\xa9nam": "title", b"\xa9ART": "artist", b"\xa9alb": "album"}
INFO = {b"INAM": "title", b"IART": "artist", b"IPRD": "album"}
KBPS = {3: (32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),       # by the version of MP3
        2: (8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)}
big = lambda data: int.from_bytes(data, "big")
little = lambda data: int.from_bytes(data, "little")


def read(path):
    """Title, artist, album, seconds, kbps and channels. Numbers it can't find are 0, and an untagged file is judged by its name."""
    path = Path(path)
    found = from_name(path.stem)
    tags = {k: v for k, v in scan(path, picture=False).items() if v}
    if "title" in tags:                      # a real title makes a guess at the artist worthless
        found = {}
    return {"title": path.stem, "artist": "", "album": "", "seconds": 0, "kbps": 0, "channels": 0, **found, **tags}


def cover(path):
    """The cover picture as (type, bytes), or None. Falls back to cover.jpg and friends in the same folder."""
    path = Path(path)
    data = scan(path, picture=True).get("cover")
    if not data:
        for name in ("cover", "folder", "front", "album"):
            for ending in (".jpg", ".jpeg", ".png"):
                beside = path.with_name(name + ending)
                if not data and beside.is_file() and beside.stat().st_size < MOST:
                    data = beside.read_bytes()
    kind = data and picture_type(data)
    return (kind, data) if kind else None


def picture_type(data):
    for start, kind in ((b"\xff\xd8", "image/jpeg"), (b"\x89PNG", "image/png"), (b"GIF8", "image/gif"), (b"BM", "image/bmp")):
        if data.startswith(start):
            return kind
    return "image/webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None


def from_name(stem):
    """Most untagged files are called something like '03 - Artist - Title'."""
    text = re.sub(r"^(?:0\d{1,2}|\d{1,3}\s*[.-])[\s._-]*(?=\S)", "", stem.replace("_", " ")).strip() or stem
    artist, dash, title = text.partition(" - ")
    return {"artist": artist.strip(), "title": title.strip()} if dash and title.strip() else {"title": text}


def scan(path, picture):
    """Work out the format from the first few bytes, then hand over to its reader."""
    found = {}
    try:
        with open(path, "rb") as f:
            start = f.read(12)
            f.seek(0)
            readers = ([id3, old_id3, mpeg] if start[:3] == b"ID3" else [flac] if start[:4] == b"fLaC" else [ogg] if start[:4] == b"OggS"
                       else [mp4] if start[4:8] == b"ftyp" else [wav] if start[:4] == b"RIFF" else [old_id3, mpeg])
            for key, value in chain(*(reader(f, picture) for reader in readers)):
                value = tidy(value) if isinstance(value, str) else value
                if value and key not in found:
                    found[key] = value
    except (OSError, ValueError, IndexError, ZeroDivisionError, struct.error):
        pass                                 # damaged or locked: keep whatever was read before that
    return found


def tidy(text):
    return " ".join(text.split("\0")[0].split())[:300]


def id3(f, picture):
    head = f.read(10)
    version, flags, size = head[3], head[5], seven(head[6:])
    end = f.tell() + size
    if flags & 0x80 and version < 4:         # "unsynchronised": a zero was slipped in after every FF
        data = f.read(min(size, MOST)).replace(b"\xff\x00", b"\xff")
        f, end = io.BytesIO(data), len(data)
    if flags & 0x40 and version > 2:         # an extended header, which nobody needs
        size = f.read(4)
        f.seek(seven(size) - 4 if version == 4 else big(size), 1)
    width = 3 if version == 2 else 4
    while f.tell() + width + 3 < end:
        name = f.read(width)
        size = big(f.read(3)) if version == 2 else (seven if version == 4 else big)(f.read(4))
        extra = f.read(2)[1] if version > 2 else 0
        if not name.strip(b"\0") or size <= 0 or f.tell() + size > end:
            break
        is_cover = name in (b"APIC", b"PIC")
        if name not in FRAMES and not (is_cover and picture) or size > MOST:
            f.seek(size, 1)
            continue
        body = f.read(size)
        if version == 4:
            body = body[4:] if extra & 1 else body
            body = body.replace(b"\xff\x00", b"\xff") if extra & 2 else body
        if not is_cover:
            yield FRAMES[name], words(body[0], body[1:])
            continue
        skip = 5 if version == 2 else body.index(b"\0", 1) + 2      # past the picture's type and role
        wide = body[0] in (1, 2)             # then a description, ending in one zero or two
        while any(body[skip:skip + 1 + wide]):
            skip += 1 + wide
        yield "cover", body[skip + 1 + wide:]


def seven(data):
    """ID3 sizes use 7 bits per byte, so they never look like the start of music."""
    return data[0] << 21 | data[1] << 14 | data[2] << 7 | data[3]


def words(coding, data):
    return data.decode(("latin-1", "utf-16", "utf-16-be", "utf-8")[coding & 3], "replace")


def old_id3(f, picture):
    """The 1996 version: the last 128 bytes of the file, 30 letters per field."""
    f.seek(0, 2)
    if f.tell() < 128:
        return
    f.seek(-128, 2)
    data = f.read(128)
    if data[:3] == b"TAG":
        for key, at in (("title", 3), ("artist", 33), ("album", 63)):
            yield key, data[at:at + 30].decode("latin-1")


def mpeg(f, picture):
    """An MP3 is a row of frames, 26 thousandths of a second each. A note in the first one says how many there
    are. No note? Then they are all the same size, so divide."""
    f.seek(0)
    head = f.read(10)
    start = 10 + seven(head[6:]) if head[:3] == b"ID3" else 0
    end = f.seek(0, 2)
    f.seek(start)
    data = f.read(1 << 16)
    for at in range(len(data) - 4):
        if data[at] != 255 or not (now := mp3_frame(data[at:at + 4])):
            continue
        size, samples, rate, channels = now
        if start + at + size + 4 <= end and not mp3_frame(data[at + size:at + size + 4]):
            continue                         # no second frame right behind it, so this only looked like one
        note = data[at:at + size]
        if (tag := max(note.find(b"Xing"), note.find(b"Info"))) > 0 and note[tag + 7] & 1:
            frames = big(note[tag + 8:tag + 12])
        elif (tag := note.find(b"VBRI")) > 0:
            frames = big(note[tag + 14:tag + 18])
        else:
            frames = (end - start - at) / size
        yield from pace(end - start - at, frames * samples / rate, channels)
        return


def mp3_frame(head):
    """The four bytes that start every frame, as (bytes long, samples, samples a second, channels)."""
    bits = big(head)
    version, layer, kbps, rate = bits >> 19 & 3, bits >> 17 & 3, bits >> 12 & 15, bits >> 10 & 3
    if bits >> 21 != 0x7FF or version == 1 or layer != 1 or kbps in (0, 15) or rate == 3:
        return None
    kbps, rate = KBPS[version or 2][kbps - 1], (44100, 48000, 32000)[rate] >> {3: 0, 2: 1, 0: 2}[version]
    samples = 1152 if version == 3 else 576
    return samples * kbps * 125 // rate + (bits >> 9 & 1), samples, rate, 1 if bits >> 6 & 3 == 3 else 2


def pace(size, seconds, channels):
    """How long, how many kilobits a second, and mono or stereo."""
    if seconds > 0:
        yield from (("seconds", seconds), ("kbps", round(size * 8 / seconds / 1000)), ("channels", channels))


def flac(f, picture):
    end = f.seek(0, 2)
    f.seek(4)
    last, facts = False, 0
    while not last:
        head = f.read(4)
        last, kind, size = head[0] & 0x80, head[0] & 0x7F, big(head[1:])
        if kind == 0:                        # 20 bits say the rate, 3 the channels, 5 the depth and 36 the number of samples
            facts = big(f.read(size)[10:18])
        elif kind == 4:
            yield from comments(f.read(size), picture)
        elif kind == 6 and picture:
            yield "cover", flac_picture(f.read(size))
        else:
            f.seek(size, 1)
    if facts >> 44:
        yield from pace(end - f.tell(), (facts & (1 << 36) - 1) / (facts >> 44), (facts >> 41 & 7) + 1)


def flac_picture(data):
    at = 8 + big(data[4:8])                  # past the role and the type
    at += 4 + big(data[at:at + 4]) + 16      # past the description and the size in pixels
    return data[at + 4:at + 4 + big(data[at:at + 4])]


def comments(data, picture):
    at = 4 + little(data[:4])
    count, at = little(data[at:at + 4]), at + 4
    for _ in range(min(count, 1000)):
        size, at = little(data[at:at + 4]), at + 4
        name, _, value = data[at:at + size].partition(b"=")
        at += size
        name = name.decode("ascii", "replace").upper()
        if name in COMMENTS:
            yield COMMENTS[name], value.decode("utf-8", "replace")
        elif name == "METADATA_BLOCK_PICTURE" and picture:
            yield "cover", flac_picture(b64decode(value))


def ogg(f, picture):
    """An OGG file is cut into pages, and one packet can spread over many of them."""
    packets, packet = [], b""
    while len(packets) < 2 and len(packet) < MOST:
        head = f.read(27)
        if head[:4] != b"OggS":
            return
        for size in f.read(head[26]):        # a piece shorter than 255 bytes ends the packet
            packet += f.read(size)
            if size < 255:
                packets.append(packet)
                packet = b""
    first, start = packets[0], {b"\x03vorbis": 7, b"OpusTag": 8}.get(packets[1][:7])
    if start:
        yield from comments(packets[1][start:], picture)
        begin, end = f.tell(), f.seek(0, 2)
        f.seek(max(0, end - (1 << 16)))      # every page says how far the music is by then, so the last one knows the length
        tail = f.read()
        samples, opus = little(tail[(last := tail.rindex(b"OggS")) + 6:last + 14]), start == 8
        yield from pace(end - begin, (samples - little(first[10:12])) / 48000 if opus else samples / little(first[12:16]), first[9 if opus else 11])


def boxes(f, end):
    while f.tell() + 8 <= end:
        start = f.tell()
        size, name = big(f.read(4)), f.read(4)
        size = big(f.read(8)) if size == 1 else size or end - start
        if size < 8:
            return
        yield name, start + size
        f.seek(start + size)


def mp4(f, picture):
    f.seek(0, 2)
    end = f.tell()
    f.seek(0)

    def dig(end, path):
        for name, stop in boxes(f, end):
            if name != path[0]:
                continue
            f.seek(4 if name == b"meta" else 0, 1)       # this one box starts with a version number
            if path[1:]:
                yield from dig(stop, path[1:])
            else:
                yield stop

    for stop in dig(end, [b"moov", b"udta", b"meta", b"ilst"]):
        for name, item in boxes(f, stop):
            if name in BOXES or (name == b"covr" and picture):
                for inner, data in boxes(f, item):
                    if inner == b"data":
                        f.seek(8, 1)
                        value = f.read(min(data - f.tell(), MOST))
                        yield ("cover", value) if name == b"covr" else (BOXES[name], value.decode("utf-8", "replace"))
    f.seek(0)
    size, seconds, channels = sum(stop - f.tell() for name, stop in boxes(f, end) if name == b"mdat"), 0, 0
    f.seek(0)
    for _ in dig(end, [b"moov", b"mvhd"]):
        head = f.read(32)
        seconds = big(head[24:32]) / big(head[20:24]) if head[0] else big(head[16:20]) / big(head[12:16])
    f.seek(0)
    for _ in dig(end, [b"moov", b"trak", b"mdia", b"minf", b"stbl", b"stsd"]):
        head = f.read(34)
        channels = channels or head[12:16] in (b"mp4a", b"alac") and big(head[32:34])
    yield from pace(size, seconds, channels)


def wav(f, picture):
    end, speed, channels = f.seek(0, 2), 0, 0
    f.seek(12)
    while len(head := f.read(8)) == 8:
        name, size = head[:4], little(head[4:])
        start = f.tell()
        if name == b"fmt ":
            head = f.read(16)
            channels, speed = little(head[2:4]), little(head[8:12])
        elif name == b"data" and speed:
            yield from pace(min(size, end - start), min(size, end - start) / speed, channels)
        elif name in (b"id3 ", b"ID3 "):
            yield from id3(io.BytesIO(f.read(min(size, MOST))), picture)
        elif name == b"LIST" and f.read(4) == b"INFO":
            while f.tell() + 8 <= start + size and (key := f.read(4)):      # a damaged size can point past the end
                length = little(f.read(4))
                value = f.read(length + length % 2)[:length]
                if key in INFO:
                    raw = value.split(b"\0")[0]
                    try:
                        yield INFO[key], raw.decode("utf-8")
                    except UnicodeDecodeError:
                        yield INFO[key], raw.decode("cp1252", "replace")
        f.seek(start + size + size % 2)
