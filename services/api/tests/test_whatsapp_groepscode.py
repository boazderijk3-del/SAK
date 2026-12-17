"""Aanmelden met een groepscode via WhatsApp (Boaz, 17-12-2026): een groep in
Beheer krijgt een code; wie het nummer van SAK appt met die code, komt met naam
en nummer in die groep, en de aansturing (taken, antwoorden) loopt via SAK."""
import os
import uuid

import pytest

from test_gesprek import NepMeta, _bericht, _webhook, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet  # noqa: F401  (fixture)
from test_whatsapp_taken import _geen_sjablonen, _nummer, _post_ronde, _sjablonen, _uit_naar  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _code():
    """Elke test een eigen code: de codes gelden voor de hele (gedeelde) database."""
    return "T" + uuid.uuid4().hex[:7].upper()


def _groep(o, naam, code, werkplek="schoonmaak"):
    p = _project(o)
    d = o["mk"].post(f"/api/sak/beheer/{p}/groepen", json={"naam": naam}).json()
    gid = next(g["id"] for g in d["groepen"] if g["naam"] == naam)
    r = o["mk"].put(f"/api/sak/beheer/{p}/groepen/{gid}/whatsapp", json={"code": code, "werkplek": werkplek})
    assert r.status_code == 200, r.text
    return gid, next(g for g in r.json()["groepen"] if g["id"] == gid)


def _contacten(o):
    return o["mk"].get("/api/sak/whatsapp/contacten", params={"project": _project(o)}).json()


def test_code_in_beheer_is_uniek_en_geldig(wa):
    p, code = _project(wa), _code()
    gid, g = _groep(wa, "Schoonmakers " + code, code.lower())
    assert (g["whatsappCode"], g["werkplek"], g["whatsapp"]) == (code, "schoonmaak", 0)      # hoofdletters
    url = f"/api/sak/beheer/{p}/groepen/{gid}/whatsapp"
    assert wa["mk"].put(url, json={"code": "01"}).status_code == 422                          # te kort
    assert wa["mk"].put(url, json={"code": "01-01"}).status_code == 422
    assert wa["mk"].put(url, json={"code": "0101", "werkplek": "bestaat-niet"}).status_code == 422
    # Een tweede groep met dezelfde code: geweigerd (één nummer voor de hele installatie).
    d = wa["mk"].post(f"/api/sak/beheer/{p}/groepen", json={"naam": "Andere " + code}).json()
    ander = next(x["id"] for x in d["groepen"] if x["naam"] == "Andere " + code)
    r = wa["mk"].put(f"/api/sak/beheer/{p}/groepen/{ander}/whatsapp", json={"code": code})
    assert r.status_code == 409 and code in r.json()["detail"]["fout"]
    # Code weghalen: dan mag een ander hem hebben.
    assert wa["mk"].put(url, json={"code": None, "werkplek": "schoonmaak"}).json()
    assert wa["mk"].put(f"/api/sak/beheer/{p}/groepen/{ander}/whatsapp", json={"code": code}).status_code == 200
    assert wa["jan"].put(url, json={"code": "ABCD"}).status_code == 403


def test_aanmelden_met_code_zet_naam_en_nummer_in_de_groep_en_taken_lopen(wa):
    mk, p, code = wa["mk"], _project(wa), _code()
    gid, _ = _groep(wa, "Schoonmakers " + code, code)
    team = "team:" + gid
    fatima, piet = _nummer(), _nummer()
    _webhook(mk.app, _bericht(fatima, f"{code} Fatima de Wit", naam="Fatty"))     # eigen naam wint van het profiel
    _webhook(mk.app, _bericht(piet, f"#{code.lower()}", naam="Piet Poets"))       # alleen de code: de profielnaam
    _post_ronde()
    d = _contacten(wa)
    leden = {c["naam"]: c for c in d["contacten"] if c["team"] == team}
    assert set(leden) == {"Fatima de Wit", "Piet Poets"}
    f = leden["Fatima de Wit"]
    assert (f["groep"], f["groepNaam"], f["toestemming"]["hoe"], f["telefoon"]) == (
        "schoonmaak", "Schoonmakers " + code, "code", "…" + fatima[-4:])
    assert any(g["id"] == team for g in d["groepen"])
    welkom = _uit_naar(fatima)[-1]["text"]["body"]
    assert welkom.startswith("Welkom Fatima de Wit!") and "Schoonmakers " + code in welkom and "STOP" in welkom
    assert "112" not in welkom                                       # besluit 32
    # Het gesprek is personeel, zonder ontvangstbevestiging, en hoort bij het contact.
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": p}).json()["gesprekken"]
              if g["telefoon"] == "…" + fatima[-4:])
    g = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()
    assert g["soort"] == "personeel" and g["contact"]["groepNaam"] == "Schoonmakers " + code
    assert [b["automatisch"] for b in g["berichten"] if b["richting"] == "uit"] == ["aangemeld"]
    # Beheer telt ze.
    bg = next(x for x in mk.get(f"/api/sak/beheer/{p}").json()["groepen"] if x["id"] == gid)
    assert bg["whatsapp"] == 2

    # Een taak aan de hele groep, en het antwoord in WhatsApp zet de stand.
    _sjablonen("sak_bericht", "sak_taak")
    mid = str(uuid.uuid4())
    r = mk.post("/api/sak/whatsapp/taken", json={"id": mid, "project": p, "titel": "Glas bij de bar", "groepen": [team]})
    assert r.status_code == 200, r.text
    assert sorted(t["wie"] for t in r.json()["taken"]) == ["Fatima de Wit", "Piet Poets"]
    log = next(x for x in mk.get(f"/api/sak/meldingen/{mid}").json()["logboek"] if x["actie"] == "whatsapp_taak.uitgezet")
    assert log["details"]["groepen"] == ["Schoonmakers " + code]
    _post_ronde()
    i = _uit_naar(fatima)[-1]["interactive"]               # ze schreef net: venster open, echte knoppen
    _webhook(mk.app, {"contacts": [{"profile": {"name": "Fatty"}, "wa_id": fatima}], "messages": [{
        "from": fatima, "id": f"wamid.{uuid.uuid4().hex}", "type": "interactive",
        "interactive": {"type": "button_reply", "button_reply": {"id": i["action"]["buttons"][0]["reply"]["id"], "title": "Ik pak het op"}}}]})
    _webhook(mk.app, _bericht(piet, "klaar"))
    stand = {t["wie"]: (t["status"], t["groepNaam"]) for t in mk.get(f"/api/sak/meldingen/{mid}").json()["whatsappTaken"]}
    assert stand == {"Fatima de Wit": ("Opgepakt", "Schoonmakers " + code), "Piet Poets": ("Afgerond", "Schoonmakers " + code)}
    # Ook "aan iedereen van Schoonmaak" (de werkplek) bereikt ze.
    r = mk.post("/api/sak/whatsapp/informatie", json={"id": str(uuid.uuid4()), "project": p, "tekst": "Pauze om 23:00",
                                                     "groepen": ["schoonmaak"]})
    assert {"Fatima de Wit", "Piet Poets"} <= {x["naam"] for x in r.json()["ontvangers"]}


