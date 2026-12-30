"""Checks the tag reader on tiny made-up files of every format. Run with: python -m unittest discover tests"""
import faulthandler
import io
import sys
import tempfile
import unittest
from base64 import b64encode
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
from shell import tags

JPEG = b"\xff\xd8\xff\xe0" + b"picture " * 40
SOUND = b"\xff\xfb\x90\x00" + bytes(413)
be, le = (lambda n, size=4: n.to_bytes(size, "big")), (lambda n, size=4: n.to_bytes(size, "little"))
seven = lambda n: bytes([n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127])


def id3(version, frames, flags=0, extended=b""):
    body = extended
    for name, data in frames:
        size = be(len(data), 3) if version == 2 else seven(len(data)) if version == 4 else be(len(data))
        body += name + size + (b"" if version == 2 else b"\0\0") + data
    body += bytes(64)
    return b"ID3" + bytes([version, 0, flags]) + seven(len(body)) + body


def vorbis(*pairs):
    items = [f"{k}={v}".encode() for k, v in pairs]
    return le(4) + b"test" + le(len(items)) + b"".join(le(len(i)) + i for i in items)


def flac_picture(data=JPEG):
    return be(3) + be(10) + b"image/jpeg" + be(5) + b"front" + bytes(16) + be(len(data)) + data


