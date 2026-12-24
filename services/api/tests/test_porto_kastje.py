"""Het porto-kastje (tools/porto-kastje): knippen, bufferen en versturen naar SAK."""
import json
import math
import os
import struct
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools" / "porto-kastje"))
import kastje  # noqa: E402

from test_beheer import beheer  # noqa: E402,F401  (fixture)


def _toon(ms, luid=0.3):
    n = kastje.RATE * ms // 1000
    return b"".join(struct.pack("<h", int(luid * 32767 * math.sin(2 * math.pi * 440 * i / kastje.RATE))) for i in range(n))


def _stil(ms):
    return b"\0\0" * (kastje.RATE * ms // 1000)


def _knip(pcm, begin=datetime(2026, 12, 18, 22, 0, tzinfo=timezone.utc), **kw):
    k = kastje.Knipper(begin, **kw)
    uit = [u for i in range(0, len(pcm) - kastje.FRAME_BYTES + 1, kastje.FRAME_BYTES)
           if (u := k.voer(pcm[i:i + kastje.FRAME_BYTES]))]
    if (u := k.sluit()):
        uit.append(u)
    return uit


def test_twee_uitzendingen_met_een_adempauze_en_een_klik():
    # 1 s stil, 1,5 s praten met een pauze van 0,3 s, 2 s stil, een klik van 0,1 s, 1 s stil, 2 s praten.
    pcm = _stil(1000) + _toon(700) + _stil(300) + _toon(800) + _stil(2000) + _toon(100) + _stil(1000) + _toon(2000)
    uit = _knip(pcm)
    assert len(uit) == 2, [u["duur_ms"] for u in uit]
    eerste, tweede = uit
    # Begint 0,3 s vóór het geluid (voorloop), dus om 22:00:00.7; de pauze knipt hem niet.
    assert eerste["begin"].isoformat() == "2026-12-18T22:00:00.700000+00:00"
    assert 2000 <= eerste["duur_ms"] <= 2300
    assert tweede["begin"] > eerste["begin"]
    assert len(tweede["pcm"]) == tweede["duur_ms"] * kastje.RATE // 1000 * 2


def test_een_lange_uitzending_wordt_geknipt_op_max():
    uit = _knip(_toon(5000), max_s=2)
    assert [u["duur_ms"] for u in uit][:2] == [2000, 2000]


def test_stilte_en_ruis_onder_de_drempel_geven_niets():
    assert _knip(_stil(3000) + _toon(2000, luid=0.005)) == []


@pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")
def test_buffer_en_versturen_naar_sak(beheer, tmp_path, monkeypatch):
    """Het kastje praat met de echte API (via de testclient in plaats van het netwerk)."""
    r = beheer["c"].post(f"/api/sak/porto/{beheer['pid']}/kastjes", json={"naam": "Kastje-test"})
    sleutel = r.json()["sleutel"]
    beheer["c"].put(f"/api/sak/porto/{beheer['pid']}/aan", json={"aan": True})
    from fastapi.testclient import TestClient
    t = TestClient(beheer["app"])

    a = kastje.Afzender("http://test", sleutel, tmp_path)
    monkeypatch.setattr(a, "_post", lambda pad, data, kop: t.post(pad, content=data, headers={
        "Authorization": f"Bearer {sleutel}", **kop}).status_code)
    u = _knip(_stil(500) + _toon(1000) + _stil(1000), begin=datetime.now(timezone.utc) - timedelta(minutes=1))[0]
    p = kastje.bewaar(tmp_path, u, "2")
    meta = json.loads(p.with_suffix("").with_suffix(".json").read_text())
    assert a.wachtrij() == [p]
    assert a.stuur_een(p) is True and a.wachtrij() == []
    log = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["uitzendingen"]
    rij = next(x for x in log if x["id"] == meta["id"])
    assert rij["kanaal"] == "2" and rij["kastje"] == "Kastje-test" and rij["duurMs"] == u["duur_ms"]
    assert a.hartslag({"wachtrij": 0, "niveau": 0.2, "versie": kastje.VERSIE, "bron": "test"}) == 200

    # Ingetrokken: het kastje stopt en zegt waarom, de opname blijft in de buffer.
    kid = next(k["id"] for k in beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["kastjes"] if k["naam"] == "Kastje-test")
    beheer["c"].post(f"/api/sak/porto/kastjes/{kid}/intrekken")
    p = kastje.bewaar(tmp_path, u, "2")
    assert a.stuur_een(p) is False and a.gestopt and p.exists()


def _wav_bestand(pad, pcm):
    import wave
    with wave.open(str(pad), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(kastje.RATE)
        w.writeframes(pcm)
    return pad


def _naar_sak(beheer, tmp_path, monkeypatch, naam):
    r = beheer["c"].post(f"/api/sak/porto/{beheer['pid']}/kastjes", json={"naam": naam})
    sleutel = r.json()["sleutel"]
    from fastapi.testclient import TestClient
    t = TestClient(beheer["app"])
    a = kastje.Afzender("http://test", sleutel, tmp_path)
    monkeypatch.setattr(a, "_post", lambda pad, data, kop: t.post(pad, content=data, headers={
        "Authorization": f"Bearer {sleutel}", **kop}).status_code)
    return a


@pytest.mark.skipif(not kastje.shutil.which("ffmpeg"), reason="geen ffmpeg")
def test_met_ffmpeg_gaat_een_uitzending_als_mp3_en_veel_kleiner(beheer, tmp_path, monkeypatch):
    beheer["c"].put(f"/api/sak/porto/{beheer['pid']}/aan", json={"aan": True})
    a = _naar_sak(beheer, tmp_path, monkeypatch, "Kastje-mp3")
    ff = kastje.kies_ffmpeg("auto")
    assert ff and kastje.kies_ffmpeg("wav") is None
    u = _knip(_stil(500) + _toon(3000) + _stil(1000), begin=datetime.now(timezone.utc) - timedelta(minutes=1))[0]
    p = kastje.bewaar(tmp_path, u, "1", ff)
    assert p.suffix == ".mp3" and p.read_bytes()[:3] in (b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xe3")
    assert p.stat().st_size * 4 < len(kastje.wav(u["pcm"]))
    assert a.wachtrij() == [p] and a.stuur_een(p) is True
    log = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["uitzendingen"]
    rij = next(x for x in log if x["kastje"] == "Kastje-mp3")
    r = beheer["c"].get(f"/api/sak/porto/uitzendingen/{rij['id']}/audio")
    assert r.status_code == 200 and r.headers["content-type"] == "audio/mpeg"


def test_zonder_ffmpeg_blijft_het_wav(tmp_path, monkeypatch):
    monkeypatch.setattr(kastje.shutil, "which", lambda x: None)
    assert kastje.kies_ffmpeg("auto") is None
    with pytest.raises(SystemExit):
        kastje.kies_ffmpeg("mp3")
    u = _knip(_stil(500) + _toon(1000) + _stil(1000))[0]
    assert kastje.bewaar(tmp_path, u, "1", None).suffix == ".wav"


def test_proef_stuurt_een_opname_en_zegt_wat_sak_ervan_vond(beheer, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(kastje.shutil, "which", lambda x: None)      # de WAV-weg, zonder ffmpeg
    a = _naar_sak(beheer, tmp_path / "buffer", monkeypatch, "Kastje-proef")
    (tmp_path / "buffer").mkdir()
    opname = _wav_bestand(tmp_path / "proef.wav", _toon(2000))

    beheer["c"].put(f"/api/sak/porto/{beheer['pid']}/aan", json={"aan": False})
    assert kastje.proef(a, opname, "1", None) == 0
    assert "zet 'Opnemen' aan" in capsys.readouterr().err and a.wachtrij() == []

    beheer["c"].put(f"/api/sak/porto/{beheer['pid']}/aan", json={"aan": True})
    assert kastje.proef(a, opname, "1", None) == 0
    assert "Aangekomen (2.0 s, wav)" in capsys.readouterr().out and a.wachtrij() == []
    log = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["uitzendingen"]
    assert next(x for x in log if x["kastje"] == "Kastje-proef")["duurMs"] == 2000

    # Een WAV in een ander formaat kan zonder ffmpeg niet: dat zegt hij, in plaats van rommel te sturen.
    import wave
    with wave.open(str(tmp_path / "stereo.wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(b"\0\0\0\0" * 4410)
    with pytest.raises(SystemExit, match="16 kHz"):
        kastje.proef(a, tmp_path / "stereo.wav", "1", None)


def test_een_mislukte_proef_blijft_niet_in_de_wachtrij(tmp_path, monkeypatch, capsys):
    """Anders gaat hij later mee als echte uitzending, met de tijd van de proef."""
    monkeypatch.setattr(kastje.shutil, "which", lambda x: None)
    a = kastje.Afzender("http://127.0.0.1:9", "porto_x", tmp_path)
    monkeypatch.setattr(a, "_post", lambda *x: (_ for _ in ()).throw(OSError("weg")))
    opname = _wav_bestand(tmp_path / "proef.wav.bron", _toon(1000))
    assert kastje.proef(a, opname, "1", None) == 1
    assert "Geen verbinding" in capsys.readouterr().err and a.wachtrij() == []
