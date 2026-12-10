"""Audit punt 1: tiktijd uit de wachtrij, los van de ontvangst, met seconden."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from test_opdrachten import opzet, _project, uitzetten  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _koppen(wacht_s: float, klok_fout_s: float = 0) -> dict:
    """Koppen zoals de telefoon ze stuurt: getikt en verstuurd op zijn eigen (eventueel verkeerde) klok."""
    nu = datetime.now(timezone.utc) + timedelta(seconds=klok_fout_s)
    return {"X-Getikt": (nu - timedelta(seconds=wacht_s)).isoformat(), "X-Verstuurd": nu.isoformat()}


def _tijd(s):
    return datetime.fromisoformat(s)


def test_hulpknop_uit_de_wachtrij_draagt_de_tiktijd(opzet):
    hid = str(uuid.uuid4())
    r = opzet["jan"].post("/api/mobiel/hulp", json={"id": hid, "knop": "rood"}, headers=_koppen(240))
    assert r.status_code == 200, r.text
    m = opzet["mk"].get(f"/api/sak/meldingen/{hid}").json()
    verschil = (_tijd(m["tijd"]) - _tijd(m["voorvalTijd"])).total_seconds()
    assert 235 < verschil < 250
    binnen = next(l for l in m["logboek"] if l["actie"] == "binnengekomen")
    assert abs((_tijd(binnen["details"]["getikt"]) - _tijd(m["voorvalTijd"])).total_seconds()) < 2


def test_een_verkeerde_klok_op_de_telefoon_maakt_niet_uit(opzet):
    """De telefoon staat een uur achter: alleen de wachttijd telt."""
    hid = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/hulp", json={"id": hid, "knop": "oranje"}, headers=_koppen(60, klok_fout_s=-3600))
    m = opzet["mk"].get(f"/api/sak/meldingen/{hid}").json()
    assert 55 < (_tijd(m["tijd"]) - _tijd(m["voorvalTijd"])).total_seconds() < 70


def test_onzin_koppen_geven_de_ontvangsttijd(opzet):
    nu = datetime.now(timezone.utc)
    for koppen in ({"X-Getikt": (nu + timedelta(minutes=5)).isoformat(), "X-Verstuurd": nu.isoformat()},
                   {"X-Getikt": "gisteren", "X-Verstuurd": nu.isoformat()},
                   {"X-Getikt": (nu - timedelta(days=3)).isoformat(), "X-Verstuurd": nu.isoformat()}):
        hid = str(uuid.uuid4())
        opzet["eva"].post("/api/mobiel/hulp", json={"id": hid, "knop": "groen"}, headers=koppen)
        m = opzet["mk"].get(f"/api/sak/meldingen/{hid}").json()
        assert abs((_tijd(m["tijd"]) - _tijd(m["voorvalTijd"])).total_seconds()) < 2
        assert "getikt" not in next(l for l in m["logboek"] if l["actie"] == "binnengekomen")["details"]
        opzet["eva"].post(f"/api/mobiel/hulp/{hid}/sluiten")


def test_direct_verstuurd_heeft_geen_aparte_tiktijd(opzet):
    hid = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/hulp", json={"id": hid, "knop": "ehbo"}, headers=_koppen(0.2))
    m = opzet["mk"].get(f"/api/sak/meldingen/{hid}").json()
    assert "getikt" not in next(l for l in m["logboek"] if l["actie"] == "binnengekomen")["details"]


def test_status_uit_de_wachtrij_staat_met_tiktijd_in_de_tijdlijn(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    r = opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Ter plaatse"}, headers=_koppen(90))
    assert r.status_code == 200, r.text
    m = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    regel = next(l for l in m["logboek"] if l["actie"] == "opdracht.status")
    assert 85 < (_tijd(regel["tijd"]) - _tijd(regel["details"]["getikt"])).total_seconds() < 100


def test_bericht_uit_de_wachtrij_draagt_de_tiktijd(opzet):
    bid = str(uuid.uuid4())
    r = opzet["jan"].post("/api/mobiel/berichten", json={"id": bid, "tekst": "kelder, geen bereik", "antwoordOp": None, "media": []},
                          headers=_koppen(120))
    assert r.status_code == 200, r.text
    b = next(b for b in opzet["mk"].get("/api/sak/berichten", params={"project": _project(opzet)}).json()["berichten"] if b["id"] == bid)
    assert 115 < (_tijd(b["tijd"]) - _tijd(b["getikt"])).total_seconds() < 130
