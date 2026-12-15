"""Werkplekken naast beveiliging (Boaz, 13-12-2026): schoonmaak, site crew,
licht en geluid, stroom, kassa, en extern (politie, handhaving, straatcoach)."""
import os
import uuid

import pytest

from test_opdrachten import opzet, personeelslid, uitzetten, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture
def team(opzet):
    app = opzet["mk"].app
    kim, kim_id = personeelslid(app, "Kim Schoonmaak", "Schoonmaak", "Toiletten")
    piet, piet_id = personeelslid(app, "Piet Stroom", "Stroom", "Achterkant")
    agent, agent_id = personeelslid(app, "Agent Bakker", "Politie", "")
    return {**opzet, "kim": kim, "kim_id": kim_id, "piet": piet, "piet_id": piet_id, "agent": agent, "agent_id": agent_id}


def _voorwerp(client):
    return client.post("/api/mobiel/gevonden", json={"id": str(uuid.uuid4()), "soort": "Sleutels",
                                                     "omschrijving": "bos met rode hanger", "vindplaats": "Toiletten"})


def test_ik_geeft_werkplek_en_rechten(team):
    plek = team["kim"].get("/api/mobiel/ik").json()["plekken"][0]
    assert plek["werkplek"] == "schoonmaak"
    assert plek["rechten"] == {"deur": False, "gevonden": False, "gevonden_toevoegen": True, "onveilig": True, "iedereen": True, "alarmen": False}
    jan = team["jan"].get("/api/mobiel/ik").json()["plekken"][0]
    assert jan["werkplek"] == "beveiliging" and jan["rechten"]["deur"] and jan["rechten"]["gevonden"]


def test_schoonmaak_voegt_een_gevonden_voorwerp_toe_maar_ziet_de_lijst_niet(team):
    r = _voorwerp(team["kim"])
    assert r.status_code == 200, r.text
    nummer = r.json()["nummer"]
    # De lijst, de foto's en meegeven: alleen beveiliging en zorg.
    assert team["kim"].get("/api/mobiel/gevonden").status_code == 403
    assert team["kim"].post(f"/api/mobiel/gevonden/{r.json()['id']}/opgehaald",
                            json={"naam": "Iemand", "legitimatie": "Geen"}).status_code == 403
    # Beveiliging en de meldkamer zien hem wel.
    assert nummer in [v["nummer"] for v in team["jan"].get("/api/mobiel/gevonden").json()["voorwerpen"]]
    assert nummer in [v["nummer"] for v in team["mk"].get("/api/sak/gevonden", params={"project": _project(team)}).json()["gevonden"]]


def test_extern_registreert_geen_voorwerpen_en_ziet_geen_deurlijst(team):
    assert _voorwerp(team["agent"]).status_code == 403
    assert team["agent"].get("/api/mobiel/deur").status_code == 403


def test_facilitaire_teams_zien_de_deurlijst_niet(team):
    assert team["kim"].get("/api/mobiel/deur").status_code == 403
    assert team["piet"].get("/api/mobiel/deur").status_code == 403
    assert team["jan"].get("/api/mobiel/deur").status_code == 200


def test_bericht_aan_een_werkplek_komt_alleen_daar(team):
    pid = _project(team)
    r = team["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "werkplek",
                                                    "werkplek": "schoonmaak", "tekst": "Toiletten boven zijn vies"})
    assert r.status_code == 200, r.text
    b = next(b for b in r.json()["berichten"] if b["tekst"] == "Toiletten boven zijn vies")
    assert b["aan"] == "werkplek" and b["aanNaam"] == "Schoonmaak"
    teksten = lambda wie: [b["tekst"] for b in team[wie].get("/api/mobiel/berichten").json()["berichten"]]  # noqa: E731
    assert "Toiletten boven zijn vies" in teksten("kim")
    assert "Toiletten boven zijn vies" not in teksten("jan")
    assert "Toiletten boven zijn vies" not in teksten("piet")
    # Kim reageert; de meldkamer antwoordt in de draad, en dat gaat weer naar de hele werkplek.
    team["kim"].post("/api/mobiel/berichten", json={"id": str(uuid.uuid4()), "tekst": "Ik ga", "antwoordOp": b["id"]})
    team["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "tekst": "Dank",
                                                "antwoordOp": b["id"]})
    assert "Dank" in teksten("kim") and "Dank" not in teksten("jan")


def test_onbekende_werkplek_wordt_geweigerd(team):
    r = team["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": _project(team), "aan": "werkplek",
                                                    "werkplek": "brandweer", "tekst": "x"})
    assert r.status_code == 422


def test_extern_krijgt_berichten_aan_iedereen_niet(team):
    pid = _project(team)
    team["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "iedereen", "tekst": "Pauze om 2 uur"})
    team["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "werkplek",
                                                "werkplek": "extern", "tekst": "Graag naar de ingang"})
    agent = [b["tekst"] for b in team["agent"].get("/api/mobiel/berichten").json()["berichten"]]
    kim = [b["tekst"] for b in team["kim"].get("/api/mobiel/berichten").json()["berichten"]]
    assert "Graag naar de ingang" in agent and "Pauze om 2 uur" not in agent
    assert "Pauze om 2 uur" in kim and "Graag naar de ingang" not in kim


