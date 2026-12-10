"""Wensen van Boaz, 09-12-2026: verslag bij een opdracht, "niets aan de hand",
herkomst, gevonden voorwerpen voor personeel, diensten."""
import os
import psycopg
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from test_opdrachten import opzet, _project, uitzetten  # noqa: F401  (fixture)
from test_incidenten import FOTO

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def test_verslag_met_personen_en_foto_staat_bij_de_melding_en_het_logboek_draagt_alleen_het_id(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    vid = str(uuid.uuid4())
    body = {"id": vid, "tekst": "Twee jongens op de vuist, gescheiden.",
            "personen": [{"rol": "dader", "naam": "Piet", "omschrijving": "rode jas"},
                         {"rol": "slachtoffer", "omschrijving": "snijwond hand"}],
            "vervolg": True, "vervolgTekst": "EHBO moet nog kijken", "fotos": [FOTO]}
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json=body).status_code == 200
    # Opnieuw versturen vanuit de wachtrij: hetzelfde verslag, niet twee.
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json=body).status_code == 200
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert len(d["verslagen"]) == 1
    v = d["verslagen"][0]
    assert (v["door"], v["vervolg"], [p["rol"] for p in v["personen"]]) == ("Jan Beveiliger", True, ["dader", "slachtoffer"])
    assert v["fotoIds"][0] in d["fotoIds"]          # de foto hangt ook aan de melding
    log = [l for l in d["logboek"] if l["actie"] == "opdracht.verslag"]
    assert len(log) == 1 and log[0]["details"]["verslag"] == vid and "tekst" not in log[0]["details"]
    # Vervolg zonder uitleg, of een leeg verslag: nee. Een ander mag niet.
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag",
                             json={"id": str(uuid.uuid4()), "vervolg": True}).status_code == 422
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={"id": str(uuid.uuid4())}).status_code == 422
    assert opzet["eva"].post(f"/api/mobiel/opdrachten/{oid}/verslag",
                             json={"id": str(uuid.uuid4()), "tekst": "x"}).status_code in (403, 404)


def test_niets_aan_de_hand_is_een_druk_en_zet_hem_op_afgerond(opzet):
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    nid = str(uuid.uuid4())
    r = opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/niets", json={"id": nid})
    assert r.status_code == 200 and oid not in [o["id"] for o in r.json()["opdrachten"]]
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/niets", json={"id": nid}).status_code == 200  # wachtrij: zelfde
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    o = next(x for x in d["opdrachten"] if x["id"] == oid)
    assert o["status"] == "Afgerond"
    assert [v["niets"] for v in d["verslagen"]] == [True]
    assert next(l for l in d["logboek"] if l["actie"] == "opdracht.status")["details"]["via"] == "app · niets aan de hand"
    # Boaz 09-12-2026: dan is het klaar, de centralist hoeft niets meer te doen.
    assert (d["status"], d["afloop"], d["opgelost"]["via"]) == ("Opgelost", "niets", "medewerker")


def test_afronden_met_alleen_een_afloop_is_een_tik_en_sluit_de_melding(opzet):
    """Stroomlijnen (10-12-2026): op de telefoon rondt één tik op de afloop af,
    ook zonder tekst. Een verslag zonder afronden moet wel iets zeggen."""
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    zonder = {"id": str(uuid.uuid4()), "afloop": "verwijderd"}
    assert opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json=zonder).status_code == 422
    r = opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={**zonder, "afronden": True})
    assert r.status_code == 200 and oid not in [o["id"] for o in r.json()["opdrachten"]]
    d = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert next(x for x in d["opdrachten"] if x["id"] == oid)["status"] == "Afgerond"
    assert (d["status"], d["afloop"], d["opgelost"]["via"]) == ("Opgelost", "verwijderd", "medewerker")
    assert [(v["tekst"], v["afloop"], v["niets"]) for v in d["verslagen"]] == [("", "verwijderd", False)]


def test_herkomst_zegt_hoe_alles_binnenkwam_met_vingerafdruk_en_wie_keek(opzet):
    import hashlib, base64
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/notities", json={"tekst": "Bar belde", "via": "Telefoon"})
    opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={"id": str(uuid.uuid4()), "tekst": "letsel", "fotos": [FOTO]})
    h = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}/herkomst").json()
    assert h["regels"][0]["kanaal"].startswith("Meldpagina") and h["regels"][0]["door"].startswith("Sanne")
    assert {"wat": "notitie", "kanaal": "Telefoon"}.items() <= next(r for r in h["regels"] if r["wat"] == "notitie").items()
    assert next(r for r in h["regels"] if r["wat"] == "opdracht.verslag")["kanaal"] == "App medewerker"
    f = h["fotos"][-1]
    assert f["sha256"] == hashlib.sha256(base64.b64decode(FOTO.split(",")[1])).hexdigest()
    assert f["door"] == "Jan Beveiliger" and f["bekeken"] == []
    assert opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}/fotos/{f['id']}").status_code == 200
    f2 = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}/herkomst").json()["fotos"][-1]
    assert [b["door"] for b in f2["bekeken"]] == ["Sam Centralist"]
    assert opzet["jan"].get(f"/api/sak/meldingen/{opzet['mid']}/herkomst").status_code == 403


