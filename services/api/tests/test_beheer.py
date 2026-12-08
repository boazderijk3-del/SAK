"""Beheer: inchecken met dienstcode, rol en positie, intrekken, en de centralist die overrulet
(voorstel beheer, besloten met Boaz op 2026-12-08)."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd
from test_opdrachten import opzet, uitzetten, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _pid(app):
    from sak_api.db import pool
    with pool().connection() as con:
        return str(con.execute("select p.id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                               " where o.slug = 'minerva' and p.slug = 'sine-regno'").fetchone()["id"])


@pytest.fixture
def beheer(app_schoon):
    c = ingelogd(app_schoon, {"sak": "beheerder"})
    pid = _pid(app_schoon)
    code = c.post(f"/api/sak/beheer/{pid}/toegang", json={"open": True}).json()["code"]
    return {"c": c, "pid": pid, "code": code, "app": app_schoon}


def _naam():
    return f"Kees {uuid.uuid4().hex[:6]}"


def aanmelden(b, naam, pin="12345"):
    t = TestClient(b["app"])
    r = t.post(f"/api/inchecken/{b['code']}/aanmelden", json={"naam": naam, "pincode": pin})
    assert r.status_code == 200, r.text
    return t


def _persoon(b, naam):
    lijst = b["c"].get(f"/api/sak/beheer/{b['pid']}").json()["personeel"]
    return next(p for p in lijst if p["naam"] == naam)


def test_dienstcode_aanmelden_wacht_op_rol_tot_beheer_hem_plaatst(beheer):
    naam = _naam()
    tel = aanmelden(beheer, naam)
    ik = tel.get("/api/mobiel/ik").json()
    assert ik["naam"] == naam and ik["plekken"][0]["rol"] is None
    p = _persoon(beheer, naam)
    assert p["stand"] == "Wacht op rol" and p["soort"] == "project" and p["laatstGescand"]
    # Zonder rol kan de meldkamer hem nog niet kiezen.
    team = beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]
    assert naam not in [x["naam"] for x in team]

    o = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/posities", json={"naam": "Achteringang", "soort": "Post"}).json()
    pos = next(x for x in o["posities"] if x["naam"] == "Achteringang")
    r = beheer["c"].put(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}",
                        json={"rol": "Hondengeleider Speurhond", "positieId": pos["id"]})
    assert r.status_code == 200
    team = beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]
    lid = next(x for x in team if x["naam"] == naam)
    assert lid["rol"] == "Hondengeleider Speurhond" and lid["post"] == "Achteringang"
    assert tel.get("/api/mobiel/ik").json()["plekken"][0]["post"] == "Achteringang"


def test_code_is_hoofdletterongevoelig_en_een_foute_code_zegt_dat(beheer):
    assert TestClient(beheer["app"]).get(f"/api/inchecken/{beheer['code'].lower()}").json()["open"] is True
    r = TestClient(beheer["app"]).get("/api/inchecken/XXXXXXXX")
    assert r.status_code == 404 and "dienstcode" in r.json()["detail"]["fout"]


def test_dag_twee_inloggen_met_naam_en_pincode_en_elke_scan_in_het_log(beheer):
    naam = _naam()
    aanmelden(beheer, naam, "54321")
    t = TestClient(beheer["app"])
    assert t.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam, "pincode": "11111"}).status_code == 401
    assert t.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam.upper(), "pincode": "54321"}).status_code == 200
    assert t.get("/api/mobiel/ik").status_code == 200
    scans = [s for s in beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}").json()["scans"] if s["naam"] == naam]
    assert [s["soort"] for s in scans] == ["ingecheckt", "aangemeld"]


def test_dubbele_naam_slechte_pincode_en_dichte_aanmelding(beheer):
    naam = _naam()
    aanmelden(beheer, naam)
    t = TestClient(beheer["app"])
    r = t.post(f"/api/inchecken/{beheer['code']}/aanmelden", json={"naam": naam.lower(), "pincode": "12345"})
    assert r.status_code == 409 and "achternaam" in r.json()["detail"]["fout"]
    assert t.post(f"/api/inchecken/{beheer['code']}/aanmelden", json={"naam": _naam(), "pincode": "12a45"}).status_code == 422
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/toegang", json={"open": False})
    try:
        assert t.post(f"/api/inchecken/{beheer['code']}/aanmelden", json={"naam": _naam(), "pincode": "12345"}).status_code == 409
        # Wie al een account heeft, komt er nog wel in.
        assert t.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam, "pincode": "12345"}).status_code == 200
    finally:
        beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/toegang", json={"open": True})


def test_nieuwe_code_maakt_de_oude_ongeldig(beheer):
    oud = beheer["code"]
    nieuw = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/toegang", json={"nieuweCode": True}).json()["code"]
    assert nieuw != oud
    assert TestClient(beheer["app"]).get(f"/api/inchecken/{oud}").status_code == 404
    assert beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}/qr.svg").text.startswith("<svg")


def test_intrekken_is_direct_ook_op_een_ingelogde_telefoon(beheer):
    naam = _naam()
    tel = aanmelden(beheer, naam)
    p = _persoon(beheer, naam)
    r = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}/intrekken", json={"reden": "naar huis"})
    assert r.status_code == 200
    assert tel.get("/api/mobiel/ik").status_code == 401
    assert _persoon(beheer, naam)["stand"] == "Ingetrokken"
    t = TestClient(beheer["app"])
    r = t.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam, "pincode": "12345"})
    assert r.status_code == 403 and "ingetrokken" in r.json()["detail"]["fout"]
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}/herstellen")
    assert t.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam, "pincode": "12345"}).status_code == 200


def test_einde_project_trekt_alle_projectaccounts_in_en_zet_aanmelden_dicht(beheer):
    tel = aanmelden(beheer, _naam())
    r = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/projectaccounts/intrekken").json()
    assert r["ingetrokken"] >= 1
    assert tel.get("/api/mobiel/ik").status_code == 401
    assert TestClient(beheer["app"]).get(f"/api/inchecken/{beheer['code']}").json()["open"] is False
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/toegang", json={"open": True})


def test_personeel_en_klant_kunnen_niet_in_beheer(beheer):
    tel = aanmelden(beheer, _naam())
    assert tel.get(f"/api/sak/beheer/{beheer['pid']}").status_code == 403
    klant = ingelogd(beheer["app"], {"sak": "klant"})
    assert klant.get(f"/api/sak/beheer/{beheer['pid']}").status_code == 403
    assert klant.get("/api/sak/meldingen").status_code == 403


def test_vast_account_alleen_beheerder_maakt_centralisten_bestaand_adres_komt_erbij(beheer):
    centralist = ingelogd(beheer["app"], {"sak": "centralist"})
    email = f"vast-{uuid.uuid4().hex[:6]}@voorbeeld.nl"
    r = centralist.post(f"/api/sak/beheer/{beheer['pid']}/vast", json={"naam": "Nina", "email": email, "soort": "centralist"})
    assert r.status_code == 403
    r = centralist.post(f"/api/sak/beheer/{beheer['pid']}/vast",
                        json={"naam": "Nina Vast", "email": email, "soort": "personeel", "rol": "Support"}).json()
    assert r["bestond"] is False and len(r["nieuw"]["wachtwoord"]) >= 12 and r["nieuw"]["qr"].startswith("<svg")
    assert next(p for p in r["personeel"] if p["naam"] == "Nina Vast")["rol"] == "Support"
    r = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/vast",
                         json={"naam": "Nina Vast", "email": email.upper(), "soort": "centralist"}).json()
    assert r["bestond"] is True and r["nieuw"] is None


def test_posities_van_de_meldpagina_overnemen(beheer):
    o = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/posities/van-meldpagina").json()
    namen = [p["naam"] for p in o["posities"]]
    assert "Biljartzaal" in namen and len(namen) == len(set(n.lower() for n in namen))
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/posities/van-meldpagina")   # tweede keer: niets dubbel
    assert len(beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}").json()["posities"]) == len(namen)


# ------------------------------------------------------------ de centralist overrulet

def test_alleen_de_centralist_zet_terug_personeel_niet(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    for s in ("Ontvangen", "Onderweg", "Afgerond"):
        assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": s}).status_code == 200
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Onderweg"}).status_code == 409
    d = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/status", json={"status": "Onderweg"}).json()
    o = d["opdrachten"][0]
    assert o["status"] == "Onderweg" and "Afgerond" not in o["tijden"]
    assert d["logboek"][-1]["actie"] == "opdracht.teruggezet" and d["logboek"][-1]["details"]["van"] == "Afgerond"
    # Terug naar Uitgezet = opnieuw uitzetten: niemand heeft hem nog.
    o = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/status", json={"status": "Uitgezet"}).json()["opdrachten"][0]
    assert o["status"] == "Uitgezet" and o["ontvangen"] is None


def test_herverdelen_en_intrekken(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Ontvangen"})
    d = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/toewijzen", json={"toegewezen": [opzet["eva_id"]]}).json()
    o = d["opdrachten"][0]
    assert [t["naam"] for t in o["toegewezen"]] == ["Eva EHBO"] and o["status"] == "Uitgezet"
    assert opzet["jan"].get("/api/mobiel/opdrachten").json()["opdrachten"] == []
    assert len(opzet["eva"].get("/api/mobiel/opdrachten").json()["opdrachten"]) == 1
    d = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/intrekken").json()
    assert d["opdrachten"][0]["status"] == "Ingetrokken"
    assert opzet["eva"].get("/api/mobiel/opdrachten").json()["opdrachten"] == []
    assert opzet["eva"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Onderweg"}).status_code == 409


def test_teamleider_vraagt_terugzetten_de_centralist_beslist(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    for s in ("Ontvangen", "Afgerond"):
        opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": s})
    # Een beveiliger mag niet vragen, de teamleider wel; zelf terugzetten kan hij niet.
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/terugzetverzoek", json={"status": "Onderweg"}).status_code == 403
    assert opzet["tl"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Onderweg"}).status_code == 403
    tl = opzet["tl"].get("/api/mobiel/opdrachten").json()
    assert oid in [o["id"] for o in tl["teamOpdrachten"]]
    r = opzet["tl"].post(f"/api/mobiel/opdrachten/{oid}/terugzetverzoek", json={"status": "Onderweg", "reden": "nog niet klaar"})
    assert r.status_code == 200
    o = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["opdrachten"][0]
    assert o["verzoek"]["naam"] == "Sanne de Vries" and o["verzoek"]["status"] == "Onderweg"
    d = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/verzoek/afwijzen").json()
    assert d["opdrachten"][0]["verzoek"] is None and d["opdrachten"][0]["status"] == "Afgerond"
    opzet["tl"].post(f"/api/mobiel/opdrachten/{oid}/terugzetverzoek", json={"status": "Onderweg"})
    d = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/status", json={"status": "Onderweg"}).json()
    assert d["opdrachten"][0]["verzoek"] is None and d["opdrachten"][0]["status"] == "Onderweg"
    assert d["logboek"][-1]["details"]["verzoek"] == "Sanne de Vries"


def test_ingetrokken_persoon_op_open_opdracht_staat_in_de_tijdlijn(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    pid = _project(opzet)
    r = opzet["mk"].post(f"/api/sak/beheer/{pid}/personeel/{opzet['jan_id']}/intrekken", json={})
    assert r.status_code == 200
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert d["logboek"][-1]["actie"] == "opdracht.persoon_ingetrokken"
    # Vast account: alleen zijn plek in dit project is weg.
    assert opzet["jan"].get("/api/mobiel/opdrachten").status_code == 403
