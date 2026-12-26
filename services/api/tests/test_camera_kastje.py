"""Vaste camera's via het camerakastje (Boaz 26-12-2026): alles invullen bij Camera toevoegen, het
wachtwoord versleuteld, het kastje haalt met één sleutel zijn camera's op en zendt alleen versleuteld."""
import os

import pytest
from fastapi.testclient import TestClient

from test_beheer import _naam, aanmelden, beheer  # noqa: F401  (fixtures)
from test_beeld import GEHEIM, _aan, _bron, media  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

HOOFD = "een-hoofdsleutel-voor-de-kastjetest-0123456789"
SRT = "srt-wachtwoord-voor-de-test"


@pytest.fixture
def kastje_klaar(media, monkeypatch):
    monkeypatch.setenv("SAK_SLEUTEL", HOOFD)
    monkeypatch.setenv("BEELD_SRT_WACHTWOORD", SRT)


def _kastje(b, naam="Kastje hoofdpodium"):
    r = b["c"].post(f"/api/sak/beeld/{b['pid']}/kastjes", json={"naam": naam})
    assert r.status_code == 200, r.text
    return r.json()


def _lijst(b, sleutel, status=200):
    r = TestClient(b["app"]).get("/api/beeld/kastje?versie=1", headers={"Authorization": f"Bearer {sleutel}"})
    assert r.status_code == status, r.text
    return r.json()


def _publish(b, pad, sleutel):
    return TestClient(b["app"]).post(f"/api/beeld/toegang?dienst={GEHEIM}", json={
        "action": "publish", "path": pad, "user": "kastje", "password": sleutel, "ip": "84.1.2.3", "protocol": "srt"})


