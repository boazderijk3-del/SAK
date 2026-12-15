"""Gesprek starten met een eigen sjabloon, en extern personeel aansturen via
WhatsApp (Boaz, 15-12-2026: "ik wil er een om een gesprek te starten. en maak
ook sjablonen voor het aansturen van extern personeel")."""
import os
import uuid

import pytest

from test_gesprek import NepMeta, _bericht, _webhook, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet  # noqa: F401  (fixture)
from test_whatsapp_taken import _contact, _geen_sjablonen, _nummer, _post_ronde, _sjablonen, _uit_naar  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _evenement(o):
    from sak_api.db import pool
    with pool().connection() as con:
        return con.execute("select naam from ssot.project where id = %s", (_project(o),)).fetchone()["naam"]


def test_gesprek_starten_met_het_gesprek_sjabloon_en_de_naam_van_het_evenement(wa):
    mk, p, nr = wa["mk"], _project(wa), _nummer()
    _sjablonen("sak_bericht", "sak_gesprek")
    r = mk.post("/api/sak/gesprekken", json={"id": str(uuid.uuid4()), "project": p, "telefoon": "+" + nr,
                                            "tekst": "Je jas ligt bij de garderobe."})
    assert r.status_code == 200, r.text
    t = _uit_naar(nr)[-1]["template"]
    assert t["name"] == "sak_gesprek"
    assert [x["text"] for x in t["components"][0]["parameters"]] == [_evenement(wa), "Je jas ligt bij de garderobe."]
    # Een vaste tekst met antwoordknoppen kan niet in dat sjabloon: dan het gewone, met een genummerd lijstje.
    mk.post(f"/api/sak/gesprekken/{r.json()['id']}/berichten", json={"id": str(uuid.uuid4()), "snelknop": "veilig"})
    t = _uit_naar(nr)[-1]["template"]
    assert t["name"] == "sak_bericht" and "1. Ja, ik ben veilig" in t["components"][0]["parameters"][0]["text"]
    # Zonder goedgekeurd gesprek-sjabloon: zoals voorheen het gewone.
    _sjablonen("sak_bericht")
    nr2 = _nummer()
    mk.post("/api/sak/gesprekken", json={"id": str(uuid.uuid4()), "project": p, "telefoon": "+" + nr2, "tekst": "Hoi"})
    assert _uit_naar(nr2)[-1]["template"]["name"] == "sak_bericht"


def test_inzetverzoek_aan_extern_met_eigen_knoppen(wa):
    mk, p = wa["mk"], _project(wa)
    _, agent = _contact(wa, "Wijkagent Willem", "extern")
    _, coach = _contact(wa, "Straatcoach Sara", "extern")
    _sjablonen("sak_bericht", "sak_inzet")
    mid = str(uuid.uuid4())
    r = mk.post("/api/sak/whatsapp/taken", json={"id": mid, "project": p, "titel": "Persoon weigert te vertrekken",
                                                 "locatie": "Hoofdingang", "groepen": ["extern"], "soort": "inzet"})
    assert r.status_code == 200, r.text
    assert {t["soort"] for t in r.json()["taken"]} == {"inzet"}
    _post_ronde()
    t = _uit_naar(agent)[-1]["template"]
    assert t["name"] == "sak_inzet"
    assert [x["text"] for x in t["components"][0]["parameters"]] == [_evenement(wa), "Persoon weigert te vertrekken", "Hoofdingang"]
    payloads = [b["parameters"][0]["payload"] for b in t["components"][1:]]
    assert len(payloads) == 3
    log = next(l for l in mk.get(f"/api/sak/meldingen/{mid}").json()["logboek"] if l["actie"] == "whatsapp_taak.uitgezet")
    assert log["details"]["soort"] == "Inzetverzoek"

    # Willem tikt "Ik kom eraan"; Sara typt "kan niet".
    _webhook(mk.app, {"contacts": [{"profile": {"name": "Willem"}, "wa_id": agent}], "messages": [{
        "from": agent, "id": f"wamid.{uuid.uuid4().hex}", "type": "button", "button": {"payload": payloads[0], "text": "Ik kom eraan"}}]})
    _webhook(mk.app, _bericht(coach, "Kan niet"))
    _post_ronde()
    stand = {t["wie"]: t["status"] for t in mk.get(f"/api/sak/meldingen/{mid}").json()["whatsappTaken"]}
    assert stand == {"Wijkagent Willem": "Opgepakt", "Straatcoach Sara": "Lukt niet"}
    assert _uit_naar(agent)[-1]["text"]["body"].startswith("Genoteerd: je komt eraan")
    assert "zoekt iemand anders" in _uit_naar(coach)[-1]["text"]["body"]
    # Nu is het venster open: een tweede verzoek komt met echte knoppen, met de extern-teksten.
    mk.post("/api/sak/whatsapp/taken", json={"id": str(uuid.uuid4()), "project": p, "titel": "Ruzie bij de fietsenstalling",
                                             "groepen": ["extern"], "soort": "inzet"})
    _post_ronde()
    i = _uit_naar(agent)[-1]["interactive"]
    assert [b["reply"]["title"] for b in i["action"]["buttons"]] == ["Ik kom eraan", "Afgehandeld", "Kan niet"]
    assert i["body"]["text"].startswith(f"Verzoek van de beveiliging bij {_evenement(wa)}: Ruzie bij de fietsenstalling")


