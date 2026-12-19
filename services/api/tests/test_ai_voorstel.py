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


def _ronde(nep, pid=None):
    return ai_voorstel.ronde(maker=lambda: nep, project=pid)


def test_een_voorstel_alleen_waar_het_aan_staat_en_de_meldkamer_beslist(sys, db, monkeypatch):
    c = sys["c"]
    oid, pid = _project(db)
    gid, nummer = _gesprek(db, pid, ["yo er gaat hier een chick bad op het dak terras", "bel me op 06 4455 6677"])
    nep = _Nep(_antwoord())
    _ronde(nep, pid)
    assert nep.gezien == [] and db.execute("select count(*) as n from sak.ai_voorstel where gesprek_id = %s",
                                           (gid,)).fetchone()["n"] == 0      # standaard uit
    # alleen de beheerder zet het aan
    cen, _ = _inloggen(sys["app"], {"sak": "centralist"})
    assert cen.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True}).status_code == 403
    r = c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    assert r.status_code == 200 and r.json()["aan"] is True and r.json()["maandLimiet"] == 25
    _ronde(nep, pid)
    assert len(nep.gezien) == 1
    invoer = nep.gezien[0]["invoer"]
    assert "chick bad op het dak terras" in invoer and "Lotte" not in invoer and "4455" not in invoer
    assert "p-Onwel" in nep.gezien[0]["schema"]["properties"]["soort"]["enum"]
    _ronde(nep, pid)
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
    _ronde(nep, pid)
    assert len(nep.gezien) == 1                        # nog geen vier seconden stil
    monkeypatch.setattr(ai_voorstel, "WACHT", 1)       # (de tijd van een bericht ligt vast: korter wachten)
    time.sleep(1.2)
    _ronde(nep, pid)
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
    ai_voorstel.ronde(maker=niet, project=pid)
    ai = c.get(f"/api/sak/gesprekken/{g1}").json()["ai"]
    assert ai["stand"] == "uit" and "aanbieder" in ai["fout"] and ai["voorstel"] is None
    g2, _ = _gesprek(db, pid, ["tweede"])
    _ronde(_Nep(None, fout="tijd om"), pid)
    ai = c.get(f"/api/sak/gesprekken/{g2}").json()["ai"]
    assert ai["stand"] == "geen" and ai["fout"] == "tijd om"
    # Ook in de strook bovenaan de meldkamer (en de mobiele): niet leeg, maar wat er misging.
    strook = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()
    mis = {x["gesprekId"]: x for x in strook["mislukt"]}
    assert mis[str(g1)]["stand"] == "uit" and mis[str(g2)]["stand"] == "geen" and mis[str(g2)]["wie"] == "Lotte"
    assert strook["voorstellen"] == []
    # maandlimiet: wat deze maand al uitgegeven is, telt over alle evenementen
    nep_id = uuid.uuid4()
    db.execute("insert into sak.ai_voorstel (id, gesprek_id, project_id, bericht_ids, tot, stand, kosten)"
               " values (%s, %s, %s, '{}', now() - interval '1 day', 'klaar', 30)", (nep_id, g2, pid))
    try:
        g3, _ = _gesprek(db, pid, ["derde"])
        nep = _Nep(_antwoord())
        _ronde(nep, pid)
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


