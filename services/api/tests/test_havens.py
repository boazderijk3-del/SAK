"""Veilige havens: alleen op de openbare kaart zolang ze open zijn."""
import os
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

ALTIJD = {d: {"open": "00:00", "dicht": "00:00"} for d in ("ma", "di", "wo", "do", "vr", "za", "zo")}


@pytest.fixture
def web(app_schoon):
    from sak_api import havens
    havens._cache.clear()
    return TestClient(app_schoon)


def haven(**over):
    h = {"naam": "Café De Haven", "adres": "Breestraat 1, Leiden", "lat": 52.159, "lng": 4.49,
         "ehbo": True, "openingstijden": ALTIJD, "actief": True}
    h.update(over)
    return h


def test_open_tot_loopt_door_na_middernacht():
    from sak_api.dashboard import AMSTERDAM
    from sak_api.havens import open_tot
    vr = {"vr": {"open": "22:00", "dicht": "04:00"}}
    # 11-12-2026 is een vrijdag
    assert open_tot(vr, datetime(2026, 12, 11, 23, 0, tzinfo=AMSTERDAM)).strftime("%a %H:%M") == "Sat 04:00"
    assert open_tot(vr, datetime(2026, 12, 12, 3, 59, tzinfo=AMSTERDAM)) is not None
    assert open_tot(vr, datetime(2026, 12, 12, 4, 0, tzinfo=AMSTERDAM)) is None
    assert open_tot(vr, datetime(2026, 12, 11, 21, 59, tzinfo=AMSTERDAM)) is None


def test_beheerder_voegt_toe_en_alleen_open_havens_zijn_openbaar(web):
    from sak_api import havens
    b = ingelogd(web.app, {"sak": "beheerder"})
    r = b.post("/api/sak/havens", json=haven(naam="Altijd Open"))
    assert r.status_code == 200, r.text
    dicht = {"ma": {"open": "03:00", "dicht": "03:01"}}
    b.post("/api/sak/havens", json=haven(naam="Bijna Altijd Dicht", openingstijden=dicht))
    lijst = b.get("/api/sak/havens").json()["havens"]
    open_ = next(h for h in lijst if h["naam"] == "Altijd Open")
    assert open_["nuOpen"] is True
    havens._cache.clear()
    pub = web.get("/api/kaart/havens")
    assert pub.headers["access-control-allow-origin"] == "*"
    namen = [h["naam"] for h in pub.json()["havens"]]
    assert "Altijd Open" in namen
    h0 = next(h for h in pub.json()["havens"] if h["naam"] == "Altijd Open")
    assert "id" not in h0 and h0["portier"] is True and h0["openTot"] is None  # dag en nacht open
    # Uitzetten: meteen van de kaart (de bewaarde lijst wordt leeggemaakt).
    b.put(f"/api/sak/havens/{open_['id']}", json=haven(naam="Altijd Open", actief=False))
    assert "Altijd Open" not in [h["naam"] for h in web.get("/api/kaart/havens").json()["havens"]]


def test_alleen_beheerder_en_openingstijden_verplicht(web):
    assert ingelogd(web.app, {"sak": "meldkamer"}).post("/api/sak/havens", json=haven()).status_code == 403
    b = ingelogd(web.app, {"sak": "beheerder"})
    assert b.post("/api/sak/havens", json=haven(openingstijden={})).status_code == 422
    assert b.post("/api/sak/havens", json=haven(openingstijden={"xx": {"open": "1", "dicht": "2"}})).status_code == 422