def test_personeel_ziet_gevonden_voorwerpen_en_legt_vast_aan_wie_het_is_meegegeven(opzet):
    merk = uuid.uuid4().hex[:6]
    v = opzet["mk"].post("/api/sak/gevonden", json={"id": str(uuid.uuid4()), "project": _project(opzet), "soort": "Sleutels",
                                                    "omschrijving": f"bos met rode hanger {merk}", "fotos": [FOTO]}).json()
    lijst = opzet["jan"].get("/api/mobiel/gevonden", params={"q": merk}).json()
    assert [x["id"] for x in lijst["voorwerpen"]] == [v["id"]] and "Geen" in lijst["legitimatie"]
    assert opzet["jan"].get(f"/api/mobiel/gevonden/{v['id']}/fotos/{v['fotoIds'][0]}").status_code == 200
    # Zonder legitimatie-keuze niet.
    assert opzet["jan"].post(f"/api/mobiel/gevonden/{v['id']}/opgehaald", json={"naam": "Lisa"}).status_code == 422
    o = opzet["jan"].post(f"/api/mobiel/gevonden/{v['id']}/opgehaald", json={
        "naam": "Lisa de Boer", "telefoon": "0611111111", "legitimatie": "Studentenpas / ledenpas",
        "bewijs": "wist de hanger en het aantal sleutels"}).json()["opgehaald"]
    assert (o["naam"], o["door"], o["legitimatie"]) == ("Lisa de Boer", "Jan Beveiliger", "Studentenpas / ledenpas")
    r = opzet["eva"].post(f"/api/mobiel/gevonden/{v['id']}/opgehaald", json={"naam": "Iemand", "legitimatie": "Geen"})
    assert r.status_code == 409 and "Lisa de Boer" in r.json()["detail"]["fout"]
    assert v["id"] not in [x["id"] for x in opzet["jan"].get("/api/mobiel/gevonden").json()["voorwerpen"]]
    assert v["id"] in [x["id"] for x in opzet["jan"].get("/api/mobiel/gevonden", params={"stand": "opgehaald"}).json()["voorwerpen"]]


def test_dienst_openen_sluiten_en_het_rapport_blijft_zoals_het_was(opzet):
    pid = _project(opzet)
    mk = opzet["mk"]
    # Een eerdere open dienst (van een andere test) eerst dicht.
    for d in mk.get(f"/api/sak/beheer/{pid}/diensten").json()["diensten"]:
        if d["gesloten"] is None:
            mk.post(f"/api/sak/diensten/{d['id']}/sluiten", json={"openLaten": True, "reden": "vorige test"})
    did = str(uuid.uuid4())
    s = mk.post(f"/api/sak/beheer/{pid}/diensten", json={"id": did, "naam": "Vrijdagavond"}).json()
    assert s["open"]["id"] == did and s["open"]["geopendDoor"] == "Sam Centralist"
    assert mk.post(f"/api/sak/beheer/{pid}/diensten", json={"id": str(uuid.uuid4())}).status_code == 409
    assert mk.post(f"/api/sak/beheer/{pid}/diensten", json={"id": did}).status_code == 200   # zelfde id: niets nieuws
    k = uuid.uuid4().hex[:6]
    from fastapi.testclient import TestClient
    from sak_api.main import app
    mid = str(uuid.uuid4())
    assert TestClient(app).post("/api/publiek/minerva/sine-regno/melding", headers={"x-forwarded-for": f"10.5.{k[:2]}"},
                                json={"id": mid, "sub": "Ruzie of agressie", "plaats": "onderweg", "locatie": f"Brug {k}", "wanneer": "nu", "tekst": "duwen",
                                      "contact": {"anon": True}}).status_code == 200
    live = mk.get(f"/api/sak/diensten/{did}/rapport").json()
    assert mid in [m["id"] for m in live["meldingen"]] and opzet["mid"] not in [m["id"] for m in live["meldingen"]]
    assert next(m for m in live["meldingen"] if m["id"] == mid)["locatie"] == f"Op straat: Brug {k}"
    # Audit punt 5: niet sluiten zolang er iets open staat, tenzij bewust, met een reden.
    r = mk.post(f"/api/sak/diensten/{did}/sluiten")
    assert r.status_code == 409 and mid in [m["id"] for m in r.json()["detail"]["open"]["meldingen"]]
    assert mid in [m["id"] for m in mk.get(f"/api/sak/diensten/{did}/open").json()["meldingen"]]
    assert mk.post(f"/api/sak/diensten/{did}/sluiten", json={"openLaten": True}).status_code == 422
    dicht = mk.post(f"/api/sak/diensten/{did}/sluiten", json={"openLaten": True, "reden": "ruzie loopt nog buiten"}).json()
    assert dicht["open"] is None and dicht["diensten"][0]["gesloten"] and dicht["diensten"][0]["meldingen"] == 1
    # Na sluiten: het vastgelegde rapport, ook als er daarna nog notities bij komen.
    mk.post(f"/api/sak/meldingen/{mid}/notities", json={"tekst": "later toegevoegd", "via": "Mondeling"})
    vast = mk.get(f"/api/sak/diensten/{did}/rapport").json()
    assert vast["dienst"]["naam"] == "Vrijdagavond" and vast["dienst"]["geslotenDoor"] == "Sam Centralist"
    ob = vast["dienst"]["openBijSluiten"]
    assert ob["reden"] == "ruzie loopt nog buiten" and mid in [m["id"] for m in ob["meldingen"]]
    assert "later toegevoegd" not in str(vast)
    # Audit 6: anonimiseren laat een vastgelegd rapport met rust (bewaarplicht).
    from sak_api import anonimiseren
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("update sak.melding set tijd = now() - interval '500 days' where id = %s", (mid,))
    anonimiseren.draai()
    na = mk.get(f"/api/sak/diensten/{did}/rapport").json()
    assert {k: v for k, v in na.items() if k != "vingerafdruk"} == {k: v for k, v in vast.items() if k != "vingerafdruk"}
    # Audit 13: hash en versie onder het rapport; vastgelegd = elke keer dezelfde hash, en hij staat in het auditlog.
    va = vast["vingerafdruk"]
    assert len(va["sha256"]) == 64 and va["versie"] and va["soort"] == "dienstrapport"
    assert na["vingerafdruk"]["sha256"] == va["sha256"]
    from sak_api import vingerafdruk
    assert vingerafdruk.sha256({k: v for k, v in vast.items() if k != "vingerafdruk"}) == va["sha256"]
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        assert c.execute("select 1 from audit.log where actie = 'rapport.bekeken' and details->>'sha256' = %s",
                         (va["sha256"],)).fetchone()
    assert opzet["jan"].get(f"/api/sak/beheer/{pid}/diensten").status_code == 403


