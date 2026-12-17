"""Rapport onveilige situaties en de overdracht ervan (Boaz, 09-12-2026)."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _onveilig(tekst, plek, bron="10.6.1.1"):
    from sak_api.main import app
    mid = str(uuid.uuid4())
    r = TestClient(app).post("/api/publiek/minerva/sine-regno/melding", headers={"x-forwarded-for": bron},
                             json={"id": mid, "sub": "Onveilige situatie", "plaats": "club", "locatie": plek, "wanneer": "nu",
                                   "tekst": tekst, "contact": {"anon": False, "naam": "Lotte Melder", "telefoon": "0687654321"}})
    assert r.status_code == 200, r.text
    return mid


def test_uitdraai_legt_vast_aan_wie_en_waarvoor_en_elke_situatie_weet_het(opzet):
    pid = _project(opzet)
    mk = opzet["mk"]
    k = uuid.uuid4().hex[:6]
    a = _onveilig(f"nooduitgang vol kratten {k}, bel 0612345678", f"Trap {k}", f"10.6.{k[:2]}.1")
    b = _onveilig(f"weer kratten {k}", f"Trap {k}", f"10.6.{k[:2]}.2")
    o = mk.get(f"/api/sak/onveilig/{pid}").json()
    s = {x["id"]: x for x in o["situaties"]}
    assert a in s and b in s and opzet["mid"] not in s           # alleen onveilige situaties
    assert "0612345678" not in str(s[a]) and "Lotte" not in str(o)  # geschoond, geen melder
    assert s[a]["dezePlek"]["hier"] == 2 and s[a]["overgedragen"] == []
    assert "Verenigingsbestuur" in o["keuzes"]["aanSoorten"]

    oid = str(uuid.uuid4())
    body = {"id": oid, "meldingen": [a, b], "doel": "Laten oplossen door de organisatie", "aanNaam": "Piet Bestuur",
            "aanFunctie": "Voorzitter", "aanSoort": "Verenigingsbestuur", "organisatie": "L.S.V. Minerva",
            "hoe": "Op papier overhandigd"}
    # Zonder ontvanger of met een onbekende keuze: geen uitdraai.
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "aanNaam": " "}).status_code == 422
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "doel": "Weggooien"}).status_code == 422
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "doel": "Anders"}).status_code == 422
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json={**body, "meldingen": [opzet["mid"]]}).status_code == 422
    u = mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json=body).json()
    assert u["nummer"].startswith("OV-") and u["aantal"] == 2 and u["door"] == "Sam Centralist"
    assert u["inhoud"]["plekken"] == [{"locatie": f"Trap {k}", "aantal": 2}]
    assert mk.post(f"/api/sak/onveilig/{pid}/overdrachten", json=body).json()["nummer"] == u["nummer"]   # zelfde id
    # Elke situatie draagt de overdracht in haar logboek (ook het beveiligings- en klantrapport zien het).
    d = mk.get(f"/api/sak/meldingen/{a}").json()
    over = [l for l in d["logboek"] if l["actie"] == "overgedragen"]
    assert len(over) == 1 and over[0]["details"]["aan"] == "Piet Bestuur (Voorzitter, L.S.V. Minerva)"
    assert over[0]["details"]["uitdraai"] == oid
    kl = mk.get(f"/api/sak/klantrapport/{pid}").json()
    assert next(m for m in kl["onveilig"] if f"Trap {k}" == m["locatie"])["overgedragen"]["aan"].startswith("Piet Bestuur")
    # Terugzien: wie is wanneer op de hoogte gebracht.
    o = mk.get(f"/api/sak/onveilig/{pid}").json()
    assert o["overdrachten"][0]["aan"]["naam"] == "Piet Bestuur"
    assert next(x for x in o["situaties"] if x["id"] == a)["overgedragen"][0]["aan"].startswith("Piet Bestuur")
    # Wat is overgedragen ligt vast, ook als de melding later verandert.
    mk.post(f"/api/sak/meldingen/{a}/notities", json={"tekst": "later", "via": "Mondeling"})
    assert mk.get(f"/api/sak/onveilig/overdrachten/{oid}").json()["inhoud"] == u["inhoud"]
    # Ontvangst bevestigen: één keer.
    r = mk.post(f"/api/sak/onveilig/overdrachten/{oid}/ontvangen", json={"notitie": "getekend"}).json()
    assert r["ontvangen"] and r["ontvangenDoor"] == "Sam Centralist"
    assert mk.post(f"/api/sak/onveilig/overdrachten/{oid}/ontvangen", json={}).status_code == 409
    # Personeel niet.
    assert opzet["jan"].get(f"/api/sak/onveilig/{pid}").status_code == 403


FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP////8="


def _publiek(sub, tekst, plek, bron):
    from sak_api.main import app
    mid = str(uuid.uuid4())
    assert TestClient(app).post("/api/publiek/minerva/sine-regno/melding", headers={"x-forwarded-for": bron},
                                json={"id": mid, "sub": sub, "plaats": "club", "locatie": plek, "wanneer": "nu",
                                      "tekst": tekst, "contact": {"anon": True}}).status_code == 200
    return mid


def test_elke_weg_naar_de_meldkamer_komt_op_de_lijst(opzet):
    """Boaz 15-12-2026: "als iemand een onveilige situatie doorstuurt, moet dat ook op de lijst komen"."""
    pid, mk = _project(opzet), opzet["mk"]
    k = uuid.uuid4().hex[:6]
    # 1. Via de portofoon binnen, de meldkamer registreert: Minerva heeft geen eigen categorie
    #    voor onveilig, en toch kan het (vroeger kon dat niet, dus kwam hij nooit op de lijst).
    soorten = {c["sleutel"]: c for c in mk.get(f"/api/sak/dashboard/{pid}").json()["categorieen"]}
    assert soorten["p-Onveilige situatie"]["type"] == "Onveilige situatie"
    porto = str(uuid.uuid4())
    assert mk.post("/api/sak/registraties", json={"id": porto, "project": pid, "categorie": "p-Onveilige situatie",
                                                  "locatie": f"Kelder {k}", "tekst": "kabel over de trap", "kanaal": "portofoon"}).status_code == 200
    # 2. Een bezoeker kiest "Iets anders"; de centralist ziet dat het een onveilige situatie is.
    anders = _publiek("Iets anders", f"losse tegel {k}", f"Tuin {k}", f"10.7.{k[:2]}.1")
    d = mk.post(f"/api/sak/meldingen/{anders}/soort", json={"categorie": "p-Onveilige situatie"}).json()
    assert d["type"] == "Onveilige situatie"
    log = [l for l in d["logboek"] if l["actie"] == "soort"][-1]["details"]
    assert (log["type_van"], log["type_naar"]) == ("Overig", "Onveilige situatie")
    # 3. Bij een melding van een andere soort gevoegd: blijft zelf op de lijst.
    los = _publiek("Onveilige situatie", f"glas {k}", f"Bar {k}", f"10.7.{k[:2]}.2")
    assert mk.post(f"/api/sak/meldingen/{los}/samenvoegen", json={"bij": opzet["mid"]}).status_code == 200
    # 4. Twee keer dezelfde onveilige situatie samengevoegd: één keer op de lijst, met de tweede erbij geteld.
    a = _publiek("Onveilige situatie", f"nooduitgang {k}", f"Trap {k}", f"10.7.{k[:2]}.3")
    b = _publiek("Onveilige situatie", f"nooduitgang weer {k}", f"Trap {k}", f"10.7.{k[:2]}.4")
    mk.post(f"/api/sak/meldingen/{b}/samenvoegen", json={"bij": a})

    s = {x["id"]: x for x in mk.get(f"/api/sak/onveilig/{pid}").json()["situaties"]}
    assert {porto, anders, los, a} <= set(s) and b not in s
    assert s[porto]["gezienDoor"] == "Beveiliging (portofoon)"
    assert s[anders]["gezienDoor"] == "Bezoeker (meldpagina)"
    assert s[a]["vakerGemeld"] == 1 and s[a]["dezePlek"]["hier"] == 1
    # De soort terugzetten haalt hem ook weer van de lijst.
    mk.post(f"/api/sak/meldingen/{anders}/soort", json={"categorie": "p-Iets anders"})
    assert anders not in {x["id"] for x in mk.get(f"/api/sak/onveilig/{pid}").json()["situaties"]}


def test_personeel_meldt_een_onveilige_situatie_en_vinkt_hem_af(opzet, app_schoon):
    from test_opdrachten import personeelslid
    pid, mk, jan = _project(opzet), opzet["mk"], opzet["jan"]
    schoonmaak, _ = personeelslid(app_schoon, "Ria Schoonmaak", "Schoonmaak", "Toiletten")
    politie, _ = personeelslid(app_schoon, "Agent Bakker", "Politie", "")
    k = uuid.uuid4().hex[:6]
    mid = str(uuid.uuid4())
    body = {"id": mid, "locatie": f"Trap {k}", "tekst": "kratten voor de nooduitgang", "fotos": [FOTO]}
    assert jan.post("/api/mobiel/onveilig", json={**body, "locatie": " "}).status_code == 422
    assert jan.post("/api/mobiel/onveilig", json={**body, "tekst": "", "fotos": []}).status_code == 422
    r = jan.post("/api/mobiel/onveilig", json=body).json()
    assert jan.post("/api/mobiel/onveilig", json=body).json()["nummer"] == r["nummer"]     # slecht bereik: één melding

    # De meldkamer krijgt hem binnen als gewone melding, en hij staat op de lijst.
    d = mk.get(f"/api/sak/meldingen/{mid}").json()
    assert (d["type"], d["status"], d["prioriteit"], d["bron"]) == ("Onveilige situatie", "Nieuw", "P2", "medewerker")
    s = next(x for x in mk.get(f"/api/sak/onveilig/{pid}").json()["situaties"] if x["id"] == mid)
    assert s["gezienDoor"] == "Beveiliging (app)" and s["omschrijving"] == "kratten voor de nooduitgang"

    # Op de telefoon: wie mag, ziet de open situaties (zonder melder of contact), met foto.
    for wie in (jan, schoonmaak):
        lijst = wie.get("/api/mobiel/onveilig").json()["situaties"]
        mijn = next(x for x in lijst if x["id"] == mid)
        assert mijn["omschrijving"] == "kratten voor de nooduitgang" and "contact" not in str(lijst)
        assert wie.get(mijn["fotos"][0]).headers["content-type"] == "image/jpeg"
    assert politie.get("/api/mobiel/onveilig").status_code == 403
    # Melden mag iedereen met een plek, ook extern (Boaz 17-12-2026); de lijst zien en afvinken niet.
    pm = str(uuid.uuid4())
    r = politie.post("/api/mobiel/onveilig", json={**body, "id": pm, "fotos": []})
    assert r.status_code == 200 and r.json()["situaties"] == []
    assert pm in {x["id"] for x in mk.get(f"/api/sak/onveilig/{pid}").json()["situaties"]}
    assert politie.post(f"/api/mobiel/onveilig/{pm}/opgelost", json={}).status_code == 403

    # Afvinken: weg uit de open lijst, opgelost in de meldkamer, met wie het deed.
    na = schoonmaak.post(f"/api/mobiel/onveilig/{mid}/opgelost", json={}).json()
    assert mid not in {x["id"] for x in na["situaties"]}
    assert schoonmaak.post(f"/api/mobiel/onveilig/{mid}/opgelost", json={}).status_code == 200   # twee keer tikken
    assert jan.post(f"/api/mobiel/onveilig/{mid}/opgelost", json={}).status_code == 409          # al gedaan door Ria
    d = mk.get(f"/api/sak/meldingen/{mid}").json()
    assert d["status"] == "Opgelost" and d["opgelost"]["naam"] == "Ria Schoonmaak"
    # Een andere melding afvinken via deze weg kan niet.
    assert jan.post(f"/api/mobiel/onveilig/{opzet['mid']}/opgelost", json={}).status_code == 404
