"""Sancties en de zwarte lijst voor de deur (Boaz, 08-12-2026)."""
import os
import uuid
from datetime import date, timedelta

import pytest

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)
from test_incidenten import FOTO, _los_incident, _persoon

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _sanctie(o, pid, **b):
    return o["mk"].post(f"/api/sak/personen/{pid}/sancties", json={"id": str(uuid.uuid4()), "reden": "vechten", **b})


def _deur(o, wie="jan", q=""):
    r = o[wie].get("/api/mobiel/deur", params={"q": q})
    assert r.status_code == 200, r.text
    return r.json()["personen"]


def test_ontzegging_met_duur_staat_op_de_deurlijst_en_gaat_er_vanzelf_af(opzet):
    i = _los_incident(opzet)
    naam = uuid.uuid4().hex[:6]
    p = _persoon(opzet, i["id"], ["dader"], voornaam="Kees", achternaam=naam, vereniging="Minerva", lidnummer="4711")
    opzet["mk"].post(f"/api/sak/personen/{p['id']}/foto", json={"foto": FOTO, "incident": i["id"]})
    assert _sanctie(opzet, p["id"], soort="Ontzegging").status_code == 422          # zonder duur
    r = _sanctie(opzet, p["id"], soort="Ontzegging", dagen=3, incident=i["id"])
    assert r.status_code == 200, r.text
    s = r.json()["sancties"][0]
    assert s["toestand"] == "Actief" and s["tot"] == (date.fromisoformat(s["van"]) + timedelta(days=2)).isoformat()
    # De deur ziet hem, zonder reden of incident.
    d = [x for x in _deur(opzet, q=naam)]
    assert len(d) == 1 and d[0]["nietBinnen"] and d[0]["lidnummer"] == "4711" and d[0]["sancties"][0]["soort"] == "Ontzegging"
    assert "vechten" not in str(d) and "INC-" not in str(d)
    assert opzet["jan"].get(d[0]["foto"]).status_code == 200
    assert p["id"] in {x["id"] for x in _deur(opzet)}                    # de lijst van vanavond
    # Een ontzegging die al voorbij is: niet meer op de lijst.
    q = _persoon(opzet, i["id"], ["dader"], voornaam="Oud", achternaam=naam + "x")
    _sanctie(opzet, q["id"], soort="Ontzegging", van=(date.today() - timedelta(days=10)).isoformat(), dagen=2)
    assert q["id"] not in {x["id"] for x in _deur(opzet)}
    assert _deur(opzet, q=naam + "x") == []
    # In het incident en het register.
    inc = opzet["mk"].get(f"/api/sak/incidenten/{i['id']}").json()
    assert inc["personen"][0]["sancties"][0]["soort"] == "Ontzegging" and "sanctie" in [l["actie"] for l in inc["log"]]
    reg = opzet["mk"].get("/api/sak/sancties", params={"project": _project(opzet)}).json()["sancties"]
    assert any(x["persoonId"] == p["id"] for x in reg) and not any(x["persoonId"] == q["id"] for x in reg)


def test_boete_royement_en_intrekken(opzet):
    i = _los_incident(opzet)
    naam = uuid.uuid4().hex[:6]
    p = _persoon(opzet, i["id"], ["dader"], voornaam="Piet", achternaam=naam)
    assert _sanctie(opzet, p["id"], soort="Boete").status_code == 422               # zonder bedrag
    b = _sanctie(opzet, p["id"], soort="Boete", bedrag=50, doorgegevenAan="bestuur").json()["sancties"][0]
    assert b["toestand"] == "Boete open"
    d = _deur(opzet, q=naam)[0]
    assert not d["nietBinnen"] and d["sancties"] == [{"soort": "Boete open", "tot": None}]
    opzet["mk"].post(f"/api/sak/sancties/{b['id']}/betaald")
    assert _deur(opzet, q=naam) == []
    r = _sanctie(opzet, p["id"], soort="Royement").json()["sancties"][0]
    assert r["tot"] is None and _deur(opzet, q=naam)[0]["nietBinnen"]
    assert opzet["mk"].post(f"/api/sak/sancties/{r['id']}/intrekken", json={"reden": "in hoger beroep vernietigd"}).status_code == 200
    assert _deur(opzet, q=naam) == []
    c = _sanctie(opzet, p["id"], soort="Ontzegging en boete", dagen=7, bedrag=100).json()["sancties"][0]
    assert c["toestand"] == "Actief" and c["bedrag"] == 100


def test_wie_niet_op_de_lijst_staat_bestaat_niet_voor_de_deur(opzet):
    i = _los_incident(opzet)
    naam = uuid.uuid4().hex[:6]
    _persoon(opzet, i["id"], ["getuige"], voornaam="Getuige", achternaam=naam)
    assert _deur(opzet, q=naam) == []
    # Alleen personeel met een rol; de meldkamer heeft het register.
    assert opzet["mk"].get("/api/mobiel/deur").status_code == 403


def test_een_lopende_sanctie_houdt_de_persoon_vast_bij_anonimiseren(opzet):
    import psycopg
    from datetime import datetime, timezone
    from sak_api import anonimiseren
    i = _los_incident(opzet)
    p = _persoon(opzet, i["id"], ["dader"], voornaam="Royaal", achternaam="Geroyeerd")
    _sanctie(opzet, p["id"], soort="Royement")
    oud = datetime.now(timezone.utc) - timedelta(days=500)
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("update sak.incident set tijd = %s where id = %s", (oud, i["id"]))
        c.execute("update sak.persoon set gemaakt = %s where id = %s", (oud, p["id"]))
    anonimiseren.draai()
    d = opzet["mk"].get(f"/api/sak/personen/{p['id']}").json()
    assert d["naam"] == "Royaal Geroyeerd" and not opzet["mk"].get(f"/api/sak/incidenten/{i['id']}").json()["geanonimiseerd"]
