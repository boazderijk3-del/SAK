"""Gesprekken met melders (web) en WhatsApp (Boaz, 09-12-2026)."""
import hashlib
import hmac
import json
import os
import threading
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import _project, opzet  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _meld(app, **extra):
    mid = str(uuid.uuid4())
    r = TestClient(app).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": "Lastiggevallen", "plaats": "club", "locatie": "Bar", "tekst": "man blijft aanraken",
        "contact": {"anon": True}, **extra})
    assert r.status_code == 200, r.text
    return mid, r.json()


def test_melder_chat_met_de_meldkamer_zonder_namen_en_met_antwoordknoppen(opzet):
    app = opzet["mk"].app
    mid, j = _meld(app)
    sleutel = j["gesprek"]
    melder = TestClient(app)
    melder.headers["X-Gesprek"] = sleutel
    g = melder.get("/api/publiek/gesprek").json()
    assert (g["nummer"], g["open"], g["berichten"]) == (j["nummer"], True, [])
    # Zonder of met een verkeerde sleutel: niets.
    assert TestClient(app).get("/api/publiek/gesprek").status_code == 404
    assert TestClient(app).get("/api/publiek/gesprek", headers={"X-Gesprek": "fout"}).status_code == 404

    bid = str(uuid.uuid4())
    assert melder.post("/api/publiek/gesprek", json={"id": bid, "tekst": "hij staat nu bij de garderobe"}).status_code == 200
    assert melder.post("/api/publiek/gesprek", json={"id": bid, "tekst": "hij staat nu bij de garderobe"}).status_code == 200  # opnieuw: één
    d = opzet["mk"].get(f"/api/sak/meldingen/{mid}").json()
    assert d["ongelezen"] == 1 and len(d["gesprekken"]) == 1
    gs = d["gesprekken"][0]
    assert [b["tekst"] for b in gs["berichten"]] == ["hij staat nu bij de garderobe"]
    log = next(l for l in d["logboek"] if l["actie"] == "gesprek.in")
    assert log["details"]["bericht"] == bid and "tekst" not in log["details"]     # ids, geen kopie

    # De meldkamer antwoordt met een vaste tekst met knoppen; dan is het gelezen.
    snel = opzet["mk"].get("/api/sak/gesprekken", params={"project": _project(opzet)}).json()["snel"]
    assert any(s["sleutel"] == "veilig" and s["antwoorden"] for s in snel)
    r = opzet["mk"].post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "snelknop": "veilig"})
    assert r.status_code == 200 and r.json()["ongelezen"] == 0
    assert opzet["mk"].get(f"/api/sak/meldingen/{mid}").json()["ongelezen"] == 0
    g = melder.get("/api/publiek/gesprek").json()
    laatste = g["berichten"][-1]
    assert (laatste["van"], laatste["tekst"], laatste["antwoorden"]) == ("beveiliging", "Ben je nu veilig?", ["Ja, ik ben veilig", "Nee, kom naar me toe"])
    assert "Sam" not in json.dumps(g)          # de melder ziet nooit wie typt
    melder.post("/api/publiek/gesprek", json={"id": str(uuid.uuid4()), "tekst": "Nee, kom naar me toe"})
    g = melder.get("/api/publiek/gesprek").json()
    assert all(b["antwoorden"] == [] for b in g["berichten"])    # na antwoord geen knoppen meer
    # Eigen tekst; leeg niet; onbekende snelknop niet.
    assert opzet["mk"].post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": " "}).status_code == 422
    assert opzet["mk"].post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "snelknop": "x"}).status_code == 422
    # Personeel en klant kunnen hier niet bij.
    assert opzet["jan"].get(f"/api/sak/gesprekken/{gs['id']}").status_code == 403


def test_gesprek_sluit_12_uur_na_afhandelen_en_wordt_geanonimiseerd(opzet):
    from sak_api import anonimiseren
    from sak_api.db import pool
    app = opzet["mk"].app
    mid, j = _meld(app)
    melder = TestClient(app)
    melder.headers["X-Gesprek"] = j["gesprek"]
    melder.post("/api/publiek/gesprek", json={"id": str(uuid.uuid4()), "tekst": "bel me op 0612345678"})
    opzet["mk"].post(f"/api/sak/meldingen/{mid}/oplossen", json={"afloop": "afgehandeld"})
    assert melder.get("/api/publiek/gesprek").json()["open"] is True      # nog net
    with pool().connection() as con:
        con.execute("update sak.melding set opgelost = jsonb_set(opgelost, '{tijd}', to_jsonb((now() - interval '13 hours')::text)),"
                    " tijd = now() - interval '200 days' where id = %s", (mid,))
    assert melder.get("/api/publiek/gesprek").json()["open"] is False
    assert melder.post("/api/publiek/gesprek", json={"id": str(uuid.uuid4()), "tekst": "hallo?"}).status_code == 409
    anonimiseren.draai()
    assert melder.get("/api/publiek/gesprek").status_code == 404          # sleutel is weg
    gs = opzet["mk"].get(f"/api/sak/meldingen/{mid}").json()["gesprekken"][0]
    assert "0612345678" not in json.dumps(gs)


