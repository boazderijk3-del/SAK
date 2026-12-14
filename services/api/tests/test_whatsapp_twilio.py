"""WhatsApp via Twilio, naast Meta (Boaz, 13-12-2026). Tegen een nep-Twilio op localhost."""
import base64
import hashlib
import hmac
import json
import os
import threading
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import _project, opzet  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

TOKEN = "twilio-auth-token"
NUMMER = "14155238886"


class NepTwilio(BaseHTTPRequestHandler):
    ontvangen: list = []
    code = 201

    def do_POST(self):
        n = int(self.headers.get("content-length", 0))
        NepTwilio.ontvangen.append({"pad": self.path, "auth": self.headers.get("authorization"),
                                    "type": self.headers.get("content-type"),
                                    "body": dict(urllib.parse.parse_qsl(self.rfile.read(n).decode()))})
        self.send_response(NepTwilio.code)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"sid": f"SM{uuid.uuid4().hex}", "status": "queued"} if NepTwilio.code == 201
                                    else {"code": 20003, "message": "Authenticate"}).encode())

    def log_message(self, *a):
        pass


@pytest.fixture
def tw(opzet, monkeypatch):
    from sak_api import whatsapp
    srv = HTTPServer(("127.0.0.1", 0), NepTwilio)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    NepTwilio.ontvangen, NepTwilio.code = [], 201
    for k in ("WHATSAPP_TOKEN", "WHATSAPP_TELEFOON_ID", "WHATSAPP_APP_GEHEIM", "WHATSAPP_VERIFIEER", "WHATSAPP_SJABLOON"):
        monkeypatch.delenv(k, raising=False)
    for k, v in {"WHATSAPP_AANBIEDER": "twilio", "TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": TOKEN,
                 "TWILIO_WHATSAPP_NUMMER": "+1 415 523 8886", "TWILIO_API": f"http://127.0.0.1:{srv.server_port}"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(whatsapp, "_achtergrond", lambda f: f())
    from test_meldkamer import ingelogd
    bh = ingelogd(opzet["mk"].app, {"sak": "beheerder"})
    st = bh.put("/api/sak/whatsapp", json={"project": _project(opzet)}).json()
    assert (st["aangesloten"], st["aanbieder"]) == (True, "twilio")
    yield {**opzet, "nummer": "31612" + uuid.uuid4().hex[:6].translate(str.maketrans("abcdef", "123456"))}
    srv.shutdown()


def _post(app, velden: dict, token=TOKEN, url="https://sak.example/api/whatsapp/twilio"):
    """Zoals Twilio: formulier, handtekening over de publieke https-URL (achter de proxy van Render)."""
    tekst = url + "".join(k + v for k, v in sorted(velden.items()))
    sig = base64.b64encode(hmac.new(token.encode(), tekst.encode(), hashlib.sha1).digest()).decode()
    return TestClient(app).post("/api/whatsapp/twilio", data=velden, headers={
        "x-twilio-signature": sig, "x-forwarded-proto": "https", "host": "sak.example"})


def _bericht(nummer, tekst, sid=None, naar=NUMMER):
    return {"From": f"whatsapp:+{nummer}", "To": f"whatsapp:+{naar}", "Body": tekst, "ProfileName": "Lotte",
            "WaId": nummer, "NumMedia": "0", "SmsStatus": "received", "MessageSid": sid or f"SM{uuid.uuid4().hex}",
            "AccountSid": "AC123"}


def _gesprek(mk, nummer):
    return next(g for g in mk.get("/api/sak/gesprekken").json()["gesprekken"] if g["telefoon"] == "…" + nummer[-4:])


def test_twilio_handtekening_en_meta_staat_dan_uit(tw):
    app = tw["mk"].app
    assert _post(app, _bericht(tw["nummer"], "nep"), token="verkeerd").status_code == 401
    # Handtekening over http in plaats van https (wat de server zelf ziet) is ook fout: we rekenen met de publieke URL.
    assert _post(app, _bericht(tw["nummer"], "nep"), url="http://sak.example/api/whatsapp/twilio").status_code == 401
    assert all(g["telefoon"] != "…" + tw["nummer"][-4:] for g in tw["mk"].get("/api/sak/gesprekken").json()["gesprekken"])
    # De Meta-webhook doet niets zolang Twilio gekozen is.
    assert TestClient(app).get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "1"}).status_code == 404
    # Een bericht voor een ander Twilio-nummer op hetzelfde account komt niet binnen.
    assert _post(app, _bericht(tw["nummer"], "voor een ander", naar="31201234567")).status_code == 200
    assert all(g["telefoon"] != "…" + tw["nummer"][-4:] for g in tw["mk"].get("/api/sak/gesprekken").json()["gesprekken"])