def test_anonimiseren_schoont_ook_verslagen(opzet):
    from sak_api import anonimiseren
    from sak_api.db import pool
    oid, _ = uitzetten(opzet, [opzet["jan_id"]])
    opzet["jan"].post(f"/api/mobiel/opdrachten/{oid}/verslag", json={
        "id": str(uuid.uuid4()), "tekst": "Piet sloeg, belde 0612345678", "personen": [{"rol": "dader", "naam": "Piet"}],
        "fotos": [FOTO]})
    with pool().connection() as con:
        con.execute("update sak.melding set tijd = now() - interval '500 days' where id = %s", (opzet["mid"],))
    anonimiseren.draai(datetime.now(timezone.utc))
    v = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["verslagen"][-1]
    assert "Piet" not in v["tekst"] and "0612345678" not in v["tekst"]
    assert v["personen"] == [{"rol": "dader"}] and v["fotoIds"] == []


def test_dienst_sluiten_zonder_open_punten_gaat_meteen(opzet):
    """Alles langsgelopen en dicht: sluiten vraagt niets meer."""
    pid = _project(opzet)
    mk = opzet["mk"]
    for d in mk.get(f"/api/sak/beheer/{pid}/diensten").json()["diensten"]:
        if d["gesloten"] is None:
            mk.post(f"/api/sak/diensten/{d['id']}/sluiten", json={"openLaten": True, "reden": "vorige test"})
    from sak_api.db import pool
    with pool().connection() as con:   # een schoon project: alles van eerdere tests dicht
        con.execute("update sak.melding set status = 'Opgelost' where project_id = %s and status in ('Nieuw', 'In behandeling')", (pid,))
        con.execute("update sak.opdracht set status = 'Afgerond' where project_id = %s", (pid,))
        con.execute("update sak.shift set einde = now(), einde_via = 'meldkamer' where project_id = %s and einde is null", (pid,))
        con.execute("update sak.uitgifte set ingenomen_op = now(), ingenomen_door = uitgegeven_door where project_id = %s and ingenomen_op is null", (pid,))
        open_uv = con.execute("select count(*) as n from sak.uitvraag u where u.project_id = %s and not exists"
                              " (select 1 from sak.uitvraag_antwoord a where a.uitvraag_id = u.id)", (pid,)).fetchone()["n"]
    did = str(uuid.uuid4())
    mk.post(f"/api/sak/beheer/{pid}/diensten", json={"id": did, "naam": "Zaterdag"})
    o = mk.get(f"/api/sak/diensten/{did}/open").json()
    assert o["meldingen"] == [] and o["shifts"] == [] and o["materiaal"] == []
    if open_uv == 0:
        assert mk.post(f"/api/sak/diensten/{did}/sluiten").status_code == 200
        assert "openBijSluiten" not in mk.get(f"/api/sak/diensten/{did}/rapport").json()["dienst"]