def test_hetzelfde_nummer_opnieuw_geeft_weer_een_voorstel(sys, db, monkeypatch):
    """Boaz 18-12-2026: in de demo appt hetzelfde nummer meer dan eens. Na een afgehandelde
    melding begint een nieuw bericht een nieuw gesprek; na "los bericht" krijgen de berichten
    van daarna weer een voorstel."""
    from sak_api import gesprek as gesprek_mod
    c = sys["c"]
    oid, pid = _project(db)
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    monkeypatch.setattr(ai_voorstel, "WACHT", 1)
    try:
        g1, nummer = _gesprek(db, pid, ["vechtpartij bij de bar"])
        nep = _Nep(_antwoord(soort="p-Onwel"))
        _ronde(nep, pid)
        m = c.post(f"/api/sak/gesprekken/{g1}/indelen", json={"soort": "melding", "prioriteit": "P1"}).json()["melding"]
        _ronde(nep, pid)
        assert len(nep.gezien) == 1                     # hoort bij een open melding: geen voorstel
        gs = db.execute("select * from sak.gesprek where id = %s", (g1,)).fetchone()
        assert gesprek_mod.sluit_na_afhandeling(db, gs) is False        # melding nog open
        db.execute("update sak.melding set status = 'Opgelost' where id = %s", (uuid.UUID(m["id"]),))
        assert gesprek_mod.sluit_na_afhandeling(db, gs) is True
        assert db.execute("select gesloten from sak.gesprek where id = %s", (g1,)).fetchone()["gesloten"] is not None
        assert gesprek_mod.heropen_voor_nummer(db, nummer, pid) is None    # een nieuw gesprek, niet het oude

        # los bericht, daarna nog een bericht: alleen dat nieuwe bericht gaat naar het model
        g2, _ = _gesprek(db, pid, ["hoe laat sluit de garderobe"])
        _ronde(nep, pid)
        assert len(nep.gezien) == 2
        assert c.post(f"/api/sak/gesprekken/{g2}/indelen", json={"soort": "bericht"}).status_code == 200
        assert c.get(f"/api/sak/gesprekken/{g2}").json()["ai"] is None   # het oude voorstel hoort bij de oude stand
        time.sleep(0.05)
        db.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status) values"
                   " (%s, %s, 'in', 'er ligt iemand bij de wc boven', 'ontvangen')", (uuid.uuid4(), g2))
        time.sleep(1.2)
        _ronde(nep, pid)
        assert len(nep.gezien) == 3
        invoer = nep.gezien[-1]["invoer"]
        assert "wc boven" in invoer and "garderobe" not in invoer
        ai = c.get(f"/api/sak/gesprekken/{g2}").json()["ai"]
        assert ai["stand"] == "klaar" and ai["berichten"] == 1
        lijst = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()
        assert lijst["aan"] is True and [v["gesprekId"] for v in lijst["voorstellen"]] == [str(g2)]
        assert lijst["voorstellen"][0]["wie"] == "Lotte"
    finally:
        db.execute("update sak.ai_project set voorstellen = false where project_id = %s", (pid,))


def _publiek(con, oid, pid, tekst, locatie="", prio="P2"):
    mid = uuid.uuid4()
    con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit,"
                " locatie, tekst, contact, verifieerbaar, kanaal) values (%s, %s, %s, now(), 'publiek', 'anders', 'Overig', %s,"
                " %s, %s, %s, true, 'website')",
                (mid, oid, pid, prio, locatie, tekst, json.dumps({"anon": False, "naam": "Sanne", "telefoon": "0612121212"})))
    return mid