def test_twilio_binnen_melding_antwoorden_met_genummerde_knoppen_en_status(tw):
    app, mk = tw["mk"].app, tw["mk"]
    sid = f"SM{uuid.uuid4().hex}"
    r = _post(app, _bericht(tw["nummer"], "Er wordt gevochten bij de achteruitgang", sid))
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/xml") and "<Response>" in r.text
    _post(app, _bericht(tw["nummer"], "Er wordt gevochten bij de achteruitgang", sid))     # Twilio probeert opnieuw
    gs = _gesprek(mk, tw["nummer"])
    assert (gs["kanaal"], gs["ongelezen"], gs["naam"]) == ("whatsapp", 1, "Lotte")
    m = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "Vechtpartij", "prioriteit": "P1",
                                                                  "locatie": "Achteruitgang"}).json()["melding"]
    assert m["bron"] == "whatsapp" and m["contact"]["telefoon"] == "+" + tw["nummer"]

    bid = str(uuid.uuid4())
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": bid, "snelknop": "veilig"})
    assert r.status_code == 200, r.text
    uit = NepTwilio.ontvangen[-1]
    assert uit["pad"] == "/2010-04-01/Accounts/AC123/Messages.json"
    assert uit["auth"] == "Basic " + base64.b64encode(f"AC123:{TOKEN}".encode()).decode()
    assert uit["type"] == "application/x-www-form-urlencoded"
    assert uit["body"]["From"] == f"whatsapp:+{NUMMER}" and uit["body"]["To"] == f"whatsapp:+{tw['nummer']}"
    assert uit["body"]["Body"].startswith("Ben je nu veilig?") and "1. Ja, ik ben veilig\n2. Nee, kom naar me toe" in uit["body"]["Body"]
    assert next(x for x in r.json()["berichten"] if x["id"] == bid)["status"] == "verstuurd"

    from sak_api.db import pool
    with pool().connection() as con:
        msid = con.execute("select extern_id from sak.gesprek_bericht where id = %s", (bid,)).fetchone()["extern_id"]
    assert msid.startswith("SM")
    # Twilio meldt de status op dezelfde URL; "delivered" na "read" zet niet terug.
    _post(app, {"MessageSid": msid, "MessageStatus": "read", "To": f"whatsapp:+{tw['nummer']}", "From": f"whatsapp:+{NUMMER}"})
    _post(app, {"MessageSid": msid, "MessageStatus": "delivered", "To": f"whatsapp:+{tw['nummer']}", "From": f"whatsapp:+{NUMMER}"})
    assert next(x for x in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"] if x["id"] == bid)["status"] == "gelezen"

    # "2" terug = het tweede antwoord, en het komt bij de melding.
    _post(app, _bericht(tw["nummer"], "2"))
    d = mk.get(f"/api/sak/meldingen/{m['id']}").json()
    assert d["gesprekken"][0]["berichten"][-1]["tekst"] == "Nee, kom naar me toe"
    assert any(l["actie"] == "gesprek.in" for l in d["logboek"])
    # Een cijfer zonder lijstje ervoor blijft gewoon een cijfer.
    mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Hoeveel mensen?"})
    _post(app, _bericht(tw["nummer"], "3"))
    assert mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"][-1]["tekst"] == "3"


def test_twilio_foto_locatie_sjabloon_en_mislukken(tw, monkeypatch):
    from sak_api.db import pool
    app, mk = tw["mk"].app, tw["mk"]
    _post(app, _bericht(tw["nummer"], "") | {"NumMedia": "1", "MediaContentType0": "image/jpeg", "MediaUrl0": "https://x/y"})
    _post(app, _bericht(tw["nummer"], "") | {"Latitude": "52.16", "Longitude": "4.49", "Address": "Breestraat 50"})
    gs = _gesprek(mk, tw["nummer"])
    teksten = [b["tekst"] for b in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"] if b["richting"] == "in"]
    assert teksten[0].startswith("[Foto ontvangen") and teksten[1] == "Locatie gedeeld: 52.16, 4.49 (Breestraat 50)"

    mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "bericht"})
    with pool().connection() as con:
        con.execute("update sak.gesprek set laatst_in = now() - interval '25 hours' where id = %s", (gs["id"],))
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Links"}).status_code == 409
    monkeypatch.setenv("WHATSAPP_SJABLOON", "HXabc123")
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Links van de ingang"}).status_code == 200
    b = NepTwilio.ontvangen[-1]["body"]
    assert b["ContentSid"] == "HXabc123" and json.loads(b["ContentVariables"]) == {"1": "Links van de ingang"} and "Body" not in b

    # Twilio weigert (verkeerde sleutel): zichtbaar als mislukt, met de reden.
    NepTwilio.code = 401
    bid = str(uuid.uuid4())
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": bid, "tekst": "nog een"})
    x = next(x for x in r.json()["berichten"] if x["id"] == bid)
    assert x["status"] == "mislukt" and "Authenticate" in x["fout"]
    # Afgeleverd mislukt later (undelivered): ook zichtbaar.
    NepTwilio.code = 201
    bid = str(uuid.uuid4())
    mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": bid, "tekst": "en nog een"})
    with pool().connection() as con:
        msid = con.execute("select extern_id from sak.gesprek_bericht where id = %s", (bid,)).fetchone()["extern_id"]
    _post(app, {"MessageSid": msid, "MessageStatus": "undelivered", "ErrorCode": "63016",
                "To": f"whatsapp:+{tw['nummer']}", "From": f"whatsapp:+{NUMMER}"})
    x = next(x for x in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"] if x["id"] == bid)
    assert x["status"] == "mislukt" and x["fout"].startswith("63016")


def test_automatische_update_gaat_ook_via_twilio(tw):
    """De melder hoort vanzelf wat er gebeurt (melder.py), ook als Twilio de aansluiting is."""
    from sak_api import melder, whatsapp
    app, mk = tw["mk"].app, tw["mk"]
    _post(app, _bericht(tw["nummer"], "iemand ligt op de grond bij de wc"))
    gs = _gesprek(mk, tw["nummer"])
    mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "EHBO", "prioriteit": "P1", "locatie": "WC"})
    voor = len(NepTwilio.ontvangen)
    melder.volg()
    whatsapp.bezorg()
    # Alleen dit nummer: de postbode kan ook nog een ontvangstbevestiging van een eerdere test meenemen.
    nieuw = [n for n in NepTwilio.ontvangen[voor:] if n["body"]["To"] == f"whatsapp:+{tw['nummer']}"]
    assert nieuw and all(n["body"]["Body"] for n in nieuw)