def test_melden_voor_een_dienst_ik_ben_er_en_geen_opdracht(wa):
    mk, jan, p = wa["mk"], wa["jan"], _project(wa)
    _sjablonen("sak_bericht", "sak_dienst")
    _, flex = _contact(wa, "Inhuur Ingrid", "beveiliging")
    nr = _nummer()
    jan.put("/api/mobiel/whatsapp", json={"aan": True, "telefoon": "+" + nr})    # Jan heeft ook een SAK-account
    mid = str(uuid.uuid4())
    r = mk.post("/api/sak/whatsapp/taken", json={"id": mid, "project": p, "titel": "dienst vanaf 22:00",
                                                 "locatie": "Hoofdingang, vraag naar de teamleider",
                                                 "groepen": ["beveiliging"], "soort": "dienst"})
    assert r.status_code == 200, r.text
    assert mk.get(f"/api/sak/meldingen/{mid}").json()["opdrachten"] == []            # melden is geen opdracht
    _post_ronde()
    t = _uit_naar(flex)[-1]["template"]
    assert t["name"] == "sak_dienst"
    # "1" terug = de eerste knop: Ik ben er.
    _webhook(mk.app, _bericht(flex, "1"))
    _webhook(mk.app, _bericht(nr, "ik kom later"))
    _post_ronde()
    stand = {t["wie"]: t["status"] for t in mk.get(f"/api/sak/meldingen/{mid}").json()["whatsappTaken"]}
    assert stand == {"Inhuur Ingrid": "Afgerond", "Jan Beveiliger": "Opgepakt"}
    assert _uit_naar(flex)[-1]["text"]["body"] == "Genoteerd: je bent er. Welkom!"
    jan.put("/api/mobiel/whatsapp", json={"aan": False})
    assert mk.post("/api/sak/whatsapp/taken", json={"id": str(uuid.uuid4()), "project": p, "titel": "x",
                                                    "groepen": ["beveiliging"], "soort": "bestaat-niet"}).status_code == 422


def test_sjablonen_voor_extern_hebben_drie_knoppen_en_geen_112():
    from sak_api import whatsapp_taken as wt
    for naam in ("sak_gesprek", "sak_inzet", "sak_dienst"):
        s = next(x for x in wt.SJABLONEN if x["name"] == naam)
        body = s["components"][0]["text"]
        assert s["category"] == "UTILITY" and not body.startswith("{{") and not body.endswith("}}") and "112" not in body
        n = body.count("{{")
        assert len(s["components"][0]["example"]["body_text"][0]) == n
    for soort in ("inzet", "dienst"):
        knoppen = next(x for x in wt.SJABLONEN if x["name"] == wt.SOORTEN[soort]["sjabloon"])["components"][1]["buttons"]
        assert [b["text"] for b in knoppen] == [n for _, n in wt.SOORTEN[soort]["knoppen"]]
        assert all(len(b["text"]) <= 20 for b in knoppen)                  # WhatsApp: hooguit 20 tekens