# ------------------------------------------------------------------ WhatsApp

class NepMeta(BaseHTTPRequestHandler):
    ontvangen: list = []
    code = 200
    teller = 0

    def do_POST(self):
        n = int(self.headers.get("content-length", 0))
        NepMeta.ontvangen.append({"pad": self.path, "auth": self.headers.get("authorization"), "body": json.loads(self.rfile.read(n))})
        self.send_response(NepMeta.code)
        self.send_header("content-type", "application/json")
        self.end_headers()
        NepMeta.teller += 1
        self.wfile.write(json.dumps({"messages": [{"id": f"wamid.UIT{NepMeta.teller}-{uuid.uuid4().hex[:6]}"}]}
                                    if NepMeta.code == 200 else {"error": {"message": "Invalid token"}}).encode())

    def log_message(self, *a):
        pass


@pytest.fixture
def wa(opzet, monkeypatch):
    from sak_api import whatsapp
    srv = HTTPServer(("127.0.0.1", 0), NepMeta)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    NepMeta.ontvangen = []
    NepMeta.code = 200
    for k, v in {"WHATSAPP_TOKEN": "geheim-token", "WHATSAPP_TELEFOON_ID": "1234", "WHATSAPP_APP_GEHEIM": "appgeheim",
                 "WHATSAPP_VERIFIEER": "sak-woord", "WHATSAPP_API": f"http://127.0.0.1:{srv.server_port}/v23.0"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("WHATSAPP_SJABLOON", raising=False)
    monkeypatch.setattr(whatsapp, "_achtergrond", lambda f: f())
    from test_meldkamer import ingelogd
    bh = ingelogd(opzet["mk"].app, {"sak": "beheerder"})
    assert bh.put("/api/sak/whatsapp", json={"project": _project(opzet)}).json()["aangesloten"] is True
    yield {**opzet, "bh": bh, "nummer": "31612" + uuid.uuid4().hex[:6].translate(str.maketrans("abcdef", "123456"))}
    srv.shutdown()


def _webhook(app, value, geheim="appgeheim"):
    body = json.dumps({"object": "whatsapp_business_account", "entry": [{"id": "x", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp", "metadata": {"phone_number_id": "1234"}, **value}}]}]}).encode()
    sig = "sha256=" + hmac.new(geheim.encode(), body, hashlib.sha256).hexdigest()
    return TestClient(app).post("/api/whatsapp/webhook", content=body, headers={"x-hub-signature-256": sig, "content-type": "application/json"})


def _bericht(nummer, tekst, wamid=None, naam="Lotte"):
    return {"contacts": [{"profile": {"name": naam}, "wa_id": nummer}],
            "messages": [{"from": nummer, "id": wamid or f"wamid.{uuid.uuid4().hex}", "timestamp": "1", "type": "text", "text": {"body": tekst}}]}


def test_whatsapp_uit_zonder_sleutels(opzet, monkeypatch):
    for k in ("WHATSAPP_TOKEN", "WHATSAPP_TELEFOON_ID", "WHATSAPP_APP_GEHEIM", "WHATSAPP_VERIFIEER"):
        monkeypatch.delenv(k, raising=False)
    app = opzet["mk"].app
    assert TestClient(app).get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "1"}).status_code == 404
    assert _webhook(app, _bericht("31600000000", "hoi")).status_code == 404
    assert opzet["mk"].get("/api/sak/gesprekken").json()["whatsapp"]["aangesloten"] is False


def test_whatsapp_webhook_controle_en_handtekening(wa):
    app = wa["mk"].app
    ok = TestClient(app).get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "sak-woord", "hub.challenge": "8812"})
    assert ok.status_code == 200 and ok.text == "8812"
    assert TestClient(app).get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "fout", "hub.challenge": "1"}).status_code == 404
    assert _webhook(app, _bericht(wa["nummer"], "nep"), geheim="verkeerd").status_code == 401
    assert all(g["telefoon"] != "…" + wa["nummer"][-4:] for g in wa["mk"].get("/api/sak/gesprekken").json()["gesprekken"])


