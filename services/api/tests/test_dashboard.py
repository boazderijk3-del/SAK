"""Evenementendashboard: telling, registreren met categorie, statistiek."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture
def mk(app_schoon):
    return ingelogd(app_schoon, {"sak": "meldkamer"})


@pytest.fixture
def sine_regno(mk):
    return next(p["id"] for o in mk.get("/api/sak/projecten").json()["opdrachtgevers"]
                for p in o["projecten"] if p["naam"] == "Sine Regno")


def test_categorieen_van_boaz_en_de_website_is_een_kanaal_geen_soort(mk, sine_regno):
    d = mk.get(f"/api/sak/dashboard/{sine_regno}").json()
    namen = [c["naam"] for c in d["statistiek"]["perCategorie"]]
    assert namen[:6] == ["EHBO", "Lichaamssappen / te dronken", "Roken", "Vechten", "Baldadigheid / slopen", "Ongewenst gedrag"]
    assert "Meldingen via de website" not in namen
    assert d["project"]["info"]["adres"] == "Breestraat 50, Leiden"
    assert len(d["plekken"]) == 36


def test_zonder_telling_is_binnen_onbekend_niet_nul(mk, app_schoon):
    """Een leeg vak is een antwoord, en 'nog niet geteld' is geen 0."""
    from sak_api.db import pool
    with pool().connection() as con:
        pid = con.execute("select p.id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                          " where o.slug = 'voorbeeld'").fetchone()["id"]
    assert mk.get(f"/api/sak/dashboard/{pid}").json()["telling"] is None


def test_telling_binnen_is_in_min_uit_en_lager_wordt_geweigerd(mk, sine_regno):
    t = mk.post("/api/sak/telling", json={"project": sine_regno, "totaalIn": 120, "totaalUit": 15}).json()
    assert (t["binnen"], t["door"]) == (105, "Sam Centralist")
    r = mk.post("/api/sak/telling", json={"project": sine_regno, "totaalIn": 12, "totaalUit": 15})
    assert r.status_code == 409 and "Lager dan de vorige telling" in r.json()["detail"]["fout"]
    t = mk.post("/api/sak/telling", json={"project": sine_regno, "totaalIn": 180, "totaalUit": 40}).json()
    assert mk.get(f"/api/sak/dashboard/{sine_regno}").json()["telling"]["binnen"] == 140


def test_registreren_telt_per_categorie_en_afgehandeld_is_opgelost(mk, sine_regno, app_schoon):
    voor = {c["sleutel"]: c["aantal"] for c in mk.get(f"/api/sak/dashboard/{sine_regno}").json()["statistiek"]["perCategorie"]}
    rid = str(uuid.uuid4())
    for _ in range(2):   # zelfde id twee keer: één melding
        assert mk.post("/api/sak/registraties", json={"id": rid, "project": sine_regno, "categorie": "roken",
                                                      "locatie": "Toneelzaal", "afgehandeld": True}).status_code == 200
    mk.post("/api/sak/registraties", json={"id": str(uuid.uuid4()), "project": sine_regno, "categorie": "vechten",
                                           "locatie": "Foyer"})
    from sak_api import publiek
    publiek._tellers.clear()
    TestClient(app_schoon).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": str(uuid.uuid4()), "sub": "Onwel", "plaats": "club", "locatie": "Foyer", "tekst": "x", "contact": {"anon": True}})
    d = mk.get(f"/api/sak/dashboard/{sine_regno}").json()
    na = {c["sleutel"]: c["aantal"] for c in d["statistiek"]["perCategorie"]}
    assert na["roken"] == voor["roken"] + 1 and na["vechten"] == voor["vechten"] + 1
    # Audit punt 4: een publieke melding "Onwel" telt als EHBO, met de website als kanaal.
    assert na["ehbo"] == voor["ehbo"] + 1
    ehbo = next(c for c in d["statistiek"]["perCategorie"] if c["sleutel"] == "ehbo")
    assert ehbo["kanalen"].get("Website", 0) >= 1
    rook = mk.get(f"/api/sak/meldingen/{rid}").json()
    assert (rook["status"], rook["type"], rook["prioriteit"], rook["tekst"]) == ("Opgelost", "Overlast", "P3", "[Roken]")
    assert d["laatste"][0]["bron"] == "publiek"
    assert d["statistiek"]["afgehandeldBinnenGrens"] >= 1


def test_onbekende_categorie_geweigerd(mk, sine_regno):
    r = mk.post("/api/sak/registraties", json={"id": str(uuid.uuid4()), "project": sine_regno, "categorie": "website"})
    assert r.status_code == 422


def test_dubbele_categoriesleutel_in_klantbestand_geweigerd():
    from sak_api import klanten
    import json
    k = json.loads((klanten.MAP / "minerva" / "klant.json").read_text())
    k["categorieen"].append(dict(k["categorieen"][0]))
    with pytest.raises(ValueError, match="uniek"):
        klanten.controleer(k)


def test_evenementgegevens_aanpassen_en_de_synchronisatie_laat_ze_staan(mk, sine_regno):
    """Datum en tijden van Sine Regno komen later en veranderen (Boaz, 08-12-2026)."""
    from sak_api import klanten
    leeg = {"datum": "", "einddatum": "", "open": "", "dicht": "", "adres": "Breestraat 50, Leiden", "bijzonderheden": ""}
    try:
        r = mk.put(f"/api/sak/dashboard/{sine_regno}/info", json={**leeg, "datum": "2026-02-05", "einddatum": "2026-02-08",
                                                                   "open": "22:00", "dicht": "04:00", "bijzonderheden": "dresscode"})
        assert r.status_code == 200, r.text
        info = r.json()["project"]["info"]
        assert info["datum"] == "2026-02-05" and info["start"] == "2026-02-05T22:00:00+01:00"
        # Het begin telt voor de statistiek.
        assert r.json()["statistiek"]["vanaf"] == "2026-02-05T22:00:00+01:00"
        klanten.synchroniseer()
        info = mk.get(f"/api/sak/dashboard/{sine_regno}").json()["project"]["info"]
        assert (info["open"], info["bijzonderheden"], info["adres"]) == ("22:00", "dresscode", "Breestraat 50, Leiden")
        assert mk.put(f"/api/sak/dashboard/{sine_regno}/info", json={**leeg, "datum": "5 feb"}).status_code == 422
        assert mk.put(f"/api/sak/dashboard/{sine_regno}/info", json={**leeg, "datum": "2026-02-05", "einddatum": "2026-02-01"}).status_code == 422
        assert mk.put(f"/api/sak/dashboard/{sine_regno}/info", json={**leeg, "open": "25:00"}).status_code == 422
    finally:
        mk.put(f"/api/sak/dashboard/{sine_regno}/info", json=leeg)