def test_meldpagina_melding_krijgt_een_voorstel_en_de_meldkamer_neemt_het_over(sys, db):
    c = sys["c"]
    oid, pid = _project(db)
    oud = _publiek(db, oid, pid, "[Iets anders] van voor het aanzetten")
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    try:
        cen, _ = _inloggen(sys["app"], {"sak": "centralist"})
        leeg = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()
        assert (leeg["aan"], leeg["voorstellen"], leeg["bezig"]) == (True, [], 0)
        assert any(s["sleutel"] == "p-Onwel" for s in leeg["soorten"])
        mid = _publiek(db, oid, pid, "[Iets anders] Sanne hier, meisje valt flauw bij de dj booth", locatie="bij de dj")
        nep = _Nep(_antwoord(plek_detail="bij de dj booth", prioriteit="P1"))
        _ronde(nep, pid)
        assert len(nep.gezien) == 1                                  # niet de melding van voor het aanzetten
        invoer = nep.gezien[0]["invoer"]
        assert "flauw bij de dj booth" in invoer and "Sanne" not in invoer and "Kanaal: meldpagina" in invoer
        assert db.execute("select count(*) as n from sak.ai_voorstel where melding_id = %s", (oud,)).fetchone()["n"] == 0
        _ronde(nep, pid)
        assert len(nep.gezien) == 1                                  # één voorstel per melding
        d = c.get(f"/api/sak/meldingen/{mid}").json()
        ai = d["ai"]
        assert ai["stand"] == "klaar" and ai["bron"] == "meldpagina" and ai["voorstel"]["soort_naam"] == "Iemand is onwel"
        lijst = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"]
        assert [(v["meldingId"], v["melding"]) for v in lijst] == [(str(mid), d["nummer"])]

        r = cen.post(f"/api/sak/ai/voorstellen/{ai['id']}/overnemen", json={"plek": False})
        assert r.status_code == 200, r.text
        m = r.json()
        assert (m["categorie"], m["type"], m["prioriteit"], m["locatie"]) == ("p-Onwel", "Onwel", "P1", "bij de dj")
        log = {l["actie"]: l["details"] for l in m["logboek"]}
        assert log["soort"]["ai_voorstel"] == ai["id"] and log["prioriteit"] == {"van": "P2", "naar": "P1", "ai_voorstel": ai["id"]}
        assert "locatie" not in log
        rij = db.execute("select * from sak.ai_voorstel where id = %s", (uuid.UUID(ai["id"]),)).fetchone()
        assert rij["gebruikt"] is not None and rij["afwijking"] == {"plek": {"voorstel": "onbekend", "gekozen": "bij de dj"}}
        assert cen.post(f"/api/sak/ai/voorstellen/{ai['id']}/overnemen", json={}).status_code == 409
        assert c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"] == []

        # "Niet nodig": uit de lijst, en het telt als niet overgenomen
        m2 = _publiek(db, oid, pid, "[Iets anders] te harde muziek")
        _ronde(_Nep(_antwoord(soort="geen", prioriteit="P3")), pid)
        v2 = c.get(f"/api/sak/meldingen/{m2}").json()["ai"]["id"]
        assert cen.post(f"/api/sak/ai/voorstellen/{v2}/negeren").status_code == 200
        assert c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"] == []
        assert db.execute("select genegeerd from sak.ai_voorstel where id = %s", (uuid.UUID(v2),)).fetchone()["genegeerd"]
    finally:
        db.execute("update sak.ai_project set voorstellen = false where project_id = %s", (pid,))


def test_de_kern_kent_ook_de_portolog_als_bron(sys, db):
    """Voor later (Boaz 18-12-2026: als de live portolog werkt, ook daar meldingen uit halen):
    de kern werkt los van WhatsApp, met de regel-id's van de log als herkomst."""
    oid, pid = _project(db)
    regels = [uuid.uuid4(), uuid.uuid4()]
    nep = _Nep(_antwoord())
    stand = ai_voorstel.vraag_voorstel(pid, "porto", ["Post 3 voor meldkamer", "persoon onwel bij ingang"], kanaal="portofoon",
                                       bericht_ids=regels, maker=lambda: nep)
    assert stand == "klaar" and "Kanaal: portofoon" in nep.gezien[0]["invoer"]
    rij = db.execute("select * from sak.ai_voorstel where project_id = %s and bron = 'porto'", (pid,)).fetchone()
    assert rij["bericht_ids"] == regels and rij["gesprek_id"] is None and rij["melding_id"] is None


