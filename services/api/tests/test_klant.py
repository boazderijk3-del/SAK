"""Klant-meekijkers en het klantrapport (Boaz, 08-12-2026)."""
import os
import uuid

import pyotp
import pytest
from fastapi.testclient import TestClient

from test_opdrachten import _project, opzet, ingelogd  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _als(app, email, nieuw, onthouden=False):
    c = TestClient(app)
    assert c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": nieuw["wachtwoord"]}).status_code == 200
    geheim = pyotp.parse_uri(nieuw["otpauth"]).secret
    assert c.post("/api/auth/code", json={"code": pyotp.TOTP(geheim).now(), "onthouden": onthouden}).status_code == 200
    return c


def test_meekijker_ziet_alleen_lezen_zonder_namen_en_het_klantrapport(opzet):
    app = opzet["mk"].app
    pid = _project(opzet)
    bh = ingelogd(app, {"sak": "beheerder"})
    minerva = next(x for x in bh.get("/api/sak/opdrachtgevers").json()["opdrachtgevers"] if x["slug"] == "minerva")
    email = f"bestuur-{uuid.uuid4().hex[:6]}@voorbeeld.nl"
    # Alleen de beheerder geeft toegang.
    assert opzet["mk"].post(f"/api/sak/opdrachtgevers/{minerva['id']}/meekijkers", json={"naam": "Piet Bestuur", "email": email}).status_code == 403
    r = bh.post(f"/api/sak/opdrachtgevers/{minerva['id']}/meekijkers", json={"naam": "Piet Bestuur", "email": email})
    assert r.status_code == 200, r.text
    nieuw, gid = r.json()["nieuw"], r.json()["id"]
    assert nieuw["wachtwoord"] and nieuw["qr"].startswith("<svg")
    klant = _als(app, email, nieuw, onthouden=True)

    # Een onveilige situatie op dezelfde plek, twee keer, één overgedragen.
    for tekst in ("nooduitgang trappen geblokkeerd, bel 0612345678", "weer kratten voor de nooduitgang"):
        mid = str(uuid.uuid4())
        assert TestClient(app).post("/api/publiek/minerva/sine-regno/melding", json={
            "id": mid, "sub": "Onveilige situatie", "plaats": "club", "locatie": "Trappen", "tekst": tekst,
            "contact": {"anon": False, "naam": "Lotte", "telefoon": "0687654321"}}).status_code == 200
    assert opzet["mk"].post(f"/api/sak/meldingen/{mid}/overdragen", json={"aan": "Piet, bestuur"}).status_code == 200
    assert opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/notities", json={"tekst": "geheime notitie", "via": "Telefoon"}).status_code == 200

    # Meekijken: de projecten van Minerva, en niet de meldkamer, het personeel of de berichten.
    ps = klant.get("/api/klant/projecten").json()["projecten"]
    assert pid in [p["id"] for p in ps] and {p["opdrachtgever"] for p in ps} == {"L.S.V. Minerva"}
    for pad in ("/api/sak/meldingen", f"/api/sak/rapport/{pid}", "/api/mobiel/opdrachten", f"/api/sak/berichten?project={pid}"):
        assert klant.get(pad).status_code in (401, 403), pad
    d = klant.get(f"/api/klant/dashboard/{pid}")
    assert d.status_code == 200
    assert "Sanne" not in d.text and "0612345678" not in d.text and "tekst" not in d.json()["laatste"][0]

    # Het klantrapport: zonder namen, telefoonnummers of notities; met de terugkerende plek.
    k = klant.get(f"/api/klant/rapport/{pid}")
    assert k.status_code == 200
    body = k.text
    for geheim in ("Lotte", "0687654321", "0612345678", "Sanne", "geheime notitie", "Jan Beveiliger", "Sam Centralist"):
        assert geheim not in body, geheim
    rk = k.json()
    assert rk["samenvatting"]["onveilig"] >= 2 and rk["samenvatting"]["onveiligOvergedragen"] >= 1
    assert any(o["omschrijving"] and "[verwijderd]" in o["omschrijving"] for o in rk["onveilig"])
    trap = next(x for x in rk["terugkerend"]["inEvenement"] if x["locatie"] == "Trappen" and x["type"] == "Onveilige situatie")
    assert trap["aantal"] >= 2
    # De meldkamer leest dezelfde versie na.
    assert opzet["mk"].get(f"/api/sak/klantrapport/{pid}").json()["samenvatting"] == rk["samenvatting"]

    # Een andere opdrachtgever is onzichtbaar.
    ander = bh.post("/api/sak/opdrachtgevers", json={"naam": f"Club {uuid.uuid4().hex[:5]}", "kleur": "#7a1f3d"}).json()
    o = next(x for x in ander["opdrachtgevers"] if x["bron"] == "beheer" and not x["opdrachten"])
    nid = bh.post(f"/api/sak/opdrachtgevers/{o['id']}/opdrachten", json={"naam": "Avond", "datum": "2026-12-20"}).json()["nieuw"]
    assert klant.get(f"/api/klant/dashboard/{nid}").status_code == 404
    assert klant.get(f"/api/klant/rapport/{nid}").status_code == 404

    # Intrekken werkt direct, ook in een open sessie.
    r = bh.post(f"/api/sak/opdrachtgevers/{minerva['id']}/meekijkers/{gid}/intrekken")
    assert r.status_code == 200 and next(m for m in r.json()["meekijkers"] if m["id"] == gid)["ingetrokken"]
    assert klant.get("/api/klant/projecten").status_code == 401
    # Ook een onthouden apparaat is weg: daarna weer wachtwoord + code.
    assert klant.get("/api/auth/vertrouwd").json() == {"account": None}


def test_medewerker_wordt_geen_meekijker(opzet):
    from sak_api.db import pool
    bh = ingelogd(opzet["mk"].app, {"sak": "beheerder"})
    minerva = next(x for x in bh.get("/api/sak/opdrachtgevers").json()["opdrachtgevers"] if x["slug"] == "minerva")
    with pool().connection() as con:
        email = con.execute("select email from auth.gebruiker where id = %s", (opzet["jan_id"],)).fetchone()["email"]
    r = bh.post(f"/api/sak/opdrachtgevers/{minerva['id']}/meekijkers", json={"naam": "Jan", "email": email})
    assert r.status_code == 409
