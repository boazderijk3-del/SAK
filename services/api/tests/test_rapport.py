"""Beveiligingsrapport: letterlijk alles, uit de bestaande bronnen (Boaz, 2026-12-08)."""
import os
import uuid

import pytest

from test_opdrachten import opzet, uitzetten, _project  # noqa: F401  (fixture)
from test_beheer import _groep, _indelen

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def test_rapport_bevat_melding_met_afhandeling_wissels_materiaal_en_chat(opzet):
    pid = _project(opzet)
    k = uuid.uuid4().hex[:6]
    oid, _ = uitzetten(opzet, [opzet["eva_id"]])
    opzet["eva"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Ontvangen"})
    opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/notities", json={"tekst": f"vriendin erbij {k}", "via": "Mondeling"})
    opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/oplossen", json={"notitie": f"ambulance {k}"})
    gid = _groep(opzet, pid, f"Deur {k}")
    _indelen(opzet, pid, opzet["jan_id"], "Beveiliger", gid)
    m = opzet["mk"].post("/api/sak/materiaal", json={"soort": "Oortje", "codes": f"O-{k}"}).json()
    did = next(x["id"] for x in m["materiaal"] if x["code"] == f"O-{k}")
    opzet["mk"].post(f"/api/sak/materiaal/{did}/uitgeven", json={"project": pid, "gebruiker": opzet["jan_id"]})
    opzet["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "iedereen", "tekst": f"chat {k}"})
    opzet["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "sanitair", "reden": "WC"})

    r = opzet["mk"].get(f"/api/sak/rapport/{pid}")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["project"]["beveiliging"] == "Time Allround Security"
    mel = next(x for x in d["meldingen"] if x["id"] == opzet["mid"])
    assert mel["medisch"] and mel["opgelost"]["notitie"] == f"ambulance {k}"
    assert mel["contact"]["telefoon"] == "0612345678"          # het beveiligersrapport is volledig
    assert [n["details"]["tekst"] for n in mel["notities"]] == [f"vriendin erbij {k}"]
    assert mel["opdrachten"][0]["ontvangen"]["naam"] == "Eva EHBO"
    jan = next(p for p in d["personeel"] if p["id"] == opzet["jan_id"])
    assert any(w["groep"] == f"Deur {k}" for w in jan["wissels"])
    assert any(u["code"] == f"O-{k}" and u["aan"] == "Jan Beveiliger" for u in d["materiaal"]["uitgiftes"])
    assert any(b["tekst"] == f"chat {k}" for b in d["berichten"])
    assert any(s["door"] == "Jan Beveiliger" and s["tekst"] == "WC" for s in d["sanitair"])
    # Sanitair is geen melding in het rapport, wel in de tijdlijn.
    assert all(x["soort"] != "hulp-sanitair" for x in d["meldingen"])
    wat = [t["wat"] for t in d["tijdlijn"]]
    assert f"Oortje O-{k} uitgegeven aan Jan Beveiliger" in wat and f"Bericht aan Iedereen: chat {k}" in wat
    assert [t["tijd"] for t in d["tijdlijn"]] == sorted(t["tijd"] for t in d["tijdlijn"])


def test_onveilige_situatie_overdragen_aan_de_organisatie(opzet, app_schoon):
    from fastapi.testclient import TestClient
    mid = str(uuid.uuid4())
    assert TestClient(app_schoon).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": "Onveilige situatie", "plaats": "club", "locatie": "Trappen", "tekst": "nooduitgang geblokkeerd",
        "contact": {"anon": True}}).status_code == 200
    assert opzet["mk"].post(f"/api/sak/meldingen/{mid}/overdragen", json={"aan": " "}).status_code == 422
    r = opzet["mk"].post(f"/api/sak/meldingen/{mid}/overdragen", json={"aan": "Piet, bestuur Minerva", "notitie": "lost het op"})
    assert r.status_code == 200 and r.json()["logboek"][-1]["actie"] == "overgedragen"
    d = opzet["mk"].get(f"/api/sak/rapport/{_project(opzet)}").json()
    m = next(x for x in d["meldingen"] if x["id"] == mid)
    assert m["type"] == "Onveilige situatie" and m["overdracht"]["details"]["aan"] == "Piet, bestuur Minerva"


def test_chat_export_en_alleen_voor_de_meldkamer(opzet):
    pid = _project(opzet)
    k = uuid.uuid4().hex[:6]
    opzet["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "iedereen", "tekst": f"export é {k}"})
    r = opzet["mk"].get(f"/api/sak/rapport/{pid}/berichten.csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert f"export é {k}" in r.content.decode("utf-8-sig")
    assert opzet["jan"].get(f"/api/sak/rapport/{pid}").status_code == 403
