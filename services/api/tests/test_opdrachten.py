"""Opdrachten uitzetten, bevestigen en doorzetten (08-…, acceptatietests PC1–PC5)."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def personeelslid(app, naam, rol, post=""):
    """Een personeelsaccount in Sine Regno; geeft (client, id)."""
    import pyotp
    from sak_api import auth, beheer
    email = f"p-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    gid, uri = auth.nieuw_account(naam, email, "een-lang-wachtwoord", {"sak": "personeel"})
    assert beheer.personeel(email, "minerva/sine-regno", rol, post) == 0
    c = TestClient(app)
    c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "een-lang-wachtwoord"})
    assert c.post("/api/auth/code", json={"code": pyotp.TOTP(pyotp.parse_uri(uri).secret).now()}).status_code == 200
    return c, gid


@pytest.fixture
def opzet(app_schoon):
    from sak_api import publiek
    from sak_api.db import pool
    publiek._tellers.clear()
    # Elke test een eigen team: zet eerder personeel in dit project op non-actief.
    with pool().connection() as con:
        con.execute("update sak.personeel set actief = false")
    mk = ingelogd(app_schoon, {"sak": "meldkamer"})
    jan, jan_id = personeelslid(app_schoon, "Jan Beveiliger", "Beveiliger", "Hoofdingang")
    eva, eva_id = personeelslid(app_schoon, "Eva EHBO", "EHBO'er", "Garderobe")
    tl, tl_id = personeelslid(app_schoon, "Sanne de Vries", "Teamleider", "Centrale Hal")
    mid = str(uuid.uuid4())
    assert TestClient(app_schoon).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": "Onwel", "plaats": "club", "locatie": "Biljartzaal", "tekst": "iemand onwel",
        "contact": {"anon": False, "naam": "Sanne", "telefoon": "0612345678"}}).status_code == 200
    return {"mk": mk, "jan": jan, "jan_id": jan_id, "eva": eva, "eva_id": eva_id, "tl": tl, "tl_id": tl_id, "mid": mid}


def uitzetten(o, wie, titel="EHBO naar de biljartzaal"):
    oid = str(uuid.uuid4())
    r = o["mk"].post(f"/api/sak/meldingen/{o['mid']}/opdrachten", json={"id": oid, "titel": titel, "toegewezen": wie})
    assert r.status_code == 200, r.text
    return oid, r.json()


def test_personeel_kan_niet_in_de_meldkamer_en_ziet_geen_telefoonnummer(opzet):
    assert opzet["jan"].get("/api/sak/meldingen").status_code == 403
    uitzetten(opzet, [opzet["jan_id"]])
    body = opzet["jan"].get("/api/mobiel/opdrachten").text
    assert "0612345678" not in body and "Sanne\"" not in body.replace("Sanne de Vries", "")


def test_personeelslijst_toont_wie_vrij_is(opzet):
    lijst = opzet["mk"].get("/api/sak/personeel", params={"project": _project(opzet)}).json()["personeel"]
    assert [p["naam"] for p in lijst][0] == "Sanne de Vries"          # teamleider bovenaan
    assert {p["status"] for p in lijst} == {"Vrij"}


def _project(o):
    return o["mk"].get(f"/api/sak/meldingen/{o['mid']}").json()["projectId"]


def test_uitzetten_neemt_aan_en_staat_in_tijdlijn_en_bij_de_ehboer(opzet):
    oid, d = uitzetten(opzet, [opzet["eva_id"]])
    assert d["status"] == "In behandeling"
    assert d["opdrachten"][0]["status"] == "Uitgezet"
    assert d["opdrachten"][0]["toegewezen"] == [{"id": opzet["eva_id"], "naam": "Eva EHBO"}]
    assert [l["actie"] for l in d["logboek"]][-2:] == ["in_behandeling", "opdracht.uitgezet"]
    mob = opzet["eva"].get("/api/mobiel/opdrachten").json()
    assert [o["id"] for o in mob["opdrachten"]] == [oid]
    assert mob["opdrachten"][0]["melding"]["locatie"] == "Biljartzaal"
    assert opzet["jan"].get("/api/mobiel/opdrachten").json()["opdrachten"] == []


def test_zelfde_id_twee_keer_geeft_een_opdracht(opzet):
    oid = str(uuid.uuid4())
    for _ in range(2):
        opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/opdrachten",
                         json={"id": oid, "titel": "dubbel", "toegewezen": [opzet["jan_id"]]})
    assert len(opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["opdrachten"]) == 1


def test_iemand_buiten_het_project_kan_geen_opdracht_krijgen(opzet):
    r = opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/opdrachten",
                         json={"id": str(uuid.uuid4()), "titel": "x", "toegewezen": [str(uuid.uuid4())]})
    assert r.status_code == 422


def test_statussen_alleen_vooruit_en_alleen_door_wie_hem_kreeg(opzet):
    oid, _ = uitzetten(opzet, [opzet["eva_id"]])
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Ontvangen"}).status_code == 403
    for s in ("Ontvangen", "Onderweg", "Ter plaatse"):
        assert opzet["eva"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": s}).status_code == 200
    assert opzet["eva"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Onderweg"}).status_code == 409
    o = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["opdrachten"][0]
    assert o["status"] == "Ter plaatse"
    assert set(o["tijden"]) == {"Uitgezet", "Ontvangen", "Onderweg", "Ter plaatse"}
    assert (o["ontvangen"]["naam"], o["ontvangen"]["via"]) == ("Eva EHBO", "app")


def test_meldkamer_zet_ontvangen_via_portofoon(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    d = opzet["mk"].post(f"/api/sak/opdrachten/{oid}/status", json={"status": "Ontvangen"}).json()
    assert d["opdrachten"][0]["ontvangen"]["via"] == "meldkamer"
    assert d["logboek"][-1]["actie"] == "opdracht.status"


def _te_laat(oid):
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.opdracht set uitgezet_op = now() - interval '181 seconds' where id = %s", (oid,))


def test_pc5_na_180_s_doorgezet_naar_teamleider_die_kan_bevestigen(opzet):
    from sak_api import opdrachten
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    opdrachten.doorzetten()
    assert opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["opdrachten"][0]["doorgezetNaar"] is None
    _te_laat(oid)
    opdrachten.doorzetten()
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    o = d["opdrachten"][0]
    assert o["doorgezetNaar"]["naam"] == "Sanne de Vries" and o["status"] == "Uitgezet"
    assert d["logboek"][-1]["actie"] == "opdracht.doorgezet"
    tl = opzet["tl"].get("/api/mobiel/opdrachten").json()
    assert [x["id"] for x in tl["nietBevestigd"]] == [oid]
    assert {t["naam"]: t["status"] for t in tl["team"]}["Jan Beveiliger"] == "Niet bevestigd"
    # De beveiliger kan dit niet namens de teamleider.
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/bevestigd").status_code == 403
    assert opzet["tl"].post(f"/api/mobiel/opdrachten/{oid}/bevestigd").status_code == 200
    o = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["opdrachten"][0]
    assert (o["status"], o["ontvangen"]["naam"], o["ontvangen"]["via"]) == ("Ontvangen", "Sanne de Vries", "portofoon (teamleider)")


def test_teamleider_neemt_over(opzet):
    from sak_api import opdrachten
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    _te_laat(oid)
    opdrachten.doorzetten()
    opzet["tl"].post(f"/api/mobiel/opdrachten/{oid}/overnemen")
    o = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["opdrachten"][0]
    assert [t["naam"] for t in o["toegewezen"]] == ["Jan Beveiliger", "Sanne de Vries"]
    assert o["status"] == "Ontvangen"


def test_doorzetten_gebeurt_een_keer(opzet):
    from sak_api import opdrachten
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    _te_laat(oid)
    # (de achtergrondlus in de app draait ook: samen hooguit één keer)
    opdrachten.doorzetten()
    opdrachten.doorzetten()
    log = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["logboek"]
    assert [l["actie"] for l in log].count("opdracht.doorgezet") == 1


def test_opdracht_bij_afgesloten_melding_verdwijnt_van_het_toestel(opzet):
    uitzetten(opzet, [opzet["jan_id"]])
    assert len(opzet["jan"].get("/api/mobiel/opdrachten").json()["opdrachten"]) == 1
    opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/oplossen", json={"notitie": "klaar"})
    assert opzet["jan"].get("/api/mobiel/opdrachten").json()["opdrachten"] == []


def test_testploeg_staat_klaar_om_uit_te_zetten(app_schoon, capsys):
    from sak_api import beheer
    assert beheer.testploeg("minerva/sine-regno") == 0
    assert beheer.testploeg("minerva/sine-regno") == 0     # tweede keer: bestaat al, geen fout
    uit = capsys.readouterr().out
    assert "Test EHBO · EHBO'er" in uit and "bestaat al" in uit
