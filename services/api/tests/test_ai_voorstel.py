"""AI-voorstel bij WhatsApp-gesprekken in de meldkamer (Boaz, 17-12-2026: "ik wil dat
de ai nu al meldingen voorstelt"). Per evenement aan, goud, een mens beslist."""
import json
import os
import time
import uuid

import psycopg
import pytest

from sak_api import ai_voorstel, melder
from sak_api import taalmodel as tm

from test_ai_leren import _project
from test_systeem import _inloggen, sys  # noqa: F401  (fixtures)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


class _Nep:
    naam = "claude-haiku-5-5"

    def __init__(self, antwoord=None, fout=""):
        self.gezien, self.antwoord, self.fout = [], antwoord, fout

    def vraag(self, systeem, invoer, schema):
        self.gezien.append({"systeem": systeem, "invoer": invoer, "schema": schema})
        return tm.Antwoord(self.antwoord, fout=self.fout, invoer_tokens=1000, uitvoer_tokens=100, seconden=1.2)


def _antwoord(**x):
    return {"indeling": "melding", "soort": "p-Onwel", "plek": "onbekend", "plek_detail": "dakterras",
            "prioriteit": "P1", "samenvatting": "Iemand onwel op het dakterras", "ontbreekt": ["of ze ademt"],
            "vervolgvraag": "Ademt ze en is ze aanspreekbaar?", "dubbel": "geen", "dubbel_reden": "",
            "citaten": {"soort": "gaat bad", "plek": "dak terras", "prioriteit": "gaat bad"}} | x


@pytest.fixture
def db():
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.row_factory = psycopg.rows.dict_row
        yield con


def _gesprek(con, pid, teksten, seconden_geleden=10, naam="Lotte"):
    gid = uuid.uuid4()
    nummer = "3168" + str(gid.int)[:7]
    con.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam, laatst_in) values"
                " (%s, %s, 'whatsapp', %s, %s, now())", (gid, pid, nummer, naam))
    for i, t in enumerate(teksten):
        con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status, tijd) values"
                    " (%s, %s, 'in', %s, 'ontvangen', now() - make_interval(secs => %s))",
                    (uuid.uuid4(), gid, t, seconden_geleden + len(teksten) - i))
    return gid, nummer


def _ronde(nep):
    return ai_voorstel.ronde(maker=lambda: nep)


def test_een_voorstel_alleen_waar_het_aan_staat_en_de_meldkamer_beslist(sys, db, monkeypatch):
    c = sys["c"]
    oid, pid = _project(db)
    gid, nummer = _gesprek(db, pid, ["yo er gaat hier een chick bad op het dak terras", "bel me op 06 4455 6677"])
    nep = _Nep(_antwoord())
    _ronde(nep)
    assert nep.gezien == [] and db.execute("select count(*) as n from sak.ai_voorstel where gesprek_id = %s",
                                           (gid,)).fetchone()["n"] == 0      # standaard uit
    # alleen de beheerder zet het aan
    cen, _ = _inloggen(sys["app"], {"sak": "centralist"})
    assert cen.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True}).status_code == 403
    r = c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    assert r.status_code == 200 and r.json()["aan"] is True and r.json()["maandLimiet"] == 25
    _ronde(nep)
    assert len(nep.gezien) == 1
    invoer = nep.gezien[0]["invoer"]
    assert "chick bad op het dak terras" in invoer and "Lotte" not in invoer and "4455" not in invoer
    assert "p-Onwel" in nep.gezien[0]["schema"]["properties"]["soort"]["enum"]
    _ronde(nep)
    assert len(nep.gezien) == 1                       # zelfde stand: niet nog eens
    g = c.get(f"/api/sak/gesprekken/{gid}").json()
    ai = g["ai"]
    assert ai["stand"] == "klaar" and ai["verouderd"] is False and ai["berichten"] == 2
    v = ai["voorstel"]
    assert (v["soort"], v["soort_naam"], v["type"], v["prioriteit"]) == ("p-Onwel", "Iemand is onwel", "Onwel", "P1")
    assert v["citaten"]["plek"] == "dak terras" and v["vervolgvraag"].startswith("Ademt")
    rij = db.execute("select * from sak.ai_voorstel where gesprek_id = %s", (gid,)).fetchone()
    assert rij["model"] == "claude-haiku-5-5" and float(rij["kosten"]) == pytest.approx((1000 * 0.10 + 100 * 0.50) / 1e6)
    lijst = c.get(f"/api/sak/gesprekken?project={pid}").json()
    assert next(x for x in lijst["gesprekken"] if x["id"] == str(gid))["ai"]["stand"] == "klaar"
    assert any(s["sleutel"] == "p-Onwel" and s["type"] == "Onwel" for s in lijst["soorten"])

    # een nieuw bericht: het oude voorstel is verouderd, na een paar seconden komt er een nieuw
    db.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status) values (%s, %s, 'in', 'ze ademt nog wel', 'ontvangen')",
               (uuid.uuid4(), gid))
    assert c.get(f"/api/sak/gesprekken/{gid}").json()["ai"]["verouderd"] is True
    _ronde(nep)
    assert len(nep.gezien) == 1                        # nog geen vier seconden stil
    monkeypatch.setattr(ai_voorstel, "WACHT", 1)       # (de tijd van een bericht ligt vast: korter wachten)
    time.sleep(1.2)
    _ronde(nep)
    assert len(nep.gezien) == 2 and c.get(f"/api/sak/gesprekken/{gid}").json()["ai"]["berichten"] == 3

    # de centralist neemt het over, maar kiest P2 en een eigen locatie: dat staat bij het voorstel
    vid = c.get(f"/api/sak/gesprekken/{gid}").json()["ai"]["id"]
    r = c.post(f"/api/sak/gesprekken/{gid}/indelen", json={"soort": "melding", "categorie": "p-Onwel", "prioriteit": "P1",
                                                          "locatie": "Dakterras", "ai_voorstel": vid})
    assert r.status_code == 200, r.text
    m = r.json()["melding"]
    assert m["categorie"] == "p-Onwel" and m["type"] == "Onwel" and m["contact"]["naam"] == "Lotte"
    assert m["contact"]["telefoon"] == "+" + nummer
    rij = db.execute("select * from sak.ai_voorstel where id = %s", (vid,)).fetchone()
    assert rij["gebruikt"] is not None and rij["afwijking"] == {"plek": {"voorstel": "onbekend", "gekozen": "Dakterras"}}
    log = db.execute("select details from sak.melding_log where melding_id = %s and actie = 'binnengekomen'",
                     (uuid.UUID(m["id"]),)).fetchone()["details"]
    assert log["ai_voorstel"] == vid
    assert "ai" not in c.get(f"/api/sak/gesprekken/{gid}").json()           # ingedeeld: geen voorstel meer
    assert c.post(f"/api/sak/gesprekken/{uuid.uuid4()}/indelen", json={"soort": "melding"}).status_code == 404
    db.execute("update sak.ai_project set voorstellen = false where project_id = %s", (pid,))


