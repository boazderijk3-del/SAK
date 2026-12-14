"""De melder vanzelf op de hoogte (Boaz, 10-12-2026): werkt de meldkamer een
melding bij, dan hoort de melder het, via WhatsApp of op de meldpagina. En het
logboek zegt waar de melding vandaan kwam."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from test_gesprek import NepMeta, _bericht, _meld, _webhook, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet, uitzetten  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _ronde():
    from sak_api import melder, whatsapp
    melder.volg()
    whatsapp.bezorg()


def _melder(app, sleutel):
    c = TestClient(app)
    c.headers["X-Gesprek"] = sleutel
    return c


def _uit_naar(nummer):
    return [o["body"] for o in NepMeta.ontvangen if o["body"].get("to") == nummer]


def test_logboek_zegt_altijd_via_welk_kanaal_de_melding_binnenkwam(opzet):
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    binnen = next(l for l in d["logboek"] if l["actie"] == "binnengekomen")
    assert binnen["details"]["kanaal"] == "website"
    from sak_api.db import pool
    with pool().connection() as con:   # de hashketen dekt het kanaal: de keten klopt nog
        from sak_api import hashketen
        assert hashketen.controleer(con, "melding", uuid.UUID(opzet["mid"]))["ok"] is True


def test_meldpagina_melder_hoort_opgepakt_onderweg_en_afgehandeld_zonder_details(opzet):
    app, mk = opzet["mk"].app, opzet["mk"]
    mid, j = _meld(app)
    melder = _melder(app, j["gesprek"])
    _ronde()
    assert melder.get("/api/publiek/gesprek").json()["berichten"] == []      # nummer kent hij al
    mk.post(f"/api/sak/meldingen/{mid}/behandelen")
    o = {**opzet, "mid": mid}
    uitzetten(o, [opzet["jan_id"]])
    uitzetten(o, [opzet["eva_id"]], titel="Tweede man erbij")
    _ronde()
    _ronde()                                                                 # niets dubbel
    teksten = [b["tekst"] for b in melder.get("/api/publiek/gesprek").json()["berichten"]]
    nr = j["nummer"]
    assert teksten == [f"Je melding {nr} is opgepakt door de meldkamer. We kijken ernaar.",
                       f"Er gaat iemand van de beveiliging naar je melding {nr} toe."]
    # Afsluiten met afloop "politie": de melder hoort alleen dat het klaar is.
    for oid in [r["id"] for r in mk.get(f"/api/sak/meldingen/{mid}").json()["opdrachten"]]:
        mk.post(f"/api/sak/opdrachten/{oid}/intrekken")
    assert mk.post(f"/api/sak/meldingen/{mid}/oplossen", json={"afloop": "politie"}).status_code == 200
    _ronde()
    laatste = melder.get("/api/publiek/gesprek").json()["berichten"][-1]
    assert laatste["tekst"] == f"Je melding {nr} is afgehandeld. Dank je wel voor het melden."
    assert "politie" not in laatste["tekst"].lower() and laatste["van"] == "beveiliging"
    # In de meldkamer: zichtbaar als automatisch, en in het logboek.
    d = mk.get(f"/api/sak/meldingen/{mid}").json()
    auto = [b for b in d["gesprekken"][0]["berichten"] if b["automatisch"]]
    assert [b["automatisch"] for b in auto] == ["opgepakt", "onderweg", "afgehandeld"]
    assert sum(1 for l in d["logboek"] if l["actie"] == "gesprek.uit" and l["details"].get("automatisch")) == 3
    # Een mislukte handeling (al opgelost) stuurt niets.
    assert mk.post(f"/api/sak/meldingen/{mid}/oplossen", json={}).status_code == 409
    _ronde()
    assert len(melder.get("/api/publiek/gesprek").json()["berichten"]) == 3
    # Heropenen: dat hoort hij ook, en een tweede afhandeling daarna weer.
    mk.post(f"/api/sak/meldingen/{mid}/heropenen", json={})
    _ronde()
    mk.post(f"/api/sak/meldingen/{mid}/oplossen", json={})
    _ronde()
    teksten = [b["tekst"] for b in melder.get("/api/publiek/gesprek").json()["berichten"]]
    assert teksten[-2:] == [f"We kijken opnieuw naar je melding {nr}.", f"Je melding {nr} is afgehandeld. Dank je wel voor het melden."]


def test_samengevoegd_hoort_ook_wat_er_met_de_hoofdmelding_gebeurt(opzet):
    app, mk = opzet["mk"].app, opzet["mk"]
    hoofd, _ = _meld(app)
    dubbel, j = _meld(app)
    melder = _melder(app, j["gesprek"])
    assert mk.post(f"/api/sak/meldingen/{dubbel}/samenvoegen", json={"bij": hoofd}).status_code == 200
    _ronde()
    mk.post(f"/api/sak/meldingen/{hoofd}/oplossen", json={})
    _ronde()
    teksten = [b["tekst"] for b in melder.get("/api/publiek/gesprek").json()["berichten"]]
    assert teksten == [f"Je melding {j['nummer']} gaat over hetzelfde als een andere melding. We pakken ze samen op.",
                       f"Je melding {j['nummer']} is afgehandeld. Dank je wel voor het melden."]


def test_whatsapp_melder_krijgt_updates_in_whatsapp(wa):
    app, mk = wa["mk"].app, wa["mk"]
    _webhook(app, _bericht(wa["nummer"], "Er ligt glas op de dansvloer"))
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"]
              if g["telefoon"] == "…" + wa["nummer"][-4:])
    m = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "Onveilige situatie"}).json()["melding"]
    binnen = next(l for l in mk.get(f"/api/sak/meldingen/{m['id']}").json()["logboek"] if l["actie"] == "binnengekomen")
    assert binnen["details"]["kanaal"] == "whatsapp"
    _ronde()
    mk.post(f"/api/sak/meldingen/{m['id']}/behandelen")
    _ronde()
    mk.post(f"/api/sak/meldingen/{m['id']}/oplossen", json={"notitie": "glas opgeveegd door Piet"})
    _ronde()
    _ronde()
    # De ontvangstbevestiging (whatsapp_taken.py) ging al bij het eerste bericht; die telt hier niet mee.
    uit = [u for u in _uit_naar(wa["nummer"]) if not u["text"]["body"].startswith("Dank je voor je bericht")]
    assert [u["text"]["body"] for u in uit] == [
        f"We hebben je bericht vastgelegd als melding {m['nummer']}. De meldkamer kijkt ernaar.",
        f"Je melding {m['nummer']} is opgepakt door de meldkamer. We kijken ernaar.",
        f"Je melding {m['nummer']} is afgehandeld. Dank je wel voor het melden."]
    assert all("Piet" not in u["text"]["body"] for u in uit)                # notities blijven binnen
    auto = [b for b in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"] if b["automatisch"]]
    assert {b["status"] for b in auto} == {"verstuurd"} and auto[0]["automatisch"] == "ontvangen"
    from sak_api.db import pool
    with pool().connection() as con:    # het 06-nummer blijft niet in de wachtrij staan
        assert con.execute("select count(*) as n from sak.gesprek_bericht where gesprek_id = %s and payload is not null",
                           (gs["id"],)).fetchone()["n"] == 0


def test_whatsapp_buiten_24_uur_zonder_sjabloon_is_zichtbaar_mislukt(wa):
    app, mk = wa["mk"].app, wa["mk"]
    _webhook(app, _bericht(wa["nummer"], "Iemand valt flauw bij de wc"))
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"]
              if g["telefoon"] == "…" + wa["nummer"][-4:])
    m = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding"}).json()["melding"]
    _ronde()
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.gesprek set laatst_in = %s where id = %s",
                    (datetime.now(timezone.utc) - timedelta(hours=25), gs["id"]))
    voor = len(_uit_naar(wa["nummer"]))
    mk.post(f"/api/sak/meldingen/{m['id']}/oplossen", json={})
    _ronde()
    assert len(_uit_naar(wa["nummer"])) == voor
    b = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"][-1]
    assert (b["automatisch"], b["status"]) == ("afgehandeld", "mislukt") and "24 uur" in b["fout"]
