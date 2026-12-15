"""Audit punten 3 en 4: elke melding een soort en een kanaal; dubbel gemeld samenvoegen."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _publiek(app, sub="Onwel", locatie="Foyer", tekst="iemand onwel"):
    from sak_api import publiek
    publiek._tellers.clear()
    mid = str(uuid.uuid4())
    r = TestClient(app).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": sub, "plaats": "club", "locatie": locatie, "tekst": tekst, "contact": {"anon": True}})
    assert r.status_code == 200, r.text
    return mid


@pytest.fixture
def app(app_schoon):
    return app_schoon


def _m(o, mid):
    return o["mk"].get(f"/api/sak/meldingen/{mid}").json()


def test_publieke_melding_krijgt_de_soort_van_de_opdrachtgever_en_kanaal_website(opzet, app):
    m = _m(opzet, _publiek(app, "Onwel"))
    assert (m["categorie"], m["categorieNaam"], m["kanaal"], m["kanaalNaam"]) == ("ehbo", "EHBO", "website", "Website")
    m = _m(opzet, _publiek(app, "Ruzie of agressie"))
    assert m["categorie"] == "vechten"
    # Een knop die bij geen categorie hoort, is een eigen soort, geen verzonnen categorie.
    m = _m(opzet, _publiek(app, "Iets in een drankje"))
    assert (m["categorie"], m["categorieNaam"]) == ("p-Iets in een drankje", "Iets in een drankje")


def test_hulpknoppen_hebben_een_soort_en_kanaal_app(opzet):
    for knop, soort in (("rood", "assistentie"), ("ehbo", "ehbo")):
        h = opzet["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": knop}).json()["hulp"]
        m = _m(opzet, next(x for x in h if x["knop"] == knop)["id"])
        assert (m["categorie"], m["kanaal"]) == (soort, "app")


def test_registreren_legt_het_kanaal_vast_en_dashboard_telt_per_kanaal(opzet):
    pid = _project(opzet)
    rid = str(uuid.uuid4())
    r = opzet["mk"].post("/api/sak/registraties", json={"id": rid, "project": pid, "categorie": "roken",
                                                        "locatie": "Foyer", "kanaal": "portofoon"})
    assert r.status_code == 200, r.text
    assert _m(opzet, rid)["kanaalNaam"] == "Portofoon"
    assert opzet["mk"].post("/api/sak/registraties", json={"id": str(uuid.uuid4()), "project": pid, "categorie": "roken",
                                                           "kanaal": "duif"}).status_code == 422
    rook = next(c for c in opzet["mk"].get(f"/api/sak/dashboard/{pid}").json()["statistiek"]["perCategorie"] if c["sleutel"] == "roken")
    assert rook["kanalen"]["Portofoon"] >= 1


def test_soort_wijzigen_staat_in_het_logboek(opzet, app):
    mid = _publiek(app, "Iets anders", tekst="iemand is zijn sleutels kwijt")
    keuze = opzet["mk"].get(f"/api/sak/meldingen/{mid}/soorten").json()["soorten"]
    assert {"ehbo", "roken", "assistentie"} <= {s["sleutel"] for s in keuze}
    d = opzet["mk"].post(f"/api/sak/meldingen/{mid}/soort", json={"categorie": "roken"}).json()
    assert d["categorie"] == "roken"
    assert d["logboek"][-1]["actie"] == "soort" and d["logboek"][-1]["details"] == {"van": "p-Iets anders", "naar": "roken",
                                                                                    "type_van": "Overig", "type_naar": "Overlast"}
    assert opzet["mk"].post(f"/api/sak/meldingen/{mid}/soort", json={"categorie": "bestaat-niet"}).status_code == 422


def test_samenvoegen_telt_hoe_vaak_en_dubbele_tellen_niet_mee(opzet, app):
    pid = _project(opzet)
    eerst = opzet["mk"].get(f"/api/sak/dashboard/{pid}").json()["statistiek"]["binnengekomen"]
    hoofd = _publiek(app, "Ruzie of agressie", "Foyer", "vechtpartij bij de bar")
    dubbel = [_publiek(app, "Ruzie of agressie", "Foyer", f"ze vechten {i}") for i in range(3)]
    na = opzet["mk"].get(f"/api/sak/dashboard/{pid}").json()["statistiek"]["binnengekomen"]
    assert na == eerst + 4

    # Voorstel: dezelfde plek en soort, met de reden erbij.
    kand = opzet["mk"].get(f"/api/sak/meldingen/{dubbel[0]}/dubbel").json()["kandidaten"]
    eerste = next(k for k in kand if k["id"] == hoofd)
    assert "zelfde plek" in eerste["redenen"] and "zelfde soort" in eerste["redenen"]

    for d in dubbel:
        r = opzet["mk"].post(f"/api/sak/meldingen/{d}/samenvoegen", json={"bij": hoofd})
        assert r.status_code == 200, r.text
    h = r.json()
    assert h["aantal"] == 4 and [e["nummer"] for e in h["erbij"]] == [_m(opzet, d)["nummer"] for d in dubbel]
    k = _m(opzet, dubbel[0])
    assert k["status"] == "Samengevoegd" and k["hoortBij"]["id"] == hoofd
    # In de cijfers telt het als één melding; samengevoegd wordt apart genoemd.
    s = opzet["mk"].get(f"/api/sak/dashboard/{pid}").json()["statistiek"]
    assert s["binnengekomen"] == eerst + 1 and s["samengevoegd"] >= 3

    # Niet bij een melding die zelf al ergens bij hoort, en niet twee keer.
    assert opzet["mk"].post(f"/api/sak/meldingen/{dubbel[0]}/samenvoegen", json={"bij": hoofd}).status_code == 409
    extra = _publiek(app, "Ruzie of agressie", "Foyer", "nog een")
    assert opzet["mk"].post(f"/api/sak/meldingen/{extra}/samenvoegen", json={"bij": dubbel[1]}).status_code == 409

    # Losmaken zet hem terug zoals hij was.
    l = opzet["mk"].post(f"/api/sak/meldingen/{dubbel[2]}/losmaken").json()
    assert (l["status"], l["hoortBij"]) == ("Nieuw", None)
    assert _m(opzet, hoofd)["aantal"] == 3


def test_samenvoegen_neemt_de_hoogste_prioriteit_en_wat_erbij_hoorde_gaat_mee(opzet, app):
    laag = _publiek(app, "Overlast in de buurt", "Foyer", "herrie")         # P3
    hoog = _publiek(app, "Ruzie of agressie", "Foyer", "nu vechten ze")      # P1
    erbij = _publiek(app, "Overlast in de buurt", "Foyer", "nog meer herrie")
    opzet["mk"].post(f"/api/sak/meldingen/{erbij}/samenvoegen", json={"bij": laag})
    h = opzet["mk"].post(f"/api/sak/meldingen/{hoog}/samenvoegen", json={"bij": laag}).json()
    assert h["prioriteit"] == "P1" and h["aantal"] == 3
    assert _m(opzet, erbij)["hoortBij"]["id"] == laag
    assert any(l["actie"] == "prioriteit" for l in h["logboek"])
    # Een afgesloten melding kun je niet meer samenvoegen.
    opzet["mk"].post(f"/api/sak/meldingen/{laag}/oplossen", json={"notitie": "klaar"})
    los = _publiek(app, "Overlast in de buurt", "Foyer", "x")
    assert opzet["mk"].post(f"/api/sak/meldingen/{los}/samenvoegen", json={"bij": laag}).status_code == 409


def test_andere_evenementen_niet_samenvoegen(opzet, app):
    from sak_api.db import pool
    with pool().connection() as con:
        ander = con.execute("select m.id from sak.melding m join ssot.project p on p.id = m.project_id"
                            " where p.naam <> 'Sine Regno' limit 1").fetchone()
    if ander is None:
        pytest.skip("geen melding in een ander evenement")
    r = opzet["mk"].post(f"/api/sak/meldingen/{_publiek(app)}/samenvoegen", json={"bij": str(ander['id'])})
    assert r.status_code in (409, 422)