def test_een_soort_buiten_de_lijst_wordt_geweigerd(sys, db):
    oid, pid = _project(db)
    gid, _ = _gesprek(db, pid, ["hallo"])
    r = sys["c"].post(f"/api/sak/gesprekken/{gid}/indelen", json={"soort": "melding", "categorie": "brand"})
    assert r.status_code == 422 and "soort" in r.json()["detail"]["fout"]


def test_geen_voorstel_is_zichtbaar_en_niet_stil(sys, db):
    c = sys["c"]
    oid, pid = _project(db)
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    g1, _ = _gesprek(db, pid, ["eerste"])

    def niet():
        raise tm.NietIngesteld("Kies eerst een aanbieder.")
    ai_voorstel.ronde(maker=niet)
    ai = c.get(f"/api/sak/gesprekken/{g1}").json()["ai"]
    assert ai["stand"] == "uit" and "aanbieder" in ai["fout"] and ai["voorstel"] is None
    g2, _ = _gesprek(db, pid, ["tweede"])
    _ronde(_Nep(None, fout="tijd om"))
    ai = c.get(f"/api/sak/gesprekken/{g2}").json()["ai"]
    assert ai["stand"] == "geen" and ai["fout"] == "tijd om"
    # maandlimiet: wat deze maand al uitgegeven is, telt over alle evenementen
    nep_id = uuid.uuid4()
    db.execute("insert into sak.ai_voorstel (id, gesprek_id, project_id, bericht_ids, tot, stand, kosten)"
               " values (%s, %s, %s, '{}', now() - interval '1 day', 'klaar', 30)", (nep_id, g2, pid))
    try:
        g3, _ = _gesprek(db, pid, ["derde"])
        nep = _Nep(_antwoord())
        _ronde(nep)
        ai = c.get(f"/api/sak/gesprekken/{g3}").json()["ai"]
        assert ai["stand"] == "limiet" and "maandlimiet" in ai["fout"] and nep.gezien == []
    finally:
        db.execute("delete from sak.ai_voorstel where id = %s", (nep_id,))
        db.execute("update sak.ai_project set voorstellen = false where project_id = %s", (pid,))


def test_wie_als_informatie_gekoppeld_is_krijgt_updates_vanaf_het_koppelen(sys, db):
    c = sys["c"]
    oid, pid = _project(db)
    g1, _ = _gesprek(db, pid, ["iemand onwel bij de bar"])
    m = c.post(f"/api/sak/gesprekken/{g1}/indelen", json={"soort": "melding", "type": "Onwel", "prioriteit": "P1"}).json()["melding"]
    mid = uuid.UUID(m["id"])
    db.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'in_behandeling', '{}')", (mid,))
    g2, _ = _gesprek(db, pid, ["die jongen bij de bar ligt nu op de grond"])
    r = c.post(f"/api/sak/gesprekken/{g2}/indelen", json={"soort": "informatie", "melding": str(mid)})
    assert r.status_code == 200, r.text
    db.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'opgelost', '{}')", (mid,))
    te = [(str(x["gesprek_id"]), x["actie"]) for x in melder._te_sturen(db) if x["gesprek_id"] in (g1, g2)]
    assert (str(g2), "opgelost") in te and (str(g2), "in_behandeling") not in te and (str(g2), "binnengekomen") not in te
    assert (str(g1), "in_behandeling") in te
    db.execute("insert into sak.melder_bijgewerkt (log_id, gesprek_id) select l.id, g.id from sak.melding_log l, sak.gesprek g"
               " where l.melding_id = %s and g.id in (%s, %s) on conflict do nothing", (mid, g1, g2))