def test_ter_plekke_aanpassen_en_valse_meldingen(sys, db):
    """Boaz 18-12-2026: "ik moet voorstel meldingen ook kunnen aanpassen, direct on the spot"
    en "grappenmakers ... een melding of voorstel melding om die reden af te wijzen. dan
    weet de ai ook dat dat niet met hem te maken heeft"."""
    c = sys["c"]
    oid, pid = _project(db)
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    try:
        # aanpassen: eigen soort, prioriteit en plek; wat anders is staat bij het voorstel
        mid = _publiek(db, oid, pid, "[Iets anders] meisje onwel bij de garderobe", prio="P3")
        _ronde(_Nep(_antwoord()), pid)          # P1: de standaard van "onwel"
        vid = c.get(f"/api/sak/meldingen/{mid}").json()["ai"]["id"]
        r = c.post(f"/api/sak/ai/voorstellen/{vid}/overnemen", json={"soort": "p-Lastiggevallen", "prioriteit": "P2", "plek": "Garderobe"})
        assert r.status_code == 200, r.text
        m = r.json()
        assert (m["categorie"], m["prioriteit"], m["locatie"]) == ("p-Lastiggevallen", "P2", "Garderobe")
        afw = db.execute("select afwijking from sak.ai_voorstel where id = %s", (uuid.UUID(vid),)).fetchone()["afwijking"]
        assert afw == {"soort": {"voorstel": "p-Onwel", "gekozen": "p-Lastiggevallen"},
                       "prioriteit": {"voorstel": "P1", "gekozen": "P2"}, "plek": {"voorstel": "onbekend", "gekozen": "Garderobe"}}
        m2 = _publiek(db, oid, pid, "[Iets anders] x")
        _ronde(_Nep(_antwoord()), pid)
        v2 = c.get(f"/api/sak/meldingen/{m2}").json()["ai"]["id"]
        assert c.post(f"/api/sak/ai/voorstellen/{v2}/overnemen", json={"soort": "brand"}).status_code == 422

        # vals via het voorstel (meldpagina): de melding wordt afgewezen als vals
        tel = "06" + str(uuid.uuid4().int)[:8]
        m3 = _publiek(db, oid, pid, "[Iets anders] er is een bom in de wc lol")
        db.execute("update sak.melding set contact = %s where id = %s", (json.dumps({"anon": False, "naam": "Kees", "telefoon": tel}), m3))
        _ronde(_Nep(_antwoord()), pid)
        v3 = c.get(f"/api/sak/meldingen/{m3}").json()["ai"]["id"]
        assert c.post(f"/api/sak/ai/voorstellen/{v3}/negeren", json={"reden": "vals"}).status_code == 200
        d = c.get(f"/api/sak/meldingen/{m3}").json()
        assert d["status"] == "Afgewezen" and d["afgewezen"]["reden"] == "vals" and d["ai"]["genegeerdReden"] == "vals"
        # vals via de gewone knop Afwijzen (WhatsApp-melding van hetzelfde nummer, in een andere schrijfwijze)
        g1, _ = _gesprek(db, pid, ["haha nog een bom"])
        db.execute("update sak.gesprek set telefoon = %s where id = %s", ("31" + tel[1:], g1))
        mw = c.post(f"/api/sak/gesprekken/{g1}/indelen", json={"soort": "melding"}).json()["melding"]
        assert c.post(f"/api/sak/meldingen/{mw['id']}/afwijzen", json={"reden": "vals"}).status_code == 200
        assert c.post(f"/api/sak/meldingen/{m2}/afwijzen").status_code == 200       # zonder reden blijft werken

        # hetzelfde nummer appt weer: de meldkamer ziet het, en het model krijgt het mee
        g2, _ = _gesprek(db, pid, ["brand op het dak!!"])
        db.execute("update sak.gesprek set telefoon = %s where id = %s", ("31" + tel[1:], g2))
        nep = _Nep(_antwoord())
        _ronde(nep, pid)
        assert "eerder 2 meldingen af als vals" in nep.gezien[-1]["invoer"]
        assert c.get(f"/api/sak/gesprekken/{g2}").json()["ai"]["eerderVals"] == 2
        # en de valse staan als voorbeeld, met wat de mens besloot
        from sak_api.ai_leren import voorbeelden
        vb = [v for v in voorbeelden(db, pid) if v.get("vals")]
        assert {v["id"] for v in vb} >= {str(m3), mw["id"]}
        assert "afgewezen als valse melding" in tm._voorbeeld_regel(vb[0], ())
        assert str(m3) not in {v["id"] for v in voorbeelden(db, pid) if not v.get("vals")}

        # vals bij WhatsApp: het gesprek blijft (antwoorden kan), als los bericht, en telt als vals
        v4 = c.get(f"/api/sak/gesprekken/{g2}").json()["ai"]["id"]
        assert c.post(f"/api/sak/ai/voorstellen/{v4}/negeren", json={"reden": "vals"}).status_code == 200
        g = c.get(f"/api/sak/gesprekken/{g2}").json()
        assert g["soort"] == "bericht" and g["gesloten"] is None and g["ai"] is None
        assert any(v["id"] == str(g2) and v.get("vals") for v in voorbeelden(db, pid))
    finally:
        db.execute("update sak.ai_project set voorstellen = false where project_id = %s", (pid,))