def pages(*packets):
    """Cut packets into OGG pages of at most four pieces, so the reader has to join them up again."""
    sizes, data = [], b"".join(packets)
    for p in packets:
        sizes += [255] * (len(p) // 255) + [len(p) % 255]
    out, at = b"", 0
    for i in range(0, len(sizes), 4):
        now = sizes[i:i + 4]
        out += b"OggS" + bytes(22) + bytes([len(now)]) + bytes(now) + data[at:at + sum(now)]
        at += sum(now)
    return out


def box(name, *inside):
    data = b"".join(inside)
    return be(8 + len(data)) + name + data


def chunk(name, data):
    return name + le(len(data)) + data + b"\0" * (len(data) % 2)


def riff(*parts):
    return b"RIFF" + le(4 + sum(map(len, parts))) + b"WAVE" + b"".join(parts)


def names(path):
    return {key: tags.read(path)[key] for key in ("title", "artist", "album")}


class Tags(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)

    def file(self, name, data):
        path = Path(self.folder.name, name)
        path.write_bytes(data)
        return path

    def check(self, path, title, artist, album="", cover=None):
        self.assertEqual(names(path), {"title": title, "artist": artist, "album": album})
        self.assertEqual(tags.cover(path), cover and ("image/jpeg", cover))

    def lasts(self, path, seconds, kbps, channels):
        found = tags.read(path)
        self.assertAlmostEqual(found["seconds"], seconds, 2)
        self.assertEqual((found["kbps"], found["channels"]), (kbps, channels))

    def test_id3_v23_with_utf16(self):
        path = self.file("a.mp3", id3(3, [
            (b"TIT2", b"\1" + "Für Elise ♫".encode("utf-16")), (b"TPE1", b"\0Beethoven\0"), (b"TALB", b"\0Piano  works"),
            (b"APIC", b"\0image/jpeg\0\3front\0" + JPEG)]) + SOUND)
        self.check(path, "Für Elise ♫", "Beethoven", "Piano works", JPEG)

    def test_id3_v24_with_wide_description(self):
        path = self.file("a.mp3", id3(4, [
            (b"TXXX", b"\3ignore\0me"), (b"APIC", b"\1image/jpeg\0\3" + "é".encode("utf-16") + b"\0\0" + JPEG),
            (b"TIT2", "\3Jóga".encode()), (b"TPE1", "\3Björk\0Someone else".encode())]) + SOUND)
        self.check(path, "Jóga", "Björk", cover=JPEG)

    def test_id3_v22(self):
        path = self.file("a.mp3", id3(2, [(b"TT2", b"\0Old"), (b"TP1", b"\0Older"), (b"TAL", b"\0Oldest"), (b"PIC", b"\0JPG\3x\0" + JPEG)]) + SOUND)
        self.check(path, "Old", "Older", "Oldest", JPEG)

    def test_id3_unsynchronised(self):
        plain = id3(3, [(b"APIC", b"\0image/jpeg\0\3\0" + JPEG), (b"TIT2", b"\0Zeroes")])
        body = plain[10:].replace(b"\xff", b"\xff\0")
        path = self.file("a.mp3", b"ID3\3\0\x80" + seven(len(body)) + body + SOUND)
        self.check(path, "Zeroes", "", cover=JPEG)

    def test_id3_extended_header(self):
        self.check(self.file("a.mp3", id3(3, [(b"TIT2", b"\0Extended")], 0x40, be(6) + bytes(6)) + SOUND), "Extended", "")
        self.check(self.file("b.mp3", id3(4, [(b"TIT2", b"\0Extended")], 0x40, seven(6) + b"\1\0") + SOUND), "Extended", "")

    def test_old_tag_fills_the_gaps(self):
        end = b"TAG" + b"Ignored".ljust(30, b"\0") + b"From the end".ljust(30, b"\0") + b"Last".ljust(30) + bytes(35)
        self.check(self.file("a.mp3", id3(3, [(b"TIT2", b"\0From the start")]) + SOUND + end), "From the start", "From the end", "Last")
        self.check(self.file("b.mp3", SOUND + end), "Ignored", "From the end", "Last")

    def test_flac(self):
        blocks = [(0, bytes(34)), (4, vorbis(("title", "Lossless"), ("ARTIST", "Someone"), ("Album", "Hi-fi"))), (6, flac_picture())]
        data = b"fLaC" + b"".join(bytes([kind | (0x80 if kind == 6 else 0)]) + be(len(b), 3) + b for kind, b in blocks)
        self.check(self.file("a.flac", data + SOUND), "Lossless", "Someone", "Hi-fi", JPEG)

    def test_ogg_and_opus(self):
        big = JPEG + bytes(3000)
        for start, head in ((b"\1vorbis", b"\3vorbis"), (b"OpusHead", b"OpusTags")):
            note = vorbis(("TITLE", "Paged"), ("ARTIST", "Pieces"), ("METADATA_BLOCK_PICTURE", b64encode(flac_picture(big)).decode()))
            self.check(self.file("a.ogg", pages(start + bytes(20), head + note, b"music" * 100)), "Paged", "Pieces", cover=big)

    def test_m4a_with_the_facts_at_the_end(self):
        item = lambda name, kind, data: box(name, box(b"data", be(kind), bytes(4), data))
        facts = box(b"ilst", item(b"\xa9nam", 1, "Señorita".encode()), item(b"\xa9ART", 1, b"Apple"), item(b"covr", 13, JPEG))
        data = box(b"ftyp", b"M4A ") + box(b"mdat", bytes(5000)) + box(b"moov", box(b"mvhd", bytes(100)), box(b"udta", box(b"meta", bytes(4), box(b"hdlr", bytes(25)), facts)))
        self.check(self.file("a.m4a", data), "Señorita", "Apple", cover=JPEG)

    def test_wav(self):
        info = chunk(b"LIST", b"INFO" + chunk(b"INAM", b"Wave\0") + chunk(b"IART", "Zoë\0".encode("cp1252")))
        self.check(self.file("a.wav", riff(chunk(b"fmt ", bytes(16)), chunk(b"data", bytes(2001)), info)), "Wave", "Zoë")
        self.check(self.file("b.wav", riff(chunk(b"id3 ", id3(3, [(b"TIT2", b"\0Tagged")])), chunk(b"data", bytes(10)))), "Tagged", "")

    def test_mp3_length(self):
        self.lasts(self.file("steady.mp3", SOUND * 1000), 1000 * 1152 / 44100, 128, 2)
        self.lasts(self.file("tagged.mp3", id3(3, [(b"TIT2", b"\0Tagged")]) + SOUND * 1000), 1000 * 1152 / 44100, 128, 2)
        low = b"\xff\xf3\x84\xc0" + bytes(188)         # MPEG 2, 64 kbps, 24 kHz, mono
        self.lasts(self.file("low.mp3", b"\xff\xfb junk first" + low * 1000), 24, 64, 1)
        for note in (SOUND[:36] + b"Xing" + be(1) + be(3000), SOUND[:36] + b"Info" + be(3) + be(3000), SOUND[:36] + b"VBRI" + bytes(10) + be(3000)):
            self.lasts(self.file("uneven.mp3", note.ljust(417, b"\0") + SOUND * 999), 3000 * 1152 / 44100, 43, 2)

    def test_flac_length(self):
        facts = bytes(10) + be(44100 << 44 | 1 << 41 | 15 << 36 | 44100 * 90, 8) + bytes(16)
        self.lasts(self.file("a.flac", b"fLaC\x80" + be(34, 3) + facts + bytes(900_000)), 90, 80, 2)

    def test_ogg_and_opus_length(self):
        for first, samples, seconds in ((b"\1vorbis" + le(0) + b"\2" + le(48000) + bytes(14), 480_000, 10), (b"OpusHead\1\2" + le(312, 2) + le(44100) + bytes(3), 480_312, 10)):
            data = pages(first, (b"\3vorbis" if b"vorbis" in first else b"OpusTags") + vorbis(("TITLE", "x")))
            data += bytes(99_971) + b"OggS" + bytes(2) + le(samples, 8) + bytes(12) + b"\1\xff"
            self.lasts(self.file("a.ogg", data), seconds, 80, 2)

    def test_m4a_length(self):
        sound = box(b"trak", box(b"mdia", box(b"minf", box(b"stbl", box(b"stsd", bytes(4), be(1), box(b"mp4a", bytes(16), be(2, 2), bytes(30)))))))
        for head in (bytes(12) + be(1000) + be(60_000) + bytes(80), b"\1" + bytes(19) + be(1000) + be(60_000, 8) + bytes(80)):
            data = box(b"ftyp", b"M4A ") + box(b"moov", box(b"mvhd", head), sound) + box(b"mdat", bytes(960_000))
            self.lasts(self.file("a.m4a", data), 60, 128, 2)

    def test_wav_length(self):
        how = lambda channels, rate: chunk(b"fmt ", le(1, 2) + le(channels, 2) + le(rate) + le(rate * channels * 2) + le(channels * 2, 2) + le(16, 2))
        self.lasts(self.file("a.wav", riff(how(2, 44100), chunk(b"data", bytes(441_000)))), 2.5, 1411, 2)
        self.lasts(self.file("b.wav", riff(how(1, 8000), b"data\xff\xff\xff\xff" + bytes(16_000))), 1, 128, 1)     # recorded without knowing how long it would get

    def test_names(self):
        for name, title, artist in (
            ("03 - Daft Punk - One More Time", "One More Time", "Daft Punk"), ("01 Intro", "Intro", ""), ("99 Luftballons", "99 Luftballons", ""),
            ("7. Seventh", "Seventh", ""), ("a_ha - take_on_me", "take on me", "a ha"), ("1979", "1979", ""), ("12", "12", "")):
            self.assertEqual(names(self.file(name + ".mp3", SOUND)), {"title": title, "artist": artist, "album": ""}, name)

    def test_cover_from_the_folder(self):
        path = self.file("a.mp3", SOUND)
        self.assertIsNone(tags.cover(path))
        self.file("folder.jpg", JPEG)
        self.assertEqual(tags.cover(path), ("image/jpeg", JPEG))

    def test_damage_never_raises(self):
        self.assertEqual(tags.read(Path(self.folder.name, "missing.mp3"))["title"], "missing")
        good = [id3(3, [(b"TIT2", b"\0Good title"), (b"APIC", b"\0image/jpeg\0\3x\0" + JPEG)]) + SOUND, SOUND * 2, b"fLaC\0" + be(34, 3) + b"\1" * 34 + b"\x84" + be(900, 3) + vorbis(("TITLE", "x")),
                pages(b"\1vorbis" + b"\1" * 23, b"\3vorbis" + vorbis(("TITLE", "y" * 900))), pages(b"OpusHead" + b"\1" * 11, b"OpusTags" + vorbis(("TITLE", "y"))),
                box(b"ftyp", b"M4A ") + box(b"moov", box(b"mvhd", bytes(100)), box(b"udta", bytes(50))), b"RIFF\xff\xff\xff\x7fWAVELIST\xff\xff\xff\x7fINFO", riff(chunk(b"fmt ", b"\1" * 16), chunk(b"data", bytes(9)))]
        faulthandler.dump_traceback_later(30, exit=True)      # a reader stuck in a loop should say where
        self.addCleanup(faulthandler.cancel_dump_traceback_later)
        self.addCleanup(lambda: delattr(tags, "open"))
        for data in good:
            cuts, flips = [data[:n] for n in range(len(data))], [data[:n] + b"\xff" + data[n + 1:] for n in range(min(len(data), 400))]
            for bad in cuts + flips:
                tags.open = lambda *_: io.BytesIO(bad)          # stands in for the real file, which would be slow
                tags.scan("a.mp3", picture=True)


if __name__ == "__main__":
    unittest.main()
