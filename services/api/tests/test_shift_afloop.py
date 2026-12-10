"""Wensen van Boaz, 09-12-2026: einde-shift knop (tijden in het beveiligersrapport,
niet naar de klant) en melding afronden met een vaste afloop."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from test_beheer import aanmelden, beheer, _naam  # noqa: F401  (fixture)
from test_klant import _als
from test_meldkamer import ingelogd
from test_opdrachten import _project, opzet, uitzetten  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _stand(c, pid):
    return next(s for s in c.get("/api/mobiel/shift").json()["shifts"] if s["projectId"] == pid)


def test_inchecken_begint_de_shift_en_einde_shift_legt_de_tijd_vast(beheer):
    naam = _naam()
    t = aanmelden(beheer, naam)
    gid = next(p["id"] for p in beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}").json()["personeel"] if p["naam"] == naam)
    beheer["c"].put(f"/api/sak/beheer/{beheer['pid']}/personeel/{gid}", json={"rol": "Beveiliger"})
    s = _stand(t, beheer["pid"])
    assert s["open"]["beginVia"] == "inchecken" and s["openTaken"] == 0
    # Opnieuw inloggen op dezelfde avond: geen tweede shift.
    assert t.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam, "pincode": "12345"}).status_code == 200
    alle = [x for x in beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}/shifts").json()["shifts"] if x["gebruikerId"] == gid]
    assert len(alle) == 1
    assert gid in [p["id"] for p in beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]]

    s = t.post(f"/api/mobiel/shift/{s['open']['id']}/einde").json()
    mijn = next(x for x in s["shifts"] if x["projectId"] == beheer["pid"])
    assert mijn["open"] is None and mijn["laatste"]["einde"] and mijn["laatste"]["eindeVia"] == "app"
    # Na het einde: geen taken meer voor hem in deze opdracht.
    assert gid not in [p["id"] for p in beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]]
    # Weer beginnen kan (tweede shift die avond).
    r = t.post("/api/mobiel/shift/begin", json={"id": str(uuid.uuid4()), "project": beheer["pid"]})
    assert r.status_code == 200 and _stand(t, beheer["pid"])["open"]["beginVia"] == "app"


def test_einde_shift_kan_niet_met_een_open_taak_en_noemt_wat_je_nog_bij_je_hebt(opzet):
    pid = _project(opzet)
    jan = opzet["jan"]
    sid = str(uuid.uuid4())
    assert jan.post("/api/mobiel/shift/begin", json={"id": sid, "project": pid}).status_code == 200
    assert jan.post("/api/mobiel/shift/begin", json={"id": sid, "project": pid}).status_code == 200   # wachtrij: zelfde
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    r = jan.post(f"/api/mobiel/shift/{sid}/einde")
    assert r.status_code == 409 and "open taak" in r.json()["detail"]["fout"]
    assert _stand(jan, pid)["openTaken"] == 1
    jan.post(f"/api/mobiel/opdrachten/{oid}/niets", json={"id": str(uuid.uuid4())})
    assert jan.post(f"/api/mobiel/shift/{sid}/einde").status_code == 200
    # Een ander kan mijn shift niet sluiten; de meldkamer wel (en dan is hij al dicht).
    assert opzet["eva"].post(f"/api/mobiel/shift/{sid}/einde").status_code == 404
    assert opzet["mk"].post(f"/api/sak/shifts/{sid}/einde").status_code == 200


def test_centralist_sluit_af_en_verbetert_met_reden_en_het_oude_blijft(opzet):
    pid = _project(opzet)
    sid = str(uuid.uuid4())
    mk = opzet["mk"]
    assert mk.post(f"/api/sak/beheer/{pid}/shifts", json={"id": sid, "gebruiker": opzet["eva_id"]}).status_code == 200
    assert mk.post(f"/api/sak/shifts/{sid}/correctie", json={"einde": datetime.now(timezone.utc).isoformat(), "reden": "x"}).status_code == 409
    assert mk.post(f"/api/sak/shifts/{sid}/einde").status_code == 200
    s = next(x for x in mk.get(f"/api/sak/beheer/{pid}/shifts").json()["shifts"] if x["id"] == sid)
    assert (s["beginVia"], s["eindeVia"], s["eindeDoor"]) == ("meldkamer", "meldkamer", "Sam Centralist")
    vroeger = datetime.fromisoformat(s["begin"]) - timedelta(minutes=30)
    assert mk.post(f"/api/sak/shifts/{sid}/correctie", json={"begin": vroeger.isoformat(), "reden": ""}).status_code == 422
    assert mk.post(f"/api/sak/shifts/{sid}/correctie", json={
        "begin": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(), "reden": "typfout"}).status_code == 422
    r = mk.post(f"/api/sak/shifts/{sid}/correctie", json={"begin": vroeger.isoformat(), "reden": "was er al om 21:00"})
    s = next(x for x in r.json()["shifts"] if x["id"] == sid)
    assert datetime.fromisoformat(s["begin"]) == vroeger
    c = s["correcties"][0]
    assert (c["veld"], c["naam"], c["reden"]) == ("begin", "Sam Centralist", "was er al om 21:00") and c["oud"]
    # Personeel kan dit niet.
    assert opzet["jan"].post(f"/api/sak/shifts/{sid}/correctie", json={"begin": vroeger.isoformat(), "reden": "x"}).status_code == 403


def test_vergeten_af_te_sluiten_krijgt_geen_verzonnen_eindtijd(opzet):
    from sak_api.db import pool
    pid = _project(opzet)
    sid = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": sid, "project": pid})
    with pool().connection() as con:
        con.execute("update sak.shift set begin = now() - interval '20 hours' where id = %s", (sid,))
    nieuw = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": nieuw, "project": pid})
    alle = {x["id"]: x for x in opzet["mk"].get(f"/api/sak/beheer/{pid}/shifts").json()["shifts"]}
    assert alle[sid]["vergeten"] is True and alle[sid]["einde"] is None
    assert alle[nieuw]["einde"] is None and not alle[nieuw]["vergeten"]
    # De centralist vult het einde in, met reden.
    e = (datetime.fromisoformat(alle[sid]["begin"]) + timedelta(hours=6)).isoformat()
    r = opzet["mk"].post(f"/api/sak/shifts/{sid}/correctie", json={"einde": e, "reden": "volgens de teamleider om 03:00 weg"})
    s = next(x for x in r.json()["shifts"] if x["id"] == sid)
    assert s["vergeten"] is False and s["minuten"] == 360 and s["eindeVia"] == "meldkamer"


def test_shift_staat_in_het_beveiligersrapport_en_niet_bij_de_klant(opzet):
    pid = _project(opzet)
    sid = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": sid, "project": pid})
    opzet["jan"].post(f"/api/mobiel/shift/{sid}/einde")
    r = opzet["mk"].get(f"/api/sak/rapport/{pid}").json()
    jan = next(p for p in r["personeel"] if p["id"] == opzet["jan_id"])
    assert sid in [s["id"] for s in jan["shifts"]]
    assert any(t["wat"] == "Einde shift Jan Beveiliger" for t in r["tijdlijn"])
    # Klant: nergens een begin- of eindtijd, en de naam ook niet.
    app = opzet["mk"].app
    bh = ingelogd(app, {"sak": "beheerder"})
    minerva = next(x for x in bh.get("/api/sak/opdrachtgevers").json()["opdrachtgevers"] if x["slug"] == "minerva")
    email = f"bestuur-{uuid.uuid4().hex[:6]}@voorbeeld.nl"
    n = bh.post(f"/api/sak/opdrachtgevers/{minerva['id']}/meekijkers", json={"naam": "Piet Bestuur", "email": email}).json()
    klant = _als(app, email, n["nieuw"])
    shift = next(s for s in jan["shifts"] if s["id"] == sid)
    for pad in (f"/api/klant/rapport/{pid}", f"/api/klant/dashboard/{pid}", f"/api/sak/klantrapport/{pid}"):
        c = klant if pad.startswith("/api/klant") else opzet["mk"]
        tekst = c.get(pad).text
        assert sid not in tekst and shift["begin"] not in tekst and shift["einde"] not in tekst and "shift" not in tekst.lower(), pad
        assert "Jan Beveiliger" not in tekst, pad
    for pad in (f"/api/sak/beheer/{pid}/shifts", "/api/mobiel/shift"):
        assert klant.get(pad).status_code in (401, 403), pad


def test_beveiliger_rondt_af_met_gasten_verwijderd_en_dan_is_het_klaar(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    keuzes = opzet["jan"].get("/api/mobiel/afloop").json()["afloop"]
    assert {"sleutel": "verwijderd", "naam": "Gasten verwijderd, geen schade of verdere gevolgen", "afsluitbaar": True} in keuzes
    # Afronden zonder afloop: nee. Onbekende afloop: nee.
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={
        "id": str(uuid.uuid4()), "tekst": "x", "afronden": True}).status_code == 422
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={
        "id": str(uuid.uuid4()), "tekst": "x", "afloop": "verzonnen"}).status_code == 422
    r = opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={
        "id": str(uuid.uuid4()), "tekst": "Opstootje bij de bar, twee gasten eruit gezet.",
        "afloop": "verwijderd", "afronden": True})
    assert r.status_code == 200
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert (d["status"], d["afloop"], d["afloopNaam"]) == ("Opgelost", "verwijderd", "Gasten verwijderd, geen schade of verdere gevolgen")
    assert d["opgelost"]["naam"] == "Jan Beveiliger" and "twee gasten" in d["opgelost"]["notitie"]
    assert d["verslagen"][0]["afloop"] == "verwijderd"
    # Het klantrapport telt het, zonder tekst of naam.
    k = opzet["mk"].get(f"/api/sak/klantrapport/{_project(opzet)}").json()
    m = next(x for x in k["meldingen"] if x["nummer"] == d["nummer"])
    assert m["afloop"] == "Gasten verwijderd, geen schade of verdere gevolgen"
    assert k["samenvatting"]["perAfloop"]["Gasten verwijderd, geen schade of verdere gevolgen"] >= 1


def test_met_gevolgen_of_een_collega_nog_bezig_blijft_hij_open(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    oid2, _ = uitzetten(opzet, [opzet["eva_id"]], titel="EHBO erbij")
    opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={
        "id": str(uuid.uuid4()), "tekst": "eruit", "afloop": "verwijderd", "afronden": True})
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert d["status"] == "In behandeling"            # Eva is nog bezig
    assert next(o for o in d["opdrachten"] if o["id"] == oid)["status"] == "Afgerond"
    opzet["eva"].post(f"/api/mobiel/opdrachten/{oid2}/verslag", json={
        "id": str(uuid.uuid4()), "tekst": "hoofdwond, ambulance", "afloop": "zorg", "afronden": True})
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert d["status"] == "In behandeling" and d["afloop"] is None   # zorg: de meldkamer sluit zelf


def test_centralist_lost_op_met_afloop_en_kan_heropenen(opzet):
    mk = opzet["mk"]
    keuzes = [k["sleutel"] for k in mk.get("/api/sak/afloop").json()["afloop"]]
    assert "verwijderd-gevolgen" in keuzes and "politie" in keuzes
    d = mk.post(f"/api/sak/meldingen/{opzet['mid']}/oplossen", json={"afloop": "politie"}).json()
    assert (d["status"], d["afloop"], d["opgelost"]["notitie"]) == ("Opgelost", "politie", "Overgedragen aan de politie")
    d = mk.post(f"/api/sak/meldingen/{opzet['mid']}/heropenen", json={"reden": "toch aangifte"}).json()
    assert (d["status"], d["afloop"], d["opgelost"]) == ("In behandeling", None, None)
    acties = [l["actie"] for l in d["logboek"]]
    assert acties[-2:] == ["opgelost", "heropend"]
    assert mk.post(f"/api/sak/meldingen/{opzet['mid']}/heropenen", json={"reden": "x"}).status_code == 409
    assert opzet["jan"].post(f"/api/sak/meldingen/{opzet['mid']}/heropenen", json={"reden": "x"}).status_code == 403


def test_zonder_bereik_telt_het_moment_van_drukken(opzet):
    pid = _project(opzet)
    sid = str(uuid.uuid4())
    nu = datetime.now(timezone.utc)
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": sid, "project": pid, "getikt": (nu - timedelta(minutes=50)).isoformat()})
    opzet["jan"].post(f"/api/mobiel/shift/{sid}/einde", json={"getikt": (nu - timedelta(minutes=20)).isoformat()})
    s = next(x for x in opzet["mk"].get(f"/api/sak/beheer/{pid}/shifts").json()["shifts"] if x["id"] == sid)
    assert s["minuten"] == 30
    # Een klok in de toekomst telt niet.
    sid2 = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": sid2, "project": pid, "getikt": (nu + timedelta(hours=3)).isoformat()})
    s2 = next(x for x in opzet["mk"].get(f"/api/sak/beheer/{pid}/shifts").json()["shifts"] if x["id"] == sid2)
    assert datetime.fromisoformat(s2["begin"]) < nu + timedelta(minutes=1)


def test_urenoverzicht_telt_alleen_afgesloten_shifts_en_staat_niet_bij_de_klant(opzet):
    """Audit 19: uren per persoon voor het beveiligingsbedrijf; lopend en vergeten apart, nooit verzonnen."""
    import psycopg, os
    pid = _project(opzet)
    sid = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": sid, "project": pid})
    opzet["jan"].post(f"/api/mobiel/shift/{sid}/einde")
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("update sak.shift set begin = einde - interval '4 hours 30 minutes' where id = %s", (sid,))
    lopend = str(uuid.uuid4())
    opzet["jan"].post("/api/mobiel/shift/begin", json={"id": lopend, "project": pid})
    u = opzet["mk"].get(f"/api/sak/beheer/{pid}/uren").json()["uren"]
    jan = next(x for x in u if x["gebruikerId"] == opzet["jan_id"])
    assert jan["lopend"] == 1 and jan["minuten"] >= 270 and jan["afgesloten"] >= 1
    csv = opzet["mk"].get(f"/api/sak/beheer/{pid}/uren.csv")
    assert csv.status_code == 200 and "Jan Beveiliger" in csv.text and "attachment" in csv.headers["content-disposition"]
    assert opzet["jan"].get(f"/api/sak/beheer/{pid}/uren").status_code == 403
    opzet["jan"].post(f"/api/mobiel/shift/{lopend}/einde")


def test_afsluiten_zonder_toelichting_en_daarna_nog_informatie_of_terugzetten(opzet):
    """Boaz 10-12: niet altijd is er iets extra's gedaan. Afsluiten zonder tekst
    en zonder afloop mag; daarna kan er nog een notitie bij en kan hij terug."""
    mk, mid = opzet["mk"], opzet["mid"]
    d = mk.post(f"/api/sak/meldingen/{mid}/oplossen", json={}).json()
    assert (d["status"], d["afloop"], d["opgelost"]["notitie"]) == ("Opgelost", None, "")
    d = mk.post(f"/api/sak/meldingen/{mid}/notities",
                json={"tekst": "Later gehoord: melder is veilig thuis", "via": "Telefoon"})
    assert d.status_code == 200, d.text
    d = d.json()
    assert d["status"] == "Opgelost"
    assert any(l["actie"] == "notitie" and "veilig thuis" in l["details"]["tekst"] for l in d["logboek"])
    d = mk.post(f"/api/sak/meldingen/{mid}/heropenen", json={}).json()
    assert d["status"] == "In behandeling" and d["opgelost"] is None