def test_ook_geen_melding_volgens_de_ai_staat_in_de_strook(sys, db, monkeypatch):
    """Boaz 19-12-2026: "hij pakt in de mobiele meldkamer geen info uit whatsapp". Een appje
    dat de AI als los bericht zag, stond alleen in Gesprekken. Nu ook in de strook, zodat een
    mens beslist; en de strook zegt aan welk evenement het WhatsApp-nummer hangt."""
    c = sys["c"]
    oid, pid = _project(db)
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    oud = db.execute("select project_id from sak.whatsapp where id = 1").fetchone()
    try:
        g, _ = _gesprek(db, pid, ["test test, komt dit aan?"])
        _ronde(_Nep(_antwoord(indeling="bericht", soort="geen", prioriteit="P3")), pid)
        strook = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()
        [v] = [v for v in strook["voorstellen"] if v["gesprekId"] == str(g)]
        assert v["voorstel"]["indeling"] == "bericht"
        db.execute("insert into sak.whatsapp (id, project_id) values (1, %s)"
                   " on conflict (id) do update set project_id = excluded.project_id", (pid,))
        assert c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["whatsapp"]["projectId"] == str(pid)
    finally:
        if oud:
            db.execute("update sak.whatsapp set project_id = %s where id = 1", (oud["project_id"],))
        else:
            db.execute("delete from sak.whatsapp where id = 1")
        db.execute("update sak.ai_project set voorstellen = false where project_id = %s", (pid,))


def _porto(con, pid, teksten, seconden_geleden=20):
    """Uitgeschreven portoverkeer (porto.py), zoals het kastje en de herkenner het achterlaten."""
    kid = uuid.uuid4()
    # De uitzendingen liggen in het verleden; voorstellen tellen pas vanaf het aanzetten.
    con.execute("update sak.ai_project set gewijzigd = now() - interval '5 minutes' where project_id = %s", (pid,))
    con.execute("insert into sak.porto_project (project_id, aan) values (%s, true) on conflict (project_id) do update set aan = true", (pid,))
    con.execute("insert into sak.porto_kastje (id, project_id, naam, sleutel_hash) values (%s, %s, 'Kanaal 1', %s)",
                (kid, pid, uuid.uuid4().hex))
    ids = []
    for i, t in enumerate(teksten):
        uid = uuid.uuid4()
        con.execute("insert into sak.porto_uitzending (id, project_id, kastje_id, kanaal, begin_op, duur_ms, ontvangen_op, mime,"
                    " audio, tekst, tekst_stand, roepnamen) values (%s, %s, %s, '1', now() - make_interval(secs => %s), 2000,"
                    " now() - make_interval(secs => %s), 'audio/wav', 'RIFF', %s, 'klaar', %s)",
                    (uid, pid, kid, seconden_geleden + 10 * (len(teksten) - i), seconden_geleden + 10 * (len(teksten) - i) - 2, t,
                     json.dumps([{"roepnaam": "Unit 3", "gebruikerId": str(uuid.uuid4())}] if "Unit 3" in t else [])))
        ids.append(str(uid))
    return ids