def test_whatsapp_binnen_indelen_als_melding_en_antwoorden(wa):
    app, mk = wa["mk"].app, wa["mk"]
    wamid = f"wamid.{uuid.uuid4().hex}"
    assert _webhook(app, _bericht(wa["nummer"], "Er wordt gevochten bij de achteruitgang", wamid)).status_code == 200
    assert _webhook(app, _bericht(wa["nummer"], "Er wordt gevochten bij de achteruitgang", wamid)).status_code == 200  # Meta: twee keer
    _webhook(app, _bericht(wa["nummer"], "twee man, een met rode pet"))
    lijst = mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"]
    gs = next(g for g in lijst if g["telefoon"] == "…" + wa["nummer"][-4:])
    assert (gs["kanaal"], gs["soort"], gs["meldingId"], gs["ongelezen"], gs["naam"]) == ("whatsapp", None, None, 2, "Lotte")
    assert gs["venster"]["open"] is True
    assert lijst.index(gs) == 0 or all(g["soort"] is None for g in lijst[:lijst.index(gs)])   # niet-ingedeeld bovenaan

    d = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "Vechtpartij", "prioriteit": "P1",
                                                                  "locatie": "Achteruitgang"}).json()
    m = d["melding"]
    assert (m["bron"], m["type"], m["prioriteit"], m["status"]) == ("whatsapp", "Vechtpartij", "P1", "Nieuw")
    assert "rode pet" in m["tekst"] and m["contact"]["telefoon"] == "+" + wa["nummer"]
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "bericht"}).status_code == 409

    # Antwoorden met knoppen: interactief bericht naar Meta, met de sleutel.
    bid = str(uuid.uuid4())
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": bid, "snelknop": "veilig"})
    assert r.status_code == 200, r.text
    uit = NepMeta.ontvangen[-1]
    assert uit["pad"] == "/v23.0/1234/messages" and uit["auth"] == "Bearer geheim-token"
    assert uit["body"]["to"] == wa["nummer"] and uit["body"]["type"] == "interactive"
    assert [b["reply"]["title"] for b in uit["body"]["interactive"]["action"]["buttons"]] == ["Ja, ik ben veilig", "Nee, kom naar me toe"]
    b = next(x for x in r.json()["berichten"] if x["id"] == bid)
    assert b["status"] == "verstuurd"
    from sak_api.db import pool
    with pool().connection() as con:
        wid = con.execute("select extern_id from sak.gesprek_bericht where id = %s", (bid,)).fetchone()["extern_id"]
    # Meta meldt afgeleverd en gelezen (soms door elkaar): nooit terug.
    _webhook(app, {"statuses": [{"id": wid, "status": "read", "timestamp": "2", "recipient_id": wa["nummer"]}]})
    _webhook(app, {"statuses": [{"id": wid, "status": "delivered", "timestamp": "1", "recipient_id": wa["nummer"]}]})
    b = next(x for x in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"] if x["id"] == bid)
    assert b["status"] == "gelezen"
    # Het antwoord op de knop komt vanzelf binnen, bij de melding.
    _webhook(app, {"contacts": [{"profile": {"name": "Lotte"}, "wa_id": wa["nummer"]}], "messages": [{
        "from": wa["nummer"], "id": f"wamid.{uuid.uuid4().hex}", "timestamp": "3", "type": "interactive",
        "interactive": {"type": "button_reply", "button_reply": {"id": "a1", "title": "Nee, kom naar me toe"}}}]})
    d = mk.get(f"/api/sak/meldingen/{m['id']}").json()
    assert d["gesprekken"][0]["berichten"][-1]["tekst"] == "Nee, kom naar me toe" and d["ongelezen"] == 1
    assert any(l["actie"] == "gesprek.in" for l in d["logboek"])


def test_nieuw_whatsappbericht_valt_op_met_tekst_en_evenement(wa):
    """Boaz 17-12: een nieuw bericht moet opvallen. De lijst geeft per gesprek het
    laatste binnengekomen bericht (id, tekst) en het evenement, zodat de meldkamer
    kan piepen en een kaartje kan tonen, ook als een ander evenement gekozen is."""
    app, mk = wa["mk"].app, wa["mk"]
    lang = "Help " + "x" * 200
    _webhook(app, _bericht(wa["nummer"], "eerste bericht"))
    _webhook(app, _bericht(wa["nummer"], lang))
    lijst = mk.get("/api/sak/gesprekken").json()["gesprekken"]          # zonder project: alle evenementen
    gs = next(g for g in lijst if g["telefoon"] == "…" + wa["nummer"][-4:] and not g["gesloten"])
    assert gs["projectId"] == _project(wa)
    li = gs["laatsteIn"]
    assert li["tekst"].startswith("Help x") and li["tekst"].endswith("…") and len(li["tekst"]) == 141
    # Een antwoord van de meldkamer is geen nieuw binnengekomen bericht.
    mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "we komen eraan"})
    na = next(g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"] if g["id"] == gs["id"])
    assert na["laatsteIn"]["id"] == li["id"]
    _webhook(app, _bericht(wa["nummer"], "nog iets"))
    na = next(g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"] if g["id"] == gs["id"])
    assert na["laatsteIn"]["id"] != li["id"] and na["laatsteIn"]["tekst"] == "nog iets"


def test_whatsapp_na_24_uur_alleen_met_sjabloon_en_mislukken_is_zichtbaar(wa, monkeypatch):
    from sak_api.db import pool
    app, mk = wa["mk"].app, wa["mk"]
    _webhook(app, _bericht(wa["nummer"], "waar is de garderobe?"))
    gs = next(g for g in mk.get("/api/sak/gesprekken").json()["gesprekken"] if g["telefoon"] == "…" + wa["nummer"][-4:])
    mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "bericht"})
    with pool().connection() as con:
        con.execute("update sak.gesprek set laatst_in = now() - interval '25 hours' where id = %s", (gs["id"],))
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Links van de ingang"})
    assert r.status_code == 409 and "24 uur" in r.json()["detail"]["fout"]
    monkeypatch.setenv("WHATSAPP_SJABLOON", "sak_bericht")
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Links van de ingang"}).status_code == 200
    t = NepMeta.ontvangen[-1]["body"]
    assert t["type"] == "template" and t["template"]["name"] == "sak_bericht" and t["template"]["language"]["code"] == "nl"
    assert t["template"]["components"][0]["parameters"][0]["text"] == "Links van de ingang"
    # Meta weigert (sleutel verlopen): het bericht staat op mislukt, met de reden.
    NepMeta.code = 401
    bid = str(uuid.uuid4())
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": bid, "tekst": "nog een"})
    b = next(x for x in r.json()["berichten"] if x["id"] == bid)
    assert b["status"] == "mislukt" and "Invalid token" in b["fout"]
    # Sluiten; een nieuw bericht van hetzelfde nummer opent hetzelfde gesprek weer
    # (geheugen, Boaz 15-12-2026; zie test_gesprek_geheugen.py).
    mk.post(f"/api/sak/gesprekken/{gs['id']}/sluiten")
    _webhook(app, _bericht(wa["nummer"], "nog een vraag"))
    nieuw = [g for g in mk.get("/api/sak/gesprekken").json()["gesprekken"] if g["telefoon"] == "…" + wa["nummer"][-4:]]
    assert len(nieuw) == 1 and nieuw[0]["id"] == gs["id"] and nieuw[0]["gesloten"] is None


