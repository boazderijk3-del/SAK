"""Pushmeldingen op de telefoon (pilot, 09-12-2026)."""
import os
import uuid

import pytest

from test_opdrachten import opzet, _project, uitzetten  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture
def opnemer(monkeypatch):
    from sak_api import push
    gestuurd: list = []
    antwoord = {"status": 201}

    def neem_op(abo, data, ttl):
        gestuurd.append((abo["endpoint"], data, ttl))
        return antwoord["status"]
    monkeypatch.setattr(push, "verzender", neem_op)
    return gestuurd, antwoord


def _abonneer(client, naam):
    ep = f"https://fcm.googleapis.com/fcm/send/{naam}-{uuid.uuid4().hex[:8]}"
    r = client.post("/api/mobiel/push", json={"endpoint": ep, "p256dh": "B" + "x" * 86, "auth": "a" * 22})
    assert r.status_code == 200, r.text
    return ep


def test_sleutel_is_een_vapid_publieke_sleutel(opzet):
    s = opzet["jan"].get("/api/mobiel/push/sleutel").json()["sleutel"]
    import base64
    assert len(base64.urlsafe_b64decode(s + "==")) == 65         # P-256, ongecomprimeerd
    assert opzet["jan"].get("/api/mobiel/push/sleutel").json()["sleutel"] == s   # blijft gelijk
    assert opzet["mk"].get("/api/mobiel/push/sleutel").status_code in (401, 403)