def test_meldkamer_ziet_de_werkplek_en_kan_schoonmaak_uitzetten(team):
    lijst = team["mk"].get("/api/sak/personeel", params={"project": _project(team)}).json()["personeel"]
    assert {p["naam"]: p["werkplek"] for p in lijst}["Kim Schoonmaak"] == "schoonmaak"
    oid, _ = uitzetten(team, [team["kim_id"]], titel="Braaksel bij de bar")
    assert [o["id"] for o in team["kim"].get("/api/mobiel/opdrachten").json()["opdrachten"]] == [oid]


def test_hulpknop_werkt_ook_voor_schoonmaak(team):
    r = team["kim"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "oranje"})
    assert r.status_code == 200, r.text


def test_beheer_geeft_rollen_per_werkplek_en_accepteert_de_nieuwe_rollen(team):
    pid = _project(team)
    d = team["mk"].get(f"/api/sak/beheer/{pid}").json()
    assert [w["id"] for w in d["werkplekken"]][:3] == ["beveiliging", "zorg", "schoonmaak"]
    assert next(w for w in d["werkplekken"] if w["id"] == "extern")["rollen"] == ["Politie", "Handhaving", "Straatcoach"]
    for rol in ("Site crew", "Licht en geluid", "Kassa", "Handhaving", "Straatcoach"):
        assert team["mk"].put(f"/api/sak/beheer/{pid}/personeel/{team['piet_id']}", json={"rol": rol}).status_code == 200
    assert team["mk"].put(f"/api/sak/beheer/{pid}/personeel/{team['piet_id']}", json={"rol": "Brandweer"}).status_code == 422


def test_extern_ziet_de_noodknop_zonder_naam(team):
    assert team["kim"].get("/api/mobiel/alarmen").status_code == 403
    assert team["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "oranje"}).status_code == 200
    rood = str(uuid.uuid4())
    assert team["jan"].post("/api/mobiel/hulp", json={"id": rood, "knop": "rood"}).status_code == 200
    r = team["agent"].get("/api/mobiel/alarmen")
    assert r.status_code == 200, r.text
    a = r.json()["alarmen"]
    # Alleen rood, en wel waar: de post van Jan. Geen naam.
    assert [x["id"] for x in a][0] == rood and a[0]["locatie"] == "Hoofdingang" and a[0]["open"]
    assert "Jan" not in r.text
    # Afgehandeld door de meldkamer: blijft in de lijst, niet meer open.
    assert team["mk"].post(f"/api/sak/meldingen/{rood}/oplossen", json={"notitie": "opgelost"}).status_code == 200
    na = next(x for x in team["agent"].get("/api/mobiel/alarmen").json()["alarmen"] if x["id"] == rood)
    assert na["open"] is False


def test_extern_ziet_geen_team_en_de_opdracht_zonder_melder(team):
    oid, _ = uitzetten(team, [team["agent_id"]], titel="Graag kijken bij de ingang")
    d = team["agent"].get("/api/mobiel/opdrachten").json()
    assert [o["id"] for o in d["opdrachten"]] == [oid] and d["team"] is None
    assert "0612345678" not in str(d) and "contact" not in d["opdrachten"][0]["melding"]
    assert team["agent"].post(f"/api/mobiel/opdrachten/{oid}/status", json={"status": "Onderweg"}).status_code == 200


def test_extern_geeft_aan_dat_hij_gaat_en_de_meldkamer_ziet_het(team):
    rood = str(uuid.uuid4())
    team["jan"].post("/api/mobiel/hulp", json={"id": rood, "knop": "rood"})
    assert team["kim"].post(f"/api/mobiel/alarmen/{rood}/ik-ga").status_code == 403
    for _ in range(2):   # twee keer tikken is één opdracht
        r = team["agent"].post(f"/api/mobiel/alarmen/{rood}/ik-ga")
        assert r.status_code == 200, r.text
    mijn = r.json()["opdrachten"]
    assert len(mijn) == 1 and mijn[0]["status"] == "Onderweg"
    assert next(a for a in team["agent"].get("/api/mobiel/alarmen").json()["alarmen"] if a["id"] == rood)["ikGa"] is True
    m = team["mk"].get(f"/api/sak/meldingen/{rood}").json()
    assert [(o["titel"], o["status"]) for o in m["opdrachten"]] == [("Agent Bakker gaat erheen", "Onderweg")]
    # Ter plaatse en afronden zoals een beveiliger.
    assert team["agent"].post(f"/api/mobiel/opdrachten/{mijn[0]['id']}/status", json={"status": "Ter plaatse"}).status_code == 200
    # Afgehandeld: niet meer.
    team["mk"].post(f"/api/sak/meldingen/{rood}/oplossen", json={"notitie": "klaar"})
    assert team["agent"].post(f"/api/mobiel/alarmen/{rood}/ik-ga").status_code == 409
