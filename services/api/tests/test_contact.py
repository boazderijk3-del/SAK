"""Contactformulier van de publieke website."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture
def web(app_schoon):
    from sak_api import publiek
    publiek._tellers.clear()
    return TestClient(app_schoon)


def bericht(**over):
    b = {"naam": "Jan Ondernemer", "organisatie": "Café De Haven", "rol": "Ondernemer",
         "email": f"jan-{uuid.uuid4().hex[:6]}@voorbeeld.nl", "telefoon": "", "bericht": "Wij willen veilige haven worden."}
    b.update(over)
    return b


def test_bericht_komt_binnen_en_alleen_de_beheerder_leest_het(web):
    b = bericht()
    r = web.post("/api/contact", json=b, headers={"x-forwarded-for": "10.9.0.1"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "*"
    beheer = ingelogd(web.app, {"sak": "beheerder"})
    lijst = beheer.get("/api/sak/contact").json()["berichten"]
    mijn = next(x for x in lijst if x["email"] == b["email"])
    assert mijn["bericht"] == b["bericht"] and mijn["gelezen"] is None
    assert beheer.post(f"/api/sak/contact/{mijn['id']}/gelezen").status_code == 200
    assert next(x for x in beheer.get("/api/sak/contact").json()["berichten"] if x["id"] == mijn["id"])["gelezen"]["naam"] == "Sam Centralist"
    assert ingelogd(web.app, {"sak": "meldkamer"}).get("/api/sak/contact").status_code == 403
    assert web.get("/api/sak/contact").status_code == 401


def test_verplichte_velden_en_rol(web):
    h = {"x-forwarded-for": "10.9.0.2"}
    r = web.post("/api/contact", json=bericht(naam=" ", email="geen-adres"), headers=h)
    assert r.status_code == 422 and "je naam, je e-mailadres" in r.json()["detail"]["fout"]
    assert web.post("/api/contact", json=bericht(rol="Hacker"), headers=h).status_code == 422


def test_voorvraag_van_de_website_mag(web):
    r = web.options("/api/contact")
    assert r.status_code == 204 and "POST" in r.headers["access-control-allow-methods"]


def test_rem_tegen_spam(web):
    h = {"x-forwarded-for": "10.9.0.3"}
    codes = [web.post("/api/contact", json=bericht(), headers=h).status_code for _ in range(6)]
    assert codes[:5] == [200] * 5 and codes[5] == 429