def test_code_opnieuw_stop_en_gewone_berichten(wa):
    mk, p, code = wa["mk"], _project(wa), _code()
    gid, _ = _groep(wa, "Site crew " + code, code, werkplek="sitecrew")
    nr = _nummer()
    _webhook(mk.app, _bericht(nr, code, naam="Sam"))
    _post_ronde()
    _webhook(mk.app, _bericht(nr, code, naam="Sam"))         # nog een keer: niet dubbel
    _post_ronde()
    assert _uit_naar(nr)[-1]["text"]["body"].startswith("Je staat al in Site crew " + code)
    assert [c["naam"] for c in _contacten(wa)["contacten"] if c["team"] == "team:" + gid] == ["Sam"]
    # STOP: afgemeld; de code opnieuw = weer aangemeld (dat is opnieuw toestemming).
    _webhook(mk.app, _bericht(nr, "STOP"))
    assert next(c for c in _contacten(wa)["contacten"] if c["telefoon"] == "…" + nr[-4:])["afgemeld"]
    _webhook(mk.app, _bericht(nr, f"{code} Sam Sitecrew"))
    c = next(c for c in _contacten(wa)["contacten"] if c["telefoon"] == "…" + nr[-4:])
    assert c["afgemeld"] is None and c["naam"] == "Sam Sitecrew"

    # Geen code, een onbekende code, of een melding die toevallig met de code begint: een gewoon gesprek.
    vreemd = _nummer()
    _webhook(mk.app, _bericht(vreemd, f"{code} bij de bar gaat het mis, er zijn 3 mensen aan het vechten"))
    _webhook(mk.app, _bericht(_nummer(), "ZZZZ9999"))
    assert all(c["telefoon"] != "…" + vreemd[-4:] for c in _contacten(wa)["contacten"])
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": p}).json()["gesprekken"]
              if g["telefoon"] == "…" + vreemd[-4:])
    assert gs["soort"] is None

    # Groep opgeheven: de code werkt niet meer.
    mk.delete(f"/api/sak/beheer/{p}/groepen/{gid}")
    nieuw = _nummer()
    _webhook(mk.app, _bericht(nieuw, code))
    assert all(c["telefoon"] != "…" + nieuw[-4:] for c in _contacten(wa)["contacten"])


def test_code_werkt_ook_zonder_gekoppeld_evenement_en_in_een_ander_evenement(wa):
    """Het nummer staat op geen evenement (niet bemand), maar de code wijst er een aan."""
    mk, bh, p, code = wa["mk"], wa["bh"], _project(wa), _code()
    _groep(wa, "Kassa " + code, code, werkplek="kassa")
    assert bh.put("/api/sak/whatsapp", json={"project": None}).status_code == 200
    try:
        nr = _nummer()
        _webhook(mk.app, _bericht(nr, code, naam="Kim"))
        c = next(c for c in _contacten(wa)["contacten"] if c["telefoon"] == "…" + nr[-4:])
        assert (c["naam"], c["groep"]) == ("Kim", "kassa")
    finally:
        bh.put("/api/sak/whatsapp", json={"project": p})


def test_meldkamer_zet_een_contact_zelf_in_een_groep(wa):
    code = _code()
    gid, _ = _groep(wa, "Stroom " + code, code, werkplek="stroom")
    r = wa["mk"].post("/api/sak/whatsapp/contacten", json={"id": str(uuid.uuid4()), "project": _project(wa), "naam": "Stef",
                                                            "telefoon": "06" + _nummer()[4:], "groep": "team:" + gid, "toestemming": True})
    assert r.status_code == 200, r.text
    c = next(c for c in r.json()["contacten"] if c["naam"] == "Stef")
    assert (c["team"], c["groep"], c["groepNaam"]) == ("team:" + gid, "stroom", "Stroom " + code)
    assert wa["mk"].post("/api/sak/whatsapp/contacten", json={"id": str(uuid.uuid4()), "project": _project(wa), "naam": "X",
                                                              "telefoon": "06" + _nummer()[4:], "groep": "team:" + str(uuid.uuid4()),
                                                              "toestemming": True}).status_code == 422