def test_whatsapp_informatie_bij_bestaande_melding_en_alleen_beheerder_koppelt(wa):
    app, mk = wa["mk"].app, wa["mk"]
    _webhook(app, _bericht(wa["nummer"], "die man van net heeft een mes"))
    gs = next(g for g in mk.get("/api/sak/gesprekken").json()["gesprekken"] if g["telefoon"] == "…" + wa["nummer"][-4:])
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "informatie"}).status_code == 422
    d = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "informatie", "melding": wa["mid"]}).json()
    assert d["melding"]["id"] == wa["mid"] and any(x["soort"] == "informatie" and x["kanaal"] == "whatsapp" for x in d["melding"]["gesprekken"])
    assert any(l["actie"] == "gesprek.gekoppeld" for l in d["melding"]["logboek"])
    assert mk.put("/api/sak/whatsapp", json={"project": None}).status_code == 403


def test_whatsapp_onveilige_situatie_krijgt_soort_en_staat_op_de_lijst(wa):
    """Boaz 15-12-2026: wie een onveilige situatie doorstuurt, staat ook op de lijst onveilige situaties."""
    app, mk = wa["mk"].app, wa["mk"]
    _webhook(app, _bericht(wa["nummer"], "De nooduitgang bij de dansvloer is op slot"))
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"]
              if g["telefoon"] == "…" + wa["nummer"][-4:])
    m = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "Onveilige situatie",
                                                                  "locatie": "Dansvloer"}).json()["melding"]
    assert m["type"] == "Onveilige situatie" and m["categorie"] == "p-Onveilige situatie"
    s = next(x for x in mk.get(f"/api/sak/onveilig/{_project(wa)}").json()["situaties"] if x["id"] == m["id"])
    assert s["gezienDoor"] == "Via WhatsApp" and wa["nummer"] not in str(s)