def test_camera_toevoegen_met_adres_en_wachtwoord_en_het_kastje_haalt_hem_op(beheer, kastje_klaar):
    from sak_api.db import pool
    pid, c = beheer["pid"], beheer["c"]
    k = _kastje(beheer)
    assert k["sleutel"].startswith("kastje_") and k["sleutel"] in k["starten"]
    stand = c.get(f"/api/sak/beeld/{pid}/kastjes").json()
    assert stand["klaar"] == {"srt": True, "hoofdsleutel": True, "mediadienst": True}
    assert "RTSP aan" in " ".join(stand["merken"]["reolink"]["stappen"])
    assert any(x["id"] == k["id"] and not x["online"] for x in stand["kastjes"])
    # Alles in één keer bij Camera toevoegen; het pad komt van het merk als je het leeg laat.
    br = _bron(beheer, soort="vast", naam="Ingang via kastje", positie="Hek noord", geluid=False,
               lan={"kastjeId": k["id"], "merk": "reolink", "adres": "192.168.1.50", "gebruiker": "sak", "wachtwoord": "g€heim:@/1"})
    assert br["kastje"] is True
    rij = next(x for x in c.get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["id"] == br["id"])
    assert rij["lan"] == {"merk": "reolink", "adres": "192.168.1.50", "poort": 554, "pad": "h264Preview_01_main",
                          "gebruiker": "sak", "wachtwoord": True}
    # Het wachtwoord staat nergens leesbaar: niet in de database, niet in het logboek, niet in het overzicht.
    with pool().connection() as con:
        r = con.execute("select lan_geheim from sak.beeld_bron where id = %s", (br["id"],)).fetchone()
        assert b"g\xe2\x82\xacheim" not in bytes(r["lan_geheim"])
        log = con.execute("select details::text as d from audit.log where actie = 'beeld.camera_lan'"
                          " and details->>'bron' = %s", (br["id"],)).fetchone()
        assert "heim" not in log["d"] and "gewijzigd" in log["d"]
    assert "heim" not in c.get(f"/api/sak/beeld/{pid}").text

    # Beeld staat nog uit: het kastje hoort het, en zendt niet.
    lijst = _lijst(beheer, k["sleutel"])
    assert "Beeld staat uit" in lijst["fout"] and lijst["zenden"] is None
    assert not next(x for x in lijst["cameras"] if x["id"] == br["id"])["aan"]
    _aan(beheer)
    lijst = _lijst(beheer, k["sleutel"])
    assert lijst["fout"] is None and lijst["zenden"] == {"srt": "beeld.voorbeeld.nl:8890", "wachtwoord": SRT}
    cam = next(x for x in lijst["cameras"] if x["id"] == br["id"])
    # Gebruikersnaam en wachtwoord netjes gecodeerd in het adres (een @ of / in het wachtwoord breekt anders de URL).
    assert cam["aan"] and cam["camera"] == "rtsp://sak:g%E2%82%ACheim%3A%40%2F1@192.168.1.50:554/h264Preview_01_main"
    assert next(x for x in c.get(f"/api/sak/beeld/{pid}/kastjes").json()["kastjes"] if x["id"] == k["id"])["online"]

    # De mediadienst laat het kastje alleen zenden op zijn eigen camera's, met zijn eigen sleutel.
    assert _publish(beheer, br["pad"], k["sleutel"]).status_code == 200
    assert _publish(beheer, br["pad"], "kastje_raden").status_code == 401
    ander = _kastje(beheer, "Ander kastje")
    assert _publish(beheer, br["pad"], ander["sleutel"]).status_code == 401
    los = _bron(beheer, soort="vast", naam="Camera zonder kastje")
    assert _publish(beheer, los["pad"], k["sleutel"]).status_code == 401
    # Uit in Bediening: niet meer zenden, en het kastje hoort het.
    assert c.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [br["id"]], "aan": False}).status_code == 200
    assert _publish(beheer, br["pad"], k["sleutel"]).status_code == 401
    assert not next(x for x in _lijst(beheer, k["sleutel"])["cameras"] if x["id"] == br["id"])["aan"]
    c.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [br["id"]], "aan": True})

    # Het kastje meldt wat het doet; de meldkamer ziet het bij de camera.
    t = TestClient(beheer["app"])
    h = {"Authorization": f"Bearer {k['sleutel']}"}
    assert t.post("/api/beeld/kastje/stand", headers=h, json={"cameras": [{"id": br["id"], "stand": "fout",
                  "fout": "Connection refused"}]}).status_code == 200
    rij = next(x for x in c.get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["id"] == br["id"])
    assert rij["kastjeStand"] == {"stand": "fout", "fout": "Connection refused"} and rij["kastje"]["naam"] == "Kastje hoofdpodium"
    # Een ander kastje kan niets zeggen over deze camera.
    t.post("/api/beeld/kastje/stand", headers={"Authorization": f"Bearer {ander['sleutel']}"},
           json={"cameras": [{"id": br["id"], "stand": "zendt"}]})
    rij = next(x for x in c.get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["id"] == br["id"])
    assert rij["kastjeStand"]["stand"] == "fout"

    # Test verbinding: gevraagd, het kastje ziet het, meldt de uitslag, en de vraag is weg.
    assert c.post(f"/api/sak/beeld/bronnen/{br['id']}/test").status_code == 200
    cam = next(x for x in _lijst(beheer, k["sleutel"])["cameras"] if x["id"] == br["id"])
    assert cam["test"]
    t.post("/api/beeld/kastje/stand", headers=h, json={"tests": [{"id": br["id"], "ok": True, "codec": "hevc",
                                                                  "breed": 2560, "hoog": 1440, "geluid": "aac"}]})
    rij = next(x for x in c.get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["id"] == br["id"])
    assert rij["test"]["uitslag"]["ok"] and rij["test"]["gevraagd"] is None and "H.265" in rij["test"]["uitslag"]["let_op"]
    assert next(x for x in _lijst(beheer, k["sleutel"])["cameras"] if x["id"] == br["id"])["test"] is None

    # Wijzigen zonder wachtwoord: het oude blijft. Leeg = weg.
    r = c.put(f"/api/sak/beeld/bronnen/{br['id']}/lan", json={"kastjeId": k["id"], "merk": "reolink", "adres": "192.168.1.51:8554",
                                                              "gebruiker": "sak", "pad": "h264Preview_01_sub"})
    assert r.status_code == 200, r.text
    cam = next(x for x in _lijst(beheer, k["sleutel"])["cameras"] if x["id"] == br["id"])
    assert cam["camera"] == "rtsp://sak:g%E2%82%ACheim%3A%40%2F1@192.168.1.51:8554/h264Preview_01_sub"
    c.put(f"/api/sak/beeld/bronnen/{br['id']}/lan", json={"kastjeId": k["id"], "adres": "192.168.1.51", "gebruiker": "sak",
                                                         "wachtwoord": ""})
    assert "@192.168.1.51:554/" in next(x for x in _lijst(beheer, k["sleutel"])["cameras"] if x["id"] == br["id"])["camera"]
    assert next(x for x in c.get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["id"] == br["id"])["lan"]["wachtwoord"] is False

    # Intrekken: het kastje is eruit, en de beeldcontrole haalt zijn zenders eraf.
    from sak_api import beeld
    c.post(f"/api/sak/beeld/kastjes/{k['id']}/intrekken")
    _lijst(beheer, k["sleutel"], 401)
    assert _publish(beheer, br["pad"], k["sleutel"]).status_code == 401
    eraf = []
    beeld.ronde(vrager=lambda _c: {br["pad"]}, schopper=lambda _c, pad: eraf.append(pad))
    assert br["pad"] in eraf


