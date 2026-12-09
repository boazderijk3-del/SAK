"""Rapport onveilige situaties en de overdracht ervan (Boaz, 09-12-2026)."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _onveilig(tekst, plek, bron="10.6.1.1"):
    from sak_api.main import app
    mid = str(uuid.uuid4())
    r = TestClient(app).post("/api/publiek/minerva/sine-regno/melding", headers={"x-forwarded-for": bron},
                             json={"id": mid, "sub": "Onveilige situatie", "plaats": "club", "locatie": plek, "wanneer": "nu",
                                   "tekst": tekst, "contact": {"anon": False, "naam": "Lotte Melder", "telefoon": "0687654321"}})
    assert r.status_code == 200, r.text
    return mid


def test_uitdraai_legt_vast_aan_wie_en_waarvoor_en_elke_situatie_weet_het(opzet):
    pid = _project(opzet)
    mk = opzet["mk"]
    k = uuid.uuid4().hex[:6]
    a = _onveilig(f"nooduitgang vol kratten {k}, bel 0612345678", f"Trap {k}", f"10.6.{k[:2]}.1")
    b = _onveilig(f"weer kratten {k}", f"Trap {k}", f"10.6.{k[:2]}.2")
    o = mk.get(f"/api/sak/onveilig/{pid}").json()
    s = {x["id"]: x for x in o["situaties"]}
    assert a in s and b in s and opzet["mid"] not in s           # alleen onveilige situaties
    assert "0612345678" not in str(s[a]) and "Lotte" not in str(o)  # geschoond, geen melder
    assert s[a]["dezePlek"]["hier"] == 2 and s[a]["overgedragen"] == []
    assert "Verenigingsbestuur" in o["keuzes"]["aanSoorten"]

    oid = str(uuid.uuid4())
    body = {"id": oid, "meldingen": [a, b], "doel": "Laten oplossen door de organisatie", "aanNaam": "Piet Bestuur",
            "aanFunctie": "Voorzitter", "aanSoort": "Verenigingsbestuur", "organisatie": "L.S.V. Minerva",
            "hoe": "Op papier overhandigd"}
    # Zonder ontvanger of met een onbekende keuze: geen uitdraai.
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "aanNaam": " "}).status_code == 422
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "doel": "Weggooien"}).status_code == 422
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "doel": "Anders"}).status_code == 422
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "meldingen": [opzet["mid"]]}).status_code == 422
    u = mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json=body).json()
    assert u["nummer"].startswith("OV-") and u["aantal"] == 2 and u["door"] == "Sam Centralist"
    assert u["inhoud"]["plekken"] == [{"locatie": f"Trap {k}", "aantal": 2}]
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json=body).json()["nummer"] == u["nummer"]   # zelfde id
    # Elke situatie draagt de overdracht in haar logboek (ook het beveiligings- en klantrapport zien het).
    d = mk.get(f"/api/sak/meldingen/{a}").json()
    over = [l for l in d["logboek"] if l["actie"] == "overgedragen"]
    assert len(over) == 1 and over[0]["details"]["aan"] == "Piet Bestuur (Voorzitter, L.S.V. Minerva)"
    assert over[0]["details"]["uitdraai"] == oid
    kl = mk.get(f"/api/sak/klantrapport/{pid}").json()
    assert next(m for m in kl["onveilig"] if f"Trap {k}" == m["locatie"])["overgedragen"]["aan"].startswith("Piet Bestuur")
    # Terugzien: wie is wanneer op de hoogte gebracht.
    o = mk.get(f"/api/sak/onveilig/{pid}").json()
    assert o["overdrachten"][0]["aan"]["naam"] == "Piet Bestuur"
    assert next(x for x in o["situaties"] if x["id"] == a)["overgedragen"][0]["aan"].startswith("Piet Bestuur")
    # Wat is overgedragen ligt vast, ook als de melding later verandert.
    mk.post(f"/api/sak/meldingen/{a}/notities", json={"tekst": "later", "via": "Mondeling"})
    assert mk.get(f"/api/sak/onveilig/overdrachten/{oid}").json()["inhoud"] == u["inhoud"]
    # Ontvangst bevestigen: één keer.
    r = mk.post(f"/api/sak/onveilig/overdrachten/{oid}/ontvangen", json={"notitie": "getekend"}).json()
    assert r["ontvangen"] and r["ontvangenDoor"] == "Sam Centralist"
    assert mk.post(f"/api/sak/onveilig/overdrachten/{oid}/ontvangen", json={}).status_code == 409
    # Personeel niet.
    assert opzet["jan"].get(f"/api/sak/onveilig/{pid}").status_code == 403
