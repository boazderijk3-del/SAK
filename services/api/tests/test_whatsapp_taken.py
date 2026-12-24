"""WhatsApp vanuit de meldkamer (Boaz, 14-12-2026): gesprek starten, automatische
berichten, contacten met toestemming, en taken met afvinkknoppen."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_gesprek import NepMeta, _bericht, _webhook, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet, uitzetten  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _post_ronde():
    from sak_api import whatsapp
    whatsapp.bezorg()


def _uit_naar(nummer):
    return [o["body"] for o in NepMeta.ontvangen if o["body"].get("to") == nummer]


def _nummer():
    return "31687" + uuid.uuid4().hex[:6].translate(str.maketrans("abcdef", "123456"))


def _sjablonen(*namen):
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("delete from sak.whatsapp_sjabloon")
        for n in namen:
            con.execute("insert into sak.whatsapp_sjabloon (naam, status) values (%s, 'APPROVED')", (n,))


@pytest.fixture(autouse=True)
def _geen_sjablonen():
    if os.environ.get("DATABASE_URL"):     # elke test een eigen lijst contacten (gedeelde database)
        from sak_api.db import pool
        try:
            with pool().connection() as con:
                con.execute("update sak.whatsapp_contact set afgemeld = now() where afgemeld is null")
        except Exception:
            pass            # nog niet gemigreerd: de eerste test
    yield
    if os.environ.get("DATABASE_URL"):
        _sjablonen()
        from sak_api.db import pool
        with pool().connection() as con:     # niets laten klaarstaan voor een volgende test (bv. via Twilio)
            con.execute("update sak.gesprek_bericht set status = 'mislukt', fout = 'test opgeruimd', payload = null"
                        " where status in ('wacht', 'bezig')")


def _contact(o, naam, groep, telefoon=None, toestemming=True):
    tel = telefoon or ("06" + _nummer()[4:])
    r = o["mk"].post("/api/sak/whatsapp/contacten", json={"id": str(uuid.uuid4()), "project": _project(o), "naam": naam,
                                                          "telefoon": tel, "groep": groep, "toestemming": toestemming})
    return r, ("31" + tel[1:] if tel.startswith("0") else tel)


def test_gesprek_starten_vraagt_een_sjabloon_en_hergebruikt_het_open_gesprek(wa):
    mk, p, nr = wa["mk"], _project(wa), _nummer()
    body = {"id": str(uuid.uuid4()), "project": p, "telefoon": "+" + nr, "naam": "Kees", "tekst": "Kun je\nbellen?"}
    # Nog geen goedgekeurd sjabloon: weigeren, en er blijft geen leeg gesprek achter.
    r = mk.post("/api/sak/gesprekken", json=body)
    assert r.status_code == 409 and "sjabloon" in r.json()["detail"]["fout"]
    assert all(g["telefoon"] != "…" + nr[-4:] for g in mk.get("/api/sak/gesprekken", params={"project": p}).json()["gesprekken"])
    assert mk.post("/api/sak/gesprekken", json=body | {"telefoon": "12"}).status_code == 422

    _sjablonen("sak_bericht")
    r = mk.post("/api/sak/gesprekken", json=body)
    assert r.status_code == 200, r.text
    g = r.json()
    assert (g["soort"], g["naam"], g["berichten"][0]["tekst"]) == ("bericht", "Kees", "Kun je\nbellen?")
    assert mk.post("/api/sak/gesprekken", json=body).json()["id"] == g["id"]        # opnieuw versturen: één bericht
    t = _uit_naar(nr)[-1]["template"]
    assert t["name"] == "sak_bericht" and t["components"][0]["parameters"][0]["text"] == "Kun je / bellen?"   # Meta: geen regeleinden
    # Hetzelfde nummer nog eens: hetzelfde gesprek.
    g2 = mk.post("/api/sak/gesprekken", json=body | {"id": str(uuid.uuid4()), "tekst": "Nog iets"}).json()
    assert g2["id"] == g["id"] and len(g2["berichten"]) == 2
    # Antwoordt hij, dan opent het venster: vrije tekst, geen sjabloon meer, en geen ontvangstbevestiging (bestaand gesprek).
    _webhook(mk.app, _bericht(nr, "ja hoor"))
    mk.post(f"/api/sak/gesprekken/{g['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Top"})
    assert _uit_naar(nr)[-1]["type"] == "text"
    assert [b["automatisch"] for b in mk.get(f"/api/sak/gesprekken/{g['id']}").json()["berichten"]] == [None] * 4


def test_melder_van_een_melding_appen(wa):
    mk = wa["mk"]
    _sjablonen("sak_bericht")
    r = mk.post("/api/sak/gesprekken", json={"id": str(uuid.uuid4()), "project": _project(wa), "melding": wa["mid"],
                                            "tekst": "Hier de beveiliging. Waar sta je nu?"})
    assert r.status_code == 200, r.text
    assert (r.json()["soort"], r.json()["meldingId"]) == ("melding", wa["mid"])
    assert _uit_naar("31612345678")[-1]["template"]["name"] == "sak_bericht"
    d = mk.get(f"/api/sak/meldingen/{wa['mid']}").json()
    assert any(l["actie"] == "gesprek.gestart" for l in d["logboek"])
    assert any(g["kanaal"] == "whatsapp" for g in d["gesprekken"])


def test_ontvangstbevestiging_aan_en_uit(wa):
    mk, bh = wa["mk"], wa["bh"]
    nr = _nummer()
    def auto(nr):
        gs = [g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"] if g["telefoon"] == "…" + nr[-4:]]
        return [b for b in mk.get(f"/api/sak/gesprekken/{gs[0]['id']}").json()["berichten"] if b["richting"] == "uit"]
    _webhook(mk.app, _bericht(nr, "Hoi, waar is de garderobe?"))
    _post_ronde()
    a = auto(nr)
    assert [(b["automatisch"], b["status"]) for b in a] == [("ontvangen", "verstuurd")] and a[0]["tekst"].startswith("Dank je voor je bericht")
    _webhook(mk.app, _bericht(nr, "en nog een vraag"))
    _post_ronde()
    assert len(auto(nr)) == 1                            # alleen bij een nieuw gesprek
    st = bh.put("/api/sak/whatsapp/bevestiging", json={"aan": False, "tekst": "x"}).json()
    assert st["bevestiging"] is False
    assert mk.put("/api/sak/whatsapp/bevestiging", json={"aan": True, "tekst": "x"}).status_code == 403   # alleen beheerder
    nr2 = _nummer()
    _webhook(mk.app, _bericht(nr2, "hallo"))
    _post_ronde()
    assert auto(nr2) == []
    from sak_api.whatsapp import BEVESTIGING
    bh.put("/api/sak/whatsapp/bevestiging", json={"aan": True, "tekst": BEVESTIGING})


def test_contacten_alleen_met_toestemming_en_een_geldig_nummer(wa):
    r, _ = _contact(wa, "Piet Poets", "schoonmaak", toestemming=False)
    assert r.status_code == 422
    assert _contact(wa, "Piet Poets", "bestaat-niet")[0].status_code == 422
    assert _contact(wa, "Piet Poets", "schoonmaak", telefoon="0612")[0].status_code == 422
    r, nr = _contact(wa, "Piet Poets", "schoonmaak", telefoon="06-1234 5670")
    assert r.status_code == 200
    c = next(x for x in r.json()["contacten"] if x["naam"] == "Piet Poets")
    assert (c["telefoon"], c["groepNaam"], c["toestemming"]["hoe"]) == ("…5670", "Schoonmaak", "meldkamer")
    assert "0612345670" not in r.text and "31612345670" not in r.text      # het hele nummer niet op het scherm
    assert {"organisatie", "schoonmaak", "extern"} <= {g["id"] for g in r.json()["groepen"]}
    assert wa["jan"].get("/api/sak/whatsapp/contacten", params={"project": _project(wa)}).status_code == 403


def test_taak_aan_een_groep_met_knoppen_afvinken_in_whatsapp(wa):
    mk, p = wa["mk"], _project(wa)
    _, piet = _contact(wa, "Piet Poets", "schoonmaak")
    _, ria = _contact(wa, "Ria Rein", "schoonmaak")
    _, org = _contact(wa, "Olga Organisatie", "organisatie")
    # Geen sjabloon en niemand schreef de laatste 24 uur: de taak staat er wel, met de reden.
    r = mk.post("/api/sak/whatsapp/taken", json={"id": str(uuid.uuid4()), "project": p, "titel": "Kotsen bij toilet hal 2",
                                                 "locatie": "Hal 2", "groepen": ["schoonmaak"]})
    assert r.status_code == 200, r.text
    taken = r.json()["taken"]
    assert sorted(t["wie"] for t in taken) == ["Piet Poets", "Ria Rein"]          # organisatie niet
    assert {t["bericht"] for t in taken} == {"mislukt"} and "sjabloon" in taken[0]["fout"]

    _sjablonen("sak_bericht", "sak_taak")
    mid = str(uuid.uuid4())
    r = mk.post("/api/sak/whatsapp/taken", json={"id": mid, "project": p, "titel": "Glas opruimen",
                                                 "groepen": ["schoonmaak"]})
    assert r.json()["meldingId"] == mid
    _post_ronde()
    t = _uit_naar(piet)[-1]["template"]
    assert t["name"] == "sak_taak"
    assert [x["text"] for x in t["components"][0]["parameters"]] == ["Glas opruimen", "niet opgegeven"]
    payloads = [b["parameters"][0]["payload"] for b in t["components"][1:]]
    assert [x.split(":")[2] for x in payloads] == ["op", "klaar", "niet"]
    d = mk.get(f"/api/sak/meldingen/{mid}").json()
    assert (d["type"], d["status"], d["kanaal"]) == ("Taak", "In behandeling", "whatsapp")
    assert next(l for l in d["logboek"] if l["actie"] == "whatsapp_taak.uitgezet")["details"]["aan"] == ["Piet Poets", "Ria Rein"]

    # Piet tikt "Ik pak het op" (antwoord op het sjabloon), daarna typt hij "klaar".
    _webhook(mk.app, {"contacts": [{"profile": {"name": "Piet"}, "wa_id": piet}], "messages": [{
        "from": piet, "id": f"wamid.{uuid.uuid4().hex}", "type": "button", "button": {"payload": payloads[0], "text": "Ik pak het op"}}]})
    stand = {t["wie"]: t["status"] for t in mk.get(f"/api/sak/meldingen/{mid}").json()["whatsappTaken"]}
    assert stand == {"Piet Poets": "Opgepakt", "Ria Rein": "Verstuurd"}
    _webhook(mk.app, _bericht(piet, "Klaar!"))
    _post_ronde()
    stand = {t["wie"]: t["status"] for t in mk.get(f"/api/sak/meldingen/{mid}").json()["whatsappTaken"]}
    assert stand["Piet Poets"] == "Afgerond"
    teksten = [u.get("text", {}).get("body", "") for u in _uit_naar(piet)]
    assert any(x.startswith("Genoteerd: jij pakt") for x in teksten) and any("is klaar" for x in teksten)
    # Nu staat het venster open: een volgende taak komt met echte knoppen.
    mk.post("/api/sak/whatsapp/taken", json={"id": str(uuid.uuid4()), "project": p, "titel": "Prullenbak legen",
                                             "contacten": [next(c["id"] for c in mk.get("/api/sak/whatsapp/contacten", params={"project": p}).json()["contacten"] if c["naam"] == "Piet Poets")]})
    _post_ronde()
    i = _uit_naar(piet)[-1]["interactive"]
    assert [b["reply"]["title"] for b in i["action"]["buttons"]] == ["Ik pak het op", "Klaar", "Lukt niet"]
    _webhook(mk.app, {"contacts": [{"profile": {"name": "Piet"}, "wa_id": piet}], "messages": [{
        "from": piet, "id": f"wamid.{uuid.uuid4().hex}", "type": "interactive",
        "interactive": {"type": "button_reply", "button_reply": {"id": i["action"]["buttons"][2]["reply"]["id"], "title": "Lukt niet"}}}]})
    open_ = mk.get("/api/sak/whatsapp/taken", params={"project": p}).json()["taken"]
    assert next(t for t in open_ if t["titel"] == "Prullenbak legen")["status"] == "Lukt niet"
    # Gesprek met een contact: geen ontvangstbevestiging, niet in te delen, met zijn taken.
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": p}).json()["gesprekken"] if g["telefoon"] == "…" + piet[-4:])
    g = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()
    assert g["soort"] == "personeel" and g["contact"]["groepNaam"] == "Schoonmaak" and len(g["taken"]) == 3
    assert not any((b["automatisch"] or "") == "ontvangen" for b in g["berichten"])

    # Intrekken: Ria krijgt bericht, en "klaar" daarna verandert niets.
    ria_taak = next(t for t in mk.get(f"/api/sak/meldingen/{mid}").json()["whatsappTaken"] if t["wie"] == "Ria Rein")
    assert mk.post(f"/api/sak/whatsapp/taken/{ria_taak['id']}/intrekken").status_code == 200
    assert mk.post(f"/api/sak/whatsapp/taken/{ria_taak['id']}/intrekken").status_code == 409
    _post_ronde()
    assert "ingetrokken" in _uit_naar(ria)[-1]["template"]["components"][0]["parameters"][0]["text"]


def test_stop_meldt_af_en_dan_geen_taken_meer(wa):
    mk, p = wa["mk"], _project(wa)
    _, nr = _contact(wa, "Stan Stroom", "stroom")
    _webhook(mk.app, _bericht(nr, "STOP"))
    c = next(c for c in mk.get("/api/sak/whatsapp/contacten", params={"project": p}).json()["contacten"] if c["naam"] == "Stan Stroom")
    assert c["afgemeld"]
    _post_ronde()
    assert "afgemeld" in _uit_naar(nr)[-1]["text"]["body"]
    r = mk.post("/api/sak/whatsapp/taken", json={"id": str(uuid.uuid4()), "project": p, "titel": "Aggregaat checken",
                                                 "contacten": [c["id"]]})
    assert r.status_code == 422


def test_medewerker_zet_whatsapp_zelf_aan_en_opdracht_loopt_mee(wa):
    mk, jan = wa["mk"], wa["jan"]
    _sjablonen("sak_bericht", "sak_taak")
    assert jan.put("/api/mobiel/whatsapp", json={"aan": True}).status_code == 422          # eerst een nummer
    nr = _nummer()
    st = jan.put("/api/mobiel/whatsapp", json={"aan": True, "telefoon": "+" + nr}).json()
    assert st == {"aan": True, "telefoon": "…" + nr[-4:], "aangesloten": True}
    c = next(c for c in mk.get("/api/sak/whatsapp/contacten", params={"project": _project(wa)}).json()["contacten"]
             if c["naam"] == "Jan Beveiliger" and c["telefoon"] == "…" + nr[-4:])
    assert (c["groep"], c["account"], c["toestemming"]["hoe"]) == ("beveiliging", True, "app")

    # Een gewone opdracht uit de meldkamer gaat nu ook via WhatsApp, en het antwoord zet de opdracht.
    oid, _ = uitzetten(wa, [wa["jan_id"]], titel="Naar de biljartzaal")
    _post_ronde()
    t = _uit_naar(nr)[-1]["template"]
    assert t["name"] == "sak_taak"
    op, klaar = (b["parameters"][0]["payload"] for b in t["components"][1:3])
    for payload, tekst in ((op, "Ik pak het op"), (klaar, "Klaar")):
        _webhook(mk.app, {"contacts": [{"profile": {"name": "Jan"}, "wa_id": nr}], "messages": [{
            "from": nr, "id": f"wamid.{uuid.uuid4().hex}", "type": "button", "button": {"payload": payload, "text": tekst}}]})
    o = next(o for o in mk.get(f"/api/sak/meldingen/{wa['mid']}").json()["opdrachten"] if o["id"] == oid)
    assert o["status"] == "Afgerond" and o["ontvangen"]["via"] == "whatsapp"
    # Uitzetten mag nooit stuk gaan op WhatsApp.
    assert jan.put("/api/mobiel/whatsapp", json={"aan": False}).json()["aan"] is False
    uitzetten(wa, [wa["jan_id"]], titel="Nog een")
    assert TestClient(mk.app).get("/api/mobiel/whatsapp").status_code == 401


def test_sjablonen_aanvragen_bij_meta(wa, monkeypatch):
    from sak_api import whatsapp_taken
    bh = wa["bh"]
    assert bh.get("/api/sak/whatsapp/sjablonen").json()["kan"] is False                 # geen WABA-id
    assert bh.post("/api/sak/whatsapp/sjablonen/aanvragen").status_code == 409
    monkeypatch.setenv("WHATSAPP_WABA_ID", "1940331944")
    bij_meta = {"sak_bericht": "APPROVED"}
    gevraagd = []

    def nep(methode, pad, data=None):
        assert pad.startswith("1940331944/message_templates")
        if methode == "GET":
            return {"data": [{"name": n, "language": "nl", "status": s} for n, s in bij_meta.items()]}
        gevraagd.append(data)
        bij_meta[data["name"]] = "PENDING"
        return {"id": "1", "status": "PENDING"}
    monkeypatch.setattr(whatsapp_taken, "_graph", nep)
    st = bh.post("/api/sak/whatsapp/sjablonen/aanvragen").json()
    assert [d["name"] for d in gevraagd] == ["sak_taak", "sak_gesprek", "sak_inzet", "sak_dienst", "sak_info", "sak_camera", "sak_status"]  # alleen wat ontbrak
    assert gevraagd[0]["category"] == "UTILITY" and gevraagd[0]["language"] == "nl"
    assert {s["naam"]: s["status"] for s in st["sjablonen"]} == {"sak_bericht": "APPROVED", "sak_taak": "PENDING",
                                                                 "sak_gesprek": "PENDING", "sak_inzet": "PENDING", "sak_dienst": "PENDING",
                                                                 "sak_info": "PENDING", "sak_camera": "PENDING", "sak_status": "PENDING"}
    body = gevraagd[0]["components"][0]["text"]
    assert not body.startswith("{{") and not body.endswith("}}")                         # Meta weigert dat
    assert wa["mk"].get("/api/sak/whatsapp/sjablonen").status_code == 403
    assert wa["mk"].get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["whatsapp"]["sjabloon"] is True
