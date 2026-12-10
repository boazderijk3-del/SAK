"""Audit 12: het origineel van een foto, met eigen sha256 en opnametijd."""
import base64
import hashlib
import struct
import uuid
from datetime import datetime, timezone

from sak_api import opslag
from test_opdrachten import opzet, uitzetten  # noqa: F401  (fixture)
from test_incidenten import FOTO


def _jpeg_met_exif(tijd: str, zone: str | None = None) -> bytes:
    """Een minimale jpeg met een EXIF-blok (little endian) met DateTimeOriginal."""
    e = "<"
    tekst = tijd.encode() + b"\0"
    zt = (zone.encode() + b"\0") if zone else None
    # IFD0: één tag, 0x8769 -> Exif IFD
    ifd0_off = 8
    exif_off = ifd0_off + 2 + 12 + 4
    n = 2 if zt else 1
    data_off = exif_off + 2 + 12 * n + 4
    ifd0 = struct.pack(e + "H", 1) + struct.pack(e + "HHII", 0x8769, 4, 1, exif_off) + struct.pack(e + "I", 0)
    tags = struct.pack(e + "HHII", 0x9003, 2, len(tekst), data_off)
    extra = tekst
    if zt:
        tags += struct.pack(e + "HHI", 0x9011, 2, len(zt)) + zt[:4].ljust(4, b"\0") if len(zt) <= 4 else \
            struct.pack(e + "HHII", 0x9011, 2, len(zt), data_off + len(tekst))
        if len(zt) > 4:
            extra += zt
    exif = struct.pack(e + "H", n) + tags + struct.pack(e + "I", 0)
    tiff = b"II" + struct.pack(e + "HI", 42, ifd0_off) + ifd0 + exif + extra
    app1 = b"Exif\0\0" + tiff
    return b"\xff\xd8" + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + b"\xff\xda\x00\x02" + b"\x00" * 20 + b"\xff\xd9"


def test_exif_opname_met_en_zonder_tijdzone():
    t = opslag.exif_opname(_jpeg_met_exif("2026:12:10 23:41:07"))
    assert t.isoformat() == "2026-12-10T23:41:07+01:00"   # zonder zone: Nederlandse tijd
    t = opslag.exif_opname(_jpeg_met_exif("2026:07:01 12:00:05", "+02:00"))
    assert t.astimezone(timezone.utc).isoformat() == "2026-07-01T10:00:05+00:00"
    assert opslag.exif_opname(b"\x89PNG\r\n\x1a\n") is None
    assert opslag.exif_opname(b"\xff\xd8\xff\xe1\x00\x08Exif\0\0") is None   # kapot: geen fout, gewoon geen tijd


def test_origineel_bewaren_en_de_kopie_wijst_ernaar(opzet):
    orig = _jpeg_met_exif("2026:12:10 23:41:07")
    r = opzet["jan"].post("/api/media/origineel", content=orig, headers={"content-type": "application/octet-stream"})
    assert r.status_code == 200, r.text
    o = r.json()
    assert o["sha256"] == hashlib.sha256(orig).hexdigest() and o["opnameBron"] == "exif"
    assert o["opname"] == "2026-12-10T23:41:07+01:00"
    # Zonder EXIF: de bestandstijd van het toestel, en dat staat erbij.
    b = opzet["jan"].post("/api/media/origineel", content=base64.b64decode(FOTO.split(",", 1)[-1]),
                          headers={"x-bestandstijd": "2026-12-09T22:00:00Z"}).json()
    assert b["opnameBron"] == "bestand" and b["opname"].startswith("2026-12-09T22:00:00")
    assert opzet["jan"].post("/api/media/origineel", content=b"geen foto").status_code == 422
    from fastapi.testclient import TestClient
    from sak_api.main import app
    assert TestClient(app).post("/api/media/origineel", content=orig).status_code == 401

    # De verkleinde kopie in een verslag draagt het id van het origineel in de data-URL.
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    kopie = FOTO.replace("data:image/jpeg;", f"data:image/jpeg;origineel={o['id']};", 1) \
        if FOTO.startswith("data:image/jpeg;") else f"data:image/png;origineel={o['id']};base64," + FOTO.split(",", 1)[-1]
    v = opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={"id": str(uuid.uuid4()), "tekst": "foto", "fotos": [kopie]})
    assert v.status_code == 200, v.text
    h = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}/herkomst").json()
    f = next(x for x in h["fotos"] if x["origineel"])
    assert f["origineel"]["sha256"] == o["sha256"] and datetime.fromisoformat(f["opname"]) == datetime.fromisoformat(o["opname"]) and f["opnameBron"] == "exif"
    assert f["door"] == "Jan Beveiliger" and f["sha256"] != o["sha256"]


def test_anonimiseren_neemt_het_origineel_mee(opzet):
    from sak_api import anonimiseren
    from sak_api.db import pool
    o = opzet["jan"].post("/api/media/origineel", content=_jpeg_met_exif("2026:12:10 23:41:07")).json()
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    kop, b64 = FOTO.split(",", 1)
    kopie = kop.replace(";base64", f";origineel={o['id']};base64") + "," + b64
    opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={"id": str(uuid.uuid4()), "tekst": "x", "fotos": [kopie]})
    with pool().connection() as con:
        con.execute("update sak.melding set tijd = now() - interval '500 days' where id = %s", (opzet["mid"],))
    anonimiseren.draai(datetime.now(timezone.utc))
    with pool().connection() as con:
        assert con.execute("select 1 from sak.media where id = %s", (o["id"],)).fetchone() is None
