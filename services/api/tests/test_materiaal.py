"""Materiaal: uitgeven, innemen, kapot melden (Boaz, 2026-12-08)."""
import os
import uuid

import pytest

from test_opdrachten import opzet, uitzetten, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture
def mat(opzet):
    k = uuid.uuid4().hex[:4]
    codes = [f"P{k}-1", f"P{k}-2"]
    d = opzet["mk"].post("/api/sak/materiaal", json={"soort": "Portofoon", "codes": ", ".join(codes)}).json()
    ids = {m["code"]: m["id"] for m in d["materiaal"] if m["code"] in codes}
    return {**opzet, "pid": _project(opzet), "p1": ids[codes[0]], "p2": ids[codes[1]], "codes": codes}


def _ding(o, mid, project=None):
    d = o["mk"].get("/api/sak/materiaal", params={"project": project} if project else {}).json()
    return next(m for m in d["materiaal"] if m["id"] == mid)


def _geef(o, mid, wie):
    return o["mk"].post(f"/api/sak/materiaal/{mid}/uitgeven", json={"project": o["pid"], "gebruiker": wie})


def test_toevoegen_dubbele_nummers_worden_niet_dubbel(mat):
    d = mat["mk"].post("/api/sak/materiaal", json={"soort": "Portofoon", "codes": mat["codes"][0] + "\nnieuw-" + uuid.uuid4().hex[:4]}).json()
    assert d["toegevoegd"] == 1 and d["bestondAl"] == [mat["codes"][0]]


def test_uitgeven_innemen_en_een_ding_is_bij_een_persoon(mat):
    assert _geef(mat, mat["p1"], mat["jan_id"]).status_code == 200
    r = _geef(mat, mat["p1"], mat["eva_id"])
    assert r.status_code == 409 and "al uitgegeven" in r.json()["detail"]["fout"]
    m = _ding(mat, mat["p1"], mat["pid"])
    assert m["uitgifte"]["naam"] == "Jan Beveiliger" and m["uitgifte"]["ditProject"]
    assert [x["code"] for x in mat["jan"].get("/api/mobiel/materiaal").json()["materiaal"]] == [mat["codes"][0]]
    assert mat["mk"].post(f"/api/sak/materiaal/{mat['p1']}/innemen", json={"werkend": True}).status_code == 200
    assert _ding(mat, mat["p1"])["uitgifte"] is None and _ding(mat, mat["p1"])["staat"] == "Werkend"


def test_kapot_gemeld_bij_een_opdracht_gaat_niet_meer_uit_ook_niet_na_werkend_innemen(mat):
    oid, _ = uitzetten(mat, [mat["jan_id"]])
    _geef(mat, mat["p1"], mat["jan_id"])
    r = mat["jan"].post(f"/api/mobiel/materiaal/{mat['p1']}/kapot", json={"omschrijving": "antenne afgebroken", "opdrachtId": oid})
    assert r.status_code == 200 and r.json()["materiaal"][0]["staat"] == "Defect"
    d = mat["mk"].get(f"/api/sak/meldingen/{mat['mid']}").json()
    assert d["logboek"][-1]["actie"] == "materiaal.defect" and d["logboek"][-1]["details"]["code"] == mat["codes"][0]
    # Stiekem als werkend inleveren: staat blijft Defect.
    mat["mk"].post(f"/api/sak/materiaal/{mat['p1']}/innemen", json={"werkend": True})
    m = _ding(mat, mat["p1"])
    assert m["staat"] == "Defect" and m["defecten"][0]["omschrijving"] == "antenne afgebroken"
    r = _geef(mat, mat["p1"], mat["eva_id"])
    assert r.status_code == 409 and "kapot" in r.json()["detail"]["fout"]
    assert mat["mk"].post(f"/api/sak/materiaal/{mat['p1']}/afhandelen", json={"afhandeling": "Gerepareerd"}).status_code == 200
    assert _ding(mat, mat["p1"])["defecten"] == [] and _geef(mat, mat["p1"], mat["eva_id"]).status_code == 200


def test_kapot_innemen_vraagt_wat_er_kapot_is(mat):
    _geef(mat, mat["p2"], mat["eva_id"])
    assert mat["mk"].post(f"/api/sak/materiaal/{mat['p2']}/innemen", json={"werkend": False}).status_code == 422
    assert mat["mk"].post(f"/api/sak/materiaal/{mat['p2']}/innemen", json={"werkend": False, "omschrijving": "oortje los"}).status_code == 200
    assert _ding(mat, mat["p2"])["staat"] == "Defect"
    mat["mk"].post(f"/api/sak/materiaal/{mat['p2']}/afhandelen", json={"afhandeling": "Afgeschreven"})
    assert _ding(mat, mat["p2"])["staat"] == "Weg"
    assert _geef(mat, mat["p2"], mat["eva_id"]).status_code == 409


def test_meldkamer_meldt_los_kapot_of_met_meldingnummer(mat):
    d = mat["mk"].get(f"/api/sak/meldingen/{mat['mid']}").json()
    r = mat["mk"].post(f"/api/sak/materiaal/{mat['p2']}/kapot", json={"omschrijving": "valt uit", "melding": d["nummer"]})
    assert r.status_code == 200
    assert _ding(mat, mat["p2"])["defecten"][0]["melding"] == d["nummer"]
    assert mat["mk"].post(f"/api/sak/materiaal/{mat['p2']}/kapot", json={"omschrijving": "x", "melding": "M-99999"}).status_code == 422


def test_personeel_meldt_alleen_eigen_spullen_en_kan_niet_in_materiaalbeheer(mat):
    _geef(mat, mat["p1"], mat["jan_id"])
    assert mat["eva"].post(f"/api/mobiel/materiaal/{mat['p1']}/kapot", json={"omschrijving": "x"}).status_code == 403
    assert mat["eva"].get("/api/sak/materiaal").status_code == 403


def test_eigen_objectgroep_toevoegen_nummeren_en_uitgeven(mat):
    """Boaz, 08-12-2026: naast de vier vaste soorten zelf groepen toevoegen."""
    naam = f"Zaklamp {uuid.uuid4().hex[:4]}"
    assert mat["mk"].post("/api/sak/materiaal", json={"soort": naam, "codes": "Z-01"}).status_code == 422
    v = mat["mk"].post("/api/sak/materiaal/soorten", json={"naam": "  " + naam + " "}).json()
    assert naam in v["soorten"] and v["soorten"][-1] == "Overig"
    assert mat["mk"].post("/api/sak/materiaal/soorten", json={"naam": naam.upper()}).status_code == 409
    assert mat["jan"].post("/api/sak/materiaal/soorten", json={"naam": "Bodycam"}).status_code == 403
    v = mat["mk"].post("/api/sak/materiaal", json={"soort": naam, "codes": "Z-01, Z-02"}).json()
    assert v["toegevoegd"] == 2
    mid = next(m["id"] for m in v["materiaal"] if m["soort"] == naam and m["code"] == "Z-01")
    _geef(mat, mid, mat["jan_id"])
    assert _ding(mat, mid)["uitgifte"]["naam"] == "Jan Beveiliger"
