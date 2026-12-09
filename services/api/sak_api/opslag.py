"""Operationele media achter een interface (beslissingen.md #4 staat OPEN).

Nu: Postgres (sak.media). Straks: een objectopslag. Code buiten dit bestand
weet alleen van `bewaar` en `haal`, en van een id.
"""
import hashlib
import uuid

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


def bewaar(con, data: bytes, publiek: bool = False, video: bool = False, door=None) -> uuid.UUID:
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
    con.execute("insert into sak.media (id, mime, data, publiek, door, sha256) values (%s, %s, %s, %s, %s, %s)",
                (mid, mime, data, publiek, door, hashlib.sha256(data).hexdigest()))
    return mid


def haal(con, mid: uuid.UUID, alleen_publiek: bool) -> tuple[str, bytes] | None:
    r = con.execute("select mime, data, publiek from sak.media where id = %s", (mid,)).fetchone()
    if r is None or (alleen_publiek and not r["publiek"]):
        return None
    return r["mime"], bytes(r["data"])