def test_nieuwe_opdracht_doorzetten_en_bericht_komen_als_push_binnen(opzet, opnemer):
    from sak_api import push
    from sak_api.db import pool
    gestuurd, antwoord = opnemer
    jan = _abonneer(opzet["jan"], "jan")
    eva = _abonneer(opzet["eva"], "eva")
    assert opzet["jan"].post("/api/mobiel/push", json={"endpoint": "http://nep", "p256dh": "x" * 20, "auth": "y" * 8}).status_code == 422

    oid, _ = uitzetten(opzet, [opzet["jan_id"]], "EHBO naar de biljartzaal")
    push.wacht()
    assert [(e, d["titel"], d["tekst"]) for e, d, _ in gestuurd] == [(jan, "Nieuwe opdracht", "EHBO naar de biljartzaal")]
    assert gestuurd[0][1]["tag"] == f"opdracht-{oid}" and "0612345678" not in str(gestuurd)

    # 180 s niets: door naar de teamleider. Die heeft (nog) geen abonnement: geen fout, niets verstuurd.
    gestuurd.clear()
    tl = _abonneer(opzet["tl"], "tl")
    with pool().connection() as con:
        con.execute("update sak.opdracht set uitgezet_op = now() - interval '200 seconds' where id = %s", (oid,))
    from sak_api.opdrachten import doorzetten
    doorzetten()
    push.wacht()
    assert [(e, d["titel"]) for e, d, _ in gestuurd] == [(tl, "Niet bevestigd: naar jou doorgezet")]

    # Bericht aan een persoon; de afzender krijgt zijn eigen bericht niet.
    gestuurd.clear()
    pid = _project(opzet)
    r = opzet["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "persoon",
                                                    "aanId": opzet["eva_id"], "tekst": "Kom even naar de bar"})
    assert r.status_code == 200, r.text
    push.wacht()
    assert [(e, d["tekst"], d["soort"]) for e, d, _ in gestuurd] == [(eva, "Kom even naar de bar", "bericht")]

    # Bericht aan iedereen: alle actieven met een abonnement.
    gestuurd.clear()
    opzet["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "iedereen", "tekst": "Sluiting om 4 uur"})
    push.wacht()
    assert sorted(e for e, _, _ in gestuurd) == sorted([jan, eva, tl])

    # De pushdienst kent het toestel niet meer: abonnement weg.
    gestuurd.clear()
    antwoord["status"] = 410
    uitzetten(opzet, [opzet["eva_id"]], "Garderobe")
    push.wacht()
    with pool().connection() as con:
        assert not con.execute("select 1 from sak.push_abonnement where endpoint = %s", (eva,)).fetchone()

    # Afmelden en ingetrokken: niets meer.
    antwoord["status"] = 201
    opzet["jan"].post("/api/mobiel/push/uit", json={"endpoint": jan})
    gestuurd.clear()
    uitzetten(opzet, [opzet["jan_id"]], "Nog een")
    push.wacht()
    assert gestuurd == []


def test_proefmelding_naar_eigen_toestel(opzet, opnemer):
    from sak_api import push
    gestuurd, _ = opnemer
    ep = _abonneer(opzet["jan"], "proef")
    assert opzet["jan"].post("/api/mobiel/push/proef").status_code == 200
    push.wacht()
    assert [(e, d["soort"]) for e, d, _ in gestuurd] == [(ep, "proef")]


def test_echte_versleuteling_en_vapid_tegen_een_nep_pushdienst(app_schoon):
    """Zonder internet: een pushdienst op localhost ontvangt de melding, en de
    telefoon (hier: onze eigen sleutel) kan hem ontsleutelen."""
    import base64
    import json as _json
    import os as _os
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    import http_ece
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

    from sak_api import push
    ontvangen = {}

    class Dienst(BaseHTTPRequestHandler):
        def do_POST(self):
            ontvangen["kop"] = {k.lower(): v for k, v in self.headers.items()}
            ontvangen["body"] = self.rfile.read(int(self.headers["Content-Length"]))
            self.send_response(201); self.end_headers()

        def log_message(self, *a):
            pass
    srv = HTTPServer(("127.0.0.1", 0), Dienst)
    threading.Thread(target=srv.handle_request, daemon=True).start()
    toestel = ec.generate_private_key(ec.SECP256R1())
    geheim = _os.urandom(16)
    b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()  # noqa: E731
    abo = {"endpoint": f"http://127.0.0.1:{srv.server_port}/push/x",
           "p256dh": b64(toestel.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)), "auth": b64(geheim)}
    assert push._echt_versturen(abo, {"titel": "Nieuwe opdracht", "tekst": "Bar"}, 60) == 201
    # RFC 8292 ("vapid t=…, k=…"); het oude "WebPush …" weigert Apple.
    assert ontvangen["kop"]["authorization"].startswith("vapid t=") and ontvangen["kop"]["content-encoding"] == "aes128gcm"
    assert ontvangen["kop"]["urgency"] == "high"
    klaar = http_ece.decrypt(ontvangen["body"], private_key=toestel, auth_secret=geheim, version="aes128gcm")
    assert _json.loads(klaar)["titel"] == "Nieuwe opdracht"


def test_rood_oranje_en_ehbo_gaan_als_push_naar_de_teamleider(opzet, opnemer):
    from sak_api import push
    gestuurd, _ = opnemer
    tl = _abonneer(opzet["tl"], "tl")
    _abonneer(opzet["eva"], "eva")
    def knop(k):
        r = opzet["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": k})
        assert r.status_code == 200, r.text
        push.wacht()
    knop("rood")
    assert len(gestuurd) == 1 and gestuurd[0][0] == tl
    d = gestuurd[0][1]
    assert d["titel"].startswith("SPOED: ") and d["soort"] == "hulp" and gestuurd[0][2] == 120
    knop("rood")                      # in paniek nog eens: dezelfde open melding, geen tweede push
    assert len(gestuurd) == 1
    knop("oranje"); knop("ehbo")
    assert [g[1]["titel"].split(":")[0] for g in gestuurd] == ["SPOED", "Assistentie", "EHBO"]
    gestuurd.clear()
    knop("groen")                     # geen haast: geen push
    r = opzet["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "sanitair", "reden": "WC"})
    push.wacht()
    assert r.status_code == 200 and gestuurd == []
    # De teamleider die zelf op rood drukt, krijgt zijn eigen melding niet.
    opzet["tl"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "rood"})
    push.wacht()
    assert gestuurd == []
