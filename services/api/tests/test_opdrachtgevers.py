"""Opdrachtgevers en opdrachten aanmaken in Beheer (Boaz, 08-12-2026)."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import opzet, ingelogd  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def test_discotheek_met_vaste_openingstijden_en_een_eigen_meldpagina(opzet):
    app = opzet["mk"].app
    bh = ingelogd(app, {"sak": "beheerder"})
    naam = f"Club {uuid.uuid4().hex[:5]}"
    # Een centralist mag het niet.
    assert opzet["mk"].post("/api/sak/opdrachtgevers", json={"naam": naam}).status_code == 403
    assert bh.post("/api/sak/opdrachtgevers", json={"naam": naam, "kleur": "#ffff00"}).status_code == 422   # te licht
    r = bh.post("/api/sak/opdrachtgevers", json={"naam": naam, "soort": "Discotheek", "kleur": "#7a1f3d", "plekken": ["Deur", "Bar"]})
    assert r.status_code == 200, r.text
    o = next(x for x in r.json()["opdrachtgevers"] if x["naam"] == naam)
    assert o["bron"] == "beheer" and o["slug"].startswith("club-") and o["plekken"] == ["Deur", "Bar"]
    assert bh.post("/api/sak/opdrachtgevers", json={"naam": naam}).status_code == 409
    # Doorlopend zonder tijden kan niet.
    assert bh.post(f"/api/sak/opdrachtgevers/{o['id']}/opdrachten", json={"naam": "Clubavonden", "soort": "doorlopend"}).status_code == 422
    r = bh.post(f"/api/sak/opdrachtgevers/{o['id']}/opdrachten", json={
        "naam": "Clubavonden", "soort": "doorlopend", "adres": "Steenstraat 1",
        "openingstijden": {"do": {"open": "23:00", "dicht": "04:00"}, "vr": {"open": "23:00", "dicht": "05:00"}, "za": {"open": "", "dicht": ""}}})
    assert r.status_code == 200, r.text
    p = next(x for x in next(x for x in r.json()["opdrachtgevers"] if x["id"] == o["id"])["opdrachten"] if x["id"] == r.json()["nieuw"])
    assert p["meldpagina"] == f"/{o['slug']}/clubavonden" and set(p["info"]["openingstijden"]) == {"do", "vr"}
    # De meldpagina werkt meteen.
    assert TestClient(app).get(f"/api/publiek{p['meldpagina']}").status_code == 200
    # Het dashboard telt vanaf de laatste opening.
    d = bh.get(f"/api/sak/dashboard/{p['id']}").json()
    assert d["statistiek"]["standaardUren"] is None
    vanaf = datetime.fromisoformat(d["statistiek"]["vanaf"])
    assert vanaf <= datetime.now(timezone.utc) and vanaf > datetime.now(timezone.utc) - timedelta(days=8)
    # Eenmalig feest met data.
    r = bh.post(f"/api/sak/opdrachtgevers/{o['id']}/opdrachten", json={"naam": "Kerstfeest", "datum": "2026-12-20", "open": "22:00", "dicht": "03:00"})
    assert r.status_code == 200, r.text
    # Afronden haalt hem uit de keuzelijsten, de meldpagina sluit.
    assert bh.put(f"/api/sak/opdrachten/{p['id']}/status", json={"status": "Afgerond"}).status_code == 200
    assert TestClient(app).get(f"/api/publiek{p['meldpagina']}").status_code == 404


def test_huisstijl_van_een_opdrachtgever_uit_een_bestand_blijft_in_het_bestand(opzet):
    bh = ingelogd(opzet["mk"].app, {"sak": "beheerder"})
    o = next(x for x in bh.get("/api/sak/opdrachtgevers").json()["opdrachtgevers"] if x["slug"] == "minerva")
    assert o["bron"] == "bestand"
    assert bh.put(f"/api/sak/opdrachtgevers/{o['id']}/huisstijl", json={"kleur": "#203962"}).status_code == 409