def test_portolog_krijgt_een_voorstel_en_wordt_een_melding_met_de_uitzendingen(sys, db):
    c = sys["c"]
    oid, pid = _project(db)
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    try:
        cen, _ = _inloggen(sys["app"], {"sak": "centralist"})
        ids = _porto(db, pid, ["Unit 3 voor meldkamer.", "Meldkamer, zeg het maar.",
                               "Iemand onwel op het dakterras, ligt op de grond, kom maar."])
        nep = _Nep(_antwoord(samenvatting="Iemand onwel op het dakterras"))
        _ronde(nep, pid)
        assert len(nep.gezien) == 1
        invoer = nep.gezien[0]["invoer"]
        assert "Kanaal: portolog" in invoer and "kanaal 1: Unit 3 voor meldkamer." in invoer and "dakterras" in invoer
        _ronde(nep, pid)
        assert len(nep.gezien) == 1                                  # één voorstel per stuk log

        lijst = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"]
        assert len(lijst) == 1 and lijst[0]["bron"] == "porto" and lijst[0]["wie"] == "Unit 3"
        a = lijst[0]
        assert [u["id"] for u in a["uitzendingen"]] == ids and a["uitzendingen"][2]["tekst"].startswith("Iemand onwel")

        r = cen.post(f"/api/sak/ai/voorstellen/{a['id']}/overnemen", json={})
        assert r.status_code == 200, r.text
        m = r.json()
        assert (m["categorie"], m["prioriteit"], m["locatie"], m["kanaal"]) == ("p-Onwel", "P1", "dakterras", "portofoon")
        from datetime import datetime
        # Geen "stond in de wachtrij van de telefoon": voorval en binnenkomst vallen samen.
        assert abs((datetime.fromisoformat(m["voorvalTijd"]) - datetime.fromisoformat(m["tijd"])).total_seconds()) < 5
        assert "Portolog:" in m["tekst"] and "dakterras, ligt op de grond" in m["tekst"]
        log = {l["actie"]: l["details"] for l in m["logboek"]}
        assert log["portolog"] == {"ai_voorstel": a["id"], "uitzendingen": ids}
        rij = db.execute("select * from sak.ai_voorstel where id = %s", (uuid.UUID(a["id"]),)).fetchone()
        assert rij["gebruikt"] is not None and str(rij["melding_id"]) == m["id"]
        assert cen.post(f"/api/sak/ai/voorstellen/{a['id']}/overnemen", json={}).status_code == 409
        assert c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"] == []

        # Nieuw verkeer daarna is een nieuw stuk log; routine komt niet in de lijst.
        _porto(db, pid, ["Unit 3, ontvangen, ik loop erheen."], seconden_geleden=8)
        _ronde(_Nep(_antwoord(indeling="routine", soort="geen", prioriteit="P3")), pid)
        assert db.execute("select count(*) as n from sak.ai_voorstel where bron = 'porto' and project_id = %s",
                          (pid,)).fetchone()["n"] == 2
        assert c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"] == []

        # Zonder soort: eerst kiezen.
        _porto(db, pid, ["Er hangt iets raars bij de achteringang."], seconden_geleden=8)
        _ronde(_Nep(_antwoord(soort="geen", plek="onbekend", plek_detail="achteringang")), pid)
        v = c.get(f"/api/sak/ai/voorstellen?project={pid}").json()["voorstellen"][0]
        assert cen.post(f"/api/sak/ai/voorstellen/{v['id']}/overnemen", json={}).status_code == 422
    finally:
        c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": False})


def test_portovoorstel_niet_zonder_opnemen_aan(sys, db):
    c = sys["c"]
    oid, pid = _project(db)
    c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": True})
    try:
        _porto(db, pid, ["Brand in de keuken!"])
        db.execute("update sak.porto_project set aan = false where project_id = %s", (pid,))
        nep = _Nep(_antwoord())
        _ronde(nep, pid)
        assert nep.gezien == []
    finally:
        c.put("/api/sak/systeem/ai/voorstellen", json={"project": str(pid), "aan": False})
