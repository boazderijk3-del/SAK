"""Operationele media achter een interface (beslissingen.md #4 staat OPEN).

Nu: Postgres (sak.media). Straks: een objectopslag. Code buiten dit bestand
weet alleen van `bewaar` en `haal`, en van een id.
"""
import hashlib
import re
import struct
import uuid
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

TOEGESTAAN = {"image/jpeg", "image/png", "image/webp"}
MAX_BYTES = 3 * 1024 * 1024
# Filmpjes bij een bericht (Boaz, 08-12-2026). Kort houden: de database is
# klein, en opslag staat OPEN (beslissingen.md #4).
VIDEO = {"video/mp4", "video/quicktime", "video/webm"}
MAX_VIDEO = 20 * 1024 * 1024


def _soort(data: bytes) -> str | None:
    # Kijk naar de inhoud, niet naar wat de afzender zegt dat het is.
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp":
        return "video/quicktime" if data[8:10] == b"qt" else "video/mp4"
    if data[:4] == b"\x1a\x45\xdf\xa3":
        return "video/webm"
    return None


# Audit 12: het origineel van het toestel, onverkleind. Ruimer dan een gewone
# foto (telefoons maken 3 tot 10 MB), en ook HEIC (iPhone).
MAX_ORIGINEEL = 15 * 1024 * 1024
NL = ZoneInfo("Europe/Amsterdam")


def _heic(data: bytes) -> bool:
    return data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc")


def exif_opname(data: bytes) -> datetime | None:
    """DateTimeOriginal uit de EXIF van een jpeg (zonder Pillow). Zonder tijdzone in
    de EXIF lezen we de tijd als Nederlandse tijd: zo staat hij op het toestel."""
    if data[:2] != b"\xff\xd8":
        return None
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        merk, lengte = data[i + 1], struct.unpack(">H", data[i + 2:i + 4])[0]
        if merk == 0xE1 and data[i + 4:i + 10] == b"Exif\0\0":
            return _tiff_tijd(data[i + 10:i + 2 + lengte])
        if merk == 0xDA:   # beeld begint: geen EXIF meer
            return None
        i += 2 + lengte
    return None


def _tiff_tijd(t: bytes) -> datetime | None:
    try:
        e = "<" if t[:2] == b"II" else ">" if t[:2] == b"MM" else None
        if e is None:
            return None

        def ifd(off):
            n = struct.unpack(e + "H", t[off:off + 2])[0]
            uit = {}
            for k in range(n):
                p = off + 2 + 12 * k
                tag, typ, cnt = struct.unpack(e + "HHI", t[p:p + 8])
                waarde = t[p + 8:p + 12]
                if typ == 2:   # ASCII
                    o = struct.unpack(e + "I", waarde)[0] if cnt > 4 else None
                    raw = t[o:o + cnt] if o is not None else waarde[:cnt]
                    uit[tag] = raw.split(b"\0", 1)[0].decode("ascii", "replace")
                elif typ == 4:
                    uit[tag] = struct.unpack(e + "I", waarde)[0]
            return uit

        nul = ifd(struct.unpack(e + "I", t[4:8])[0])
        ex = ifd(nul[0x8769]) if 0x8769 in nul else {}
        tekst = ex.get(0x9003) or nul.get(0x0132)
        if not tekst:
            return None
        d = datetime.strptime(tekst.strip(), "%Y:%m:%d %H:%M:%S")
        zone = ex.get(0x9011)
        m = re.fullmatch(r"([+-])(\d\d):(\d\d)", (zone or "").strip())
        if m:
            from datetime import timedelta
            off = timedelta(hours=int(m[2]), minutes=int(m[3])) * (1 if m[1] == "+" else -1)
            return d.replace(tzinfo=timezone(off))
        return d.replace(tzinfo=NL)
    except (struct.error, KeyError, ValueError, IndexError):
        return None


def bewaar_origineel(con, data: bytes, door, bestandstijd: datetime | None = None) -> dict:
    """Het origineel: niets aan veranderd, eigen sha256, opnametijd uit EXIF of anders de bestandstijd."""
    mime = "image/heic" if _heic(data) else _soort(data)
    if mime not in TOEGESTAAN | {"image/heic"}:
        raise ValueError("geen afbeelding")
    if len(data) > MAX_ORIGINEEL:
        raise ValueError("origineel te groot")
    opname, bron = exif_opname(data), "exif"
    if opname is None and bestandstijd is not None:
        opname, bron = bestandstijd, "bestand"
    mid, sha = uuid.uuid4(), hashlib.sha256(data).hexdigest()
    con.execute("insert into sak.media (id, mime, data, publiek, door, sha256, origineel, opname, opname_bron)"
                " values (%s, %s, %s, false, %s, %s, true, %s, %s)",
                (mid, mime, data, door, sha, opname, bron if opname else None))
    return {"id": str(mid), "sha256": sha, "grootte": len(data),
            "opname": opname.isoformat() if opname else None, "opnameBron": bron if opname else None}


DATA_PARAM = re.compile(r";origineel=([0-9a-f-]{36})")


def origineel_uit(data_url: str) -> uuid.UUID | None:
    """Een verkleinde foto van de app draagt het id van zijn origineel in de kop
    van de data-URL (RFC 2397 staat parameters toe): data:image/jpeg;origineel=<id>;base64,…"""
    kop = data_url.split(",", 1)[0] if data_url.startswith("data:") else ""
    m = DATA_PARAM.search(kop)
    return uuid.UUID(m[1]) if m else None


def bewaar(con, data: bytes, publiek: bool = False, video: bool = False, door=None,
           origineel: uuid.UUID | None = None) -> uuid.UUID:
    mime = _soort(data)
    if mime in VIDEO and video:
        if len(data) > MAX_VIDEO:
            raise ValueError("filmpje te groot")
    elif mime not in TOEGESTAAN:
        raise ValueError("geen afbeelding")
    elif len(data) > MAX_BYTES:
        raise ValueError("afbeelding te groot")
    mid = uuid.uuid4()
    # sha256: de vingerafdruk voor de herkomst (chain of custody).
    o = con.execute("select id, opname, opname_bron from sak.media where id = %s and origineel",
                    (origineel,)).fetchone() if origineel else None
    con.execute("insert into sak.media (id, mime, data, publiek, door, sha256, origineel_id, opname, opname_bron)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (mid, mime, data, publiek, door, hashlib.sha256(data).hexdigest(),
                 o["id"] if o else None, o["opname"] if o else None, o["opname_bron"] if o else None))
    return mid


def haal(con, mid: uuid.UUID, alleen_publiek: bool) -> tuple[str, bytes] | None:
    r = con.execute("select mime, data, publiek from sak.media where id = %s", (mid,)).fetchone()
    if r is None or (alleen_publiek and not r["publiek"]):
        return None
    return r["mime"], bytes(r["data"])