def test_fouten_in_het_formulier_en_wat_het_kastje_niet_kan(beheer, kastje_klaar, monkeypatch):
    pid, c = beheer["pid"], beheer["c"]
    k = _kastje(beheer)
    nieuw = lambda **lan: c.post(f"/api/sak/beeld/{pid}/bronnen", json={  # noqa: E731
        "naam": "Fout", "soort": "vast", "lan": {"kastjeId": k["id"], "adres": "192.168.1.9", **lan}})
    r = nieuw(adres="rtsp://admin:x@192.168.1.9/stream")
    assert r.status_code == 422 and "eigen veld" in r.json()["detail"]["fout"]
    assert nieuw(kastjeId="00000000-0000-0000-0000-000000000000").status_code == 422
    assert c.post(f"/api/sak/beeld/{pid}/bronnen", json={"naam": "Bodycam", "soort": "bodycam",
                  "lan": {"kastjeId": k["id"], "adres": "192.168.1.9"}}).status_code == 422
    # Een mislukte camera laat geen halve bron achter.
    assert not [x for x in c.get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["naam"] == "Fout" and x["actief"]]
    # Zonder hoofdsleutel geen wachtwoord bewaren: zeggen, niet stil weggooien.
    monkeypatch.delenv("SAK_SLEUTEL")
    r = nieuw(wachtwoord="x")
    assert r.status_code == 503 and "hoofdsleutel" in r.json()["detail"]["fout"]
    monkeypatch.setenv("SAK_SLEUTEL", HOOFD)
    br = _bron(beheer, soort="vast", naam="Met wachtwoord", lan={"kastjeId": k["id"], "adres": "192.168.1.9", "wachtwoord": "w"})
    _aan(beheer)
    # Andere hoofdsleutel: het kastje krijgt een reden, geen kapot adres.
    monkeypatch.setenv("SAK_SLEUTEL", "een-andere-hoofdsleutel-ook-lang-genoeg-hoor")
    cam = next(x for x in _lijst(beheer, k["sleutel"])["cameras"] if x["id"] == br["id"])
    assert not cam["aan"] and "opnieuw in" in cam["fout"]
    monkeypatch.setenv("SAK_SLEUTEL", HOOFD)
    # Zonder SRT-wachtwoord zendt het kastje niets: beeld nooit onversleuteld over internet.
    monkeypatch.delenv("BEELD_SRT_WACHTWOORD")
    lijst = _lijst(beheer, k["sleutel"])
    assert lijst["zenden"] is None and "onversleuteld" in lijst["fout"] and not any(x["aan"] for x in lijst["cameras"])
    assert c.get(f"/api/sak/beeld/{pid}/kastjes").json()["klaar"]["srt"] is False
    # Een beveiliger kan geen kastje maken.
    assert TestClient(beheer["app"]).post(f"/api/sak/beeld/{pid}/kastjes", json={"naam": "x"}).status_code in (401, 403)


def test_het_srt_adres_voor_een_drone_draagt_het_wachtwoord(beheer, kastje_klaar):
    br = _bron(beheer, soort="drone", naam="Drone 1")
    assert br["zenden"]["srt"].endswith(f"&passphrase={SRT}&pbkeylen=16")


def test_het_kastje_haalt_zijn_script_bij_sak_en_de_container_heeft_het(beheer):
    from pathlib import Path
    r = TestClient(beheer["app"]).get("/api/beeld/kastje.py")
    assert r.status_code == 200 and "def main()" in r.text and "Bearer" in r.text
    wortel = Path(__file__).resolve().parents[3]
    assert "COPY tools/camera-kastje/kastje.py kastje/kastje.py" in (wortel / "Dockerfile").read_text()
