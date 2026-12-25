"""Systeempagina: sleutels en geheimen van externe diensten (Boaz, 13-12-2026)."""
import base64
import json
import os
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

import psycopg
import pyotp
import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

HOOFD = "een-hoofdsleutel-van-minstens-tweeendertig-tekens"
TOKEN = "0123456789abcdef0123456789abcd42"
SID = "AC" + "a" * 32


def _inloggen(app, rollen):
    from sak_api import auth
    email = f"sys-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    _, uri = auth.nieuw_account("Boaz Beheer", email, "een-lang-wachtwoord", rollen)
    c = TestClient(app)
    c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "een-lang-wachtwoord"})
    totp = pyotp.TOTP(pyotp.parse_uri(uri).secret)
    assert c.post("/api/auth/code", json={"code": totp.now()}).status_code == 200
    return c, totp


@pytest.fixture
def sys(app_schoon, monkeypatch):
    from sak_api import sleutels
    monkeypatch.setenv("SAK_SLEUTEL", HOOFD)
    for v in sleutels.VELDEN:
        monkeypatch.delenv(v, raising=False)
    c, totp = _inloggen(app_schoon, {"sak": "beheerder"})
    yield {"app": app_schoon, "c": c, "totp": totp}
    # Niets achterlaten voor de WhatsApp-tests: die zetten hun sleutels in de omgeving.
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.execute("delete from sak.sleutel")
    sleutels.vergeet()
    sleutels._ontgrendeld.clear()


def _veld(o, naam):
    return next(v for d in o["diensten"] for v in d["velden"] if v["naam"] == naam)


def test_alleen_de_beheerder(sys):
    for rol in ("meldkamer", "centralist"):
        c, _ = _inloggen(sys["app"], {"sak": rol})
        assert c.get("/api/sak/systeem").status_code == 403
        assert c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN}).status_code == 403
    assert TestClient(sys["app"]).get("/api/sak/systeem").status_code == 401
    o = sys["c"].get("/api/sak/systeem").json()
    assert o["hoofdsleutel"] == "ok" and o["ontgrendeld"] == 0
    assert {d["id"] for d in o["diensten"]} >= {"twilio", "meta", "whatsapp"}


def test_opslaan_vraagt_eerst_de_code_uit_de_app(sys):
    c = sys["c"]
    r = c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN})
    assert r.status_code == 403 and r.json()["detail"]["ontgrendel"] is True
    assert c.post("/api/sak/systeem/ontgrendel", json={"code": "000000"}).status_code == 401
    assert c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()}).status_code == 200
    assert c.get("/api/sak/systeem").json()["ontgrendeld"] > 500
    assert c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN}).status_code == 200
    c.post("/api/sak/systeem/vergrendel")
    assert c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN}).status_code == 403


def test_vijf_foute_codes_blokkeren_het_account(sys):
    c = sys["c"]
    for _ in range(5):
        assert c.post("/api/sak/systeem/ontgrendel", json={"code": "000000"}).status_code == 401
    # Ook de goede code helpt nu een kwartier niet.
    r = c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    assert r.status_code == 401 and "kwartier" in r.json()["detail"]["fout"]


def test_geheim_gaat_erin_maar_nooit_meer_uit(sys):
    from sak_api import sleutels, whatsapp
    c = sys["c"]
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    r = c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": f"  {TOKEN}  "})
    assert r.status_code == 200
    assert TOKEN not in r.text and TOKEN not in c.get("/api/sak/systeem").text
    v = _veld(r.json(), "TWILIO_AUTH_TOKEN")
    assert (v["bron"], v["toon"], v["gewijzigd"]["door"]) == ("hier", "••••cd42", "Boaz Beheer")
    # In de database staat het niet leesbaar, ook niet in de auditregel.
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        rij = con.execute("select nonce, versleuteld, laatste from sak.sleutel where naam = 'TWILIO_AUTH_TOKEN'").fetchone()
        assert TOKEN.encode() not in bytes(rij[1]) and rij[2] == "cd42"
        log = con.execute("select actie, details::text from audit.log where actie like 'systeem.%' order by id").fetchall()
    assert [a for a, _ in log][-2:] == ["systeem.ontgrendeld", "systeem.sleutel_gezet"]
    assert all(TOKEN not in d for _, d in log)
    # De rest van SAK leest hem (ingekort, zonder spaties).
    assert whatsapp.instelling()["twilio_token"] == TOKEN
    # Wissen: terug naar de server.
    os.environ["TWILIO_AUTH_TOKEN"] = "van-de-server"
    try:
        v = _veld(c.delete("/api/sak/systeem/TWILIO_AUTH_TOKEN").json(), "TWILIO_AUTH_TOKEN")
        assert v["bron"] == "server" and whatsapp.instelling()["twilio_token"] == "van-de-server"
    finally:
        del os.environ["TWILIO_AUTH_TOKEN"]
        sleutels.vergeet()


def test_niet_geheim_staat_er_gewoon_en_wordt_gecontroleerd(sys):
    c = sys["c"]
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    assert c.put("/api/sak/systeem/TWILIO_ACCOUNT_SID", json={"waarde": "SK123"}).status_code == 422
    assert c.put("/api/sak/systeem/WHATSAPP_AANBIEDER", json={"waarde": "messagebird"}).status_code == 422
    assert c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": "abc\ndef0123456789"}).status_code == 422
    assert c.put("/api/sak/systeem/DATABASE_URL", json={"waarde": "postgresql://ergens"}).status_code == 404
    o = c.put("/api/sak/systeem/TWILIO_ACCOUNT_SID", json={"waarde": SID}).json()
    assert _veld(o, "TWILIO_ACCOUNT_SID")["toon"] == SID
    tw = next(d for d in o["diensten"] if d["id"] == "twilio")
    assert tw["compleet"] is False and tw["ontbreekt"] == ["Auth token", "WhatsApp-nummer"]
    assert tw["webhooks"][0]["url"].endswith("/api/whatsapp/twilio")


def test_zonder_hoofdsleutel_slaat_sak_niets_op(sys, monkeypatch):
    c = sys["c"]
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    monkeypatch.setenv("SAK_SLEUTEL", "te-kort")
    assert c.get("/api/sak/systeem").json()["hoofdsleutel"] == "te kort"
    monkeypatch.delenv("SAK_SLEUTEL")
    assert c.get("/api/sak/systeem").json()["hoofdsleutel"] == "ontbreekt"
    r = c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN})
    assert r.status_code == 409 and "SAK_SLEUTEL" in r.json()["detail"]["fout"]


def test_andere_hoofdsleutel_of_geen_database_valt_terug_op_de_server(sys, monkeypatch):
    """Live mag nooit lijden: wat niet te lezen is, komt uit de omgeving."""
    from sak_api import sleutels, whatsapp
    c = sys["c"]
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN})
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "van-de-server")
    monkeypatch.setenv("SAK_SLEUTEL", "een-andere-hoofdsleutel-ook-lang-genoeg-hoor")
    sleutels.vergeet()
    assert whatsapp.instelling()["twilio_token"] == "van-de-server"
    assert _veld(c.get("/api/sak/systeem").json(), "TWILIO_AUTH_TOKEN")["bron"] == "onleesbaar"
    # Database weg: geen storing, de omgeving.
    monkeypatch.setenv("SAK_SLEUTEL", HOOFD)
    sleutels.vergeet()
    monkeypatch.setattr(sleutels, "database_url", lambda: (_ for _ in ()).throw(RuntimeError("database weg")))
    sleutels._cache["waarden"] = {}
    assert whatsapp.instelling()["twilio_token"] == "van-de-server"


def test_een_waarde_hoort_bij_zijn_eigen_veld(sys):
    """De naam zit in de versleuteling: een rij kopiëren naar een ander veld levert niets op."""
    from sak_api import sleutels
    c = sys["c"]
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    c.put("/api/sak/systeem/WHATSAPP_TOKEN", json={"waarde": "EAA-geheime-meta-sleutel"})
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.execute("insert into sak.sleutel (naam, nonce, versleuteld, hoofdsleutel, lengte)"
                    " select 'TWILIO_AUTH_TOKEN', nonce, versleuteld, hoofdsleutel, lengte from sak.sleutel"
                    " where naam = 'WHATSAPP_TOKEN'")
    sleutels.vergeet()
    assert sleutels.waarde("TWILIO_AUTH_TOKEN") == ""
    assert sleutels.waarde("WHATSAPP_TOKEN") == "EAA-geheime-meta-sleutel"


class NepTwilio(BaseHTTPRequestHandler):
    gezien: list = []

    def do_GET(self):
        NepTwilio.gezien.append((self.path, self.headers.get("authorization")))
        goed = "Basic " + base64.b64encode(f"{SID}:{TOKEN}".encode()).decode()
        ok = self.headers.get("authorization") == goed
        self.send_response(200 if ok else 401)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"friendly_name": "SAK pilot", "status": "active"} if ok
                                    else {"code": 20003, "message": "Authenticate"}).encode())

    def log_message(self, *a):
        pass


def test_verbinding_testen_met_de_ingevulde_sleutels(sys, monkeypatch):
    srv = HTTPServer(("127.0.0.1", 0), NepTwilio)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setenv("TWILIO_API", f"http://127.0.0.1:{srv.server_port}")
    try:
        c = sys["c"]
        assert c.post("/api/sak/systeem/test/twilio").json()["ok"] is False      # nog niets ingevuld
        c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
        c.put("/api/sak/systeem/TWILIO_ACCOUNT_SID", json={"waarde": SID})
        c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": "f" * 32})
        r = c.post("/api/sak/systeem/test/twilio").json()
        assert r["ok"] is False and "Authenticate" in r["bericht"] and "f" * 32 not in r["bericht"]
        c.put("/api/sak/systeem/TWILIO_AUTH_TOKEN", json={"waarde": TOKEN})
        r = c.post("/api/sak/systeem/test/twilio").json()
        assert r == {"ok": True, "bericht": "Twilio kent dit account: SAK pilot (status active)."}
        assert NepTwilio.gezien[-1][0] == f"/2010-04-01/Accounts/{SID}.json"
        g = c.get("/api/sak/systeem").json()["geschiedenis"]
        assert g[0]["actie"] == "systeem.getest" and g[0]["ok"] is True and g[0]["door"] == "Boaz Beheer"
    finally:
        srv.shutdown()


# ---------------------------------------------------------------- AI-agent (Boaz 15-12-2026)

class _NepAI(BaseHTTPRequestHandler):
    """Een server in de OpenAI-vorm: geeft altijd hetzelfde voorstel en onthoudt wat er binnenkwam."""
    gezien: list = []

    def do_POST(self):
        lijf = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        _NepAI.gezien.append({"pad": self.path, "lijf": lijf, "sleutel": self.headers.get("Authorization")})
        props = lijf["response_format"]["json_schema"]["schema"]["properties"]
        soort = "Onwel" if "Onwel" in props["soort"]["enum"] else props["soort"]["enum"][0]
        plek = "Bar" if "Bar" in props["plek"]["enum"] else "onbekend"
        antwoord = {"indeling": "melding", "soort": soort, "plek": plek, "plek_detail": "", "prioriteit": "P1",
                    "samenvatting": "Flauwgevallen bij de bar", "ontbreekt": [], "vervolgvraag": "", "dubbel": "geen",
                    "dubbel_reden": "", "citaten": {"soort": "flauwgevallen", "plek": "bij de bar", "prioriteit": ""}}
        uit = json.dumps({"choices": [{"message": {"content": json.dumps(antwoord)}, "finish_reason": "stop"}],
                          "usage": {"prompt_tokens": 900, "completion_tokens": 120}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(uit)))
        self.end_headers()
        self.wfile.write(uit)

    def log_message(self, *a):
        pass


@pytest.fixture
def nep_ai():
    s = HTTPServer(("127.0.0.1", 0), _NepAI)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    _NepAI.gezien = []
    yield f"http://127.0.0.1:{s.server_port}/v1"
    s.shutdown()


def _zet(c, naam, waarde):
    r = c.put(f"/api/sak/systeem/{naam}", json={"waarde": waarde})
    assert r.status_code == 200, r.text
    return r.json()


def test_ai_agent_staat_op_de_systeempagina_met_een_sleutel_per_aanbieder(sys):
    o = sys["c"].get("/api/sak/systeem").json()
    ai = next(d for d in o["diensten"] if d["id"] == "ai")
    assert ai["test"] and ai["compleet"] is False
    namen = {v["naam"] for v in ai["velden"]}
    assert {"AI_AANBIEDER", "AI_MODEL", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "MISTRAL_API_KEY", "GEMINI_API_KEY",
            "AI_EIGEN_SLEUTEL", "AI_EIGEN_ADRES"} <= namen
    assert _veld(o, "AI_AANBIEDER")["keuzes"] == ["anthropic", "openai", "mistral", "google", "eigen"]
    assert _veld(o, "MISTRAL_API_KEY")["geheim"] and not _veld(o, "AI_MODEL")["geheim"]
    assert "EU" in ai["uitleg"]


def test_ai_agent_testen_vraagt_een_voorstel_voor_een_oefenbericht(sys, nep_ai):
    c = sys["c"]
    r = c.post("/api/sak/systeem/test/ai").json()
    assert r["ok"] is False and "aanbieder" in r["bericht"]
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    assert c.put("/api/sak/systeem/AI_AANBIEDER", json={"waarde": "chatgpt"}).status_code == 422
    assert c.put("/api/sak/systeem/AI_EIGEN_ADRES", json={"waarde": "ftp://x"}).status_code == 422
    _zet(c, "AI_AANBIEDER", "eigen")
    _zet(c, "AI_MODEL", "testmodel")
    _zet(c, "AI_EIGEN_ADRES", nep_ai)
    _zet(c, "AI_EIGEN_SLEUTEL", "geheim-van-de-eigen-server-1234")
    r = c.post("/api/sak/systeem/test/ai").json()
    assert r["ok"] is True, r
    assert "testmodel" in r["bericht"] and "Iemand is onwel" in r["bericht"] and "Bar" in r["bericht"] and "P1" in r["bericht"]
    g = _NepAI.gezien[-1]
    assert g["pad"] == "/v1/chat/completions" and g["sleutel"] == "Bearer geheim-van-de-eigen-server-1234"
    assert g["lijf"]["response_format"]["json_schema"]["strict"] is True
    assert "OEFENING" in g["lijf"]["messages"][1]["content"]
    assert next(d for d in c.get("/api/sak/systeem").json()["diensten"] if d["id"] == "ai")["compleet"] is True


def test_stille_test_op_de_server_alleen_ontgrendeld_en_een_tegelijk(sys, nep_ai):
    import time
    from sak_api import ai_beheer
    c = sys["c"]
    assert c.post("/api/sak/systeem/ai/proef").status_code == 403          # eerst de code
    c.post("/api/sak/systeem/ontgrendel", json={"code": sys["totp"].now()})
    r = c.post("/api/sak/systeem/ai/proef")
    assert r.status_code == 409 and "aanbieder" in r.json()["detail"]["fout"]
    _zet(c, "AI_AANBIEDER", "eigen")
    _zet(c, "AI_MODEL", "testmodel")
    _zet(c, "AI_EIGEN_ADRES", nep_ai)
    r = c.post("/api/sak/systeem/ai/proef")
    assert r.status_code == 200 and r.json()["stand"] == "bezig" and r.json()["modellen_bezig"] == ["eigen: testmodel"]
    for _ in range(600):
        s = c.get("/api/sak/systeem/ai/proef").json()
        if s["stand"] != "bezig":
            break
        time.sleep(0.05)
    assert s["stand"] == "klaar", s
    from sak_api import ai_proef
    items = ai_proef.laad()["items"]
    n_toets = sum(1 for i in items if i.get("deel", "toets") == "toets")
    m = s["modellen"][0]
    # Poort en keuze tellen alleen het toetsdeel; het model krijgt wel alles.
    assert m["model"] == "eigen: testmodel" and m["berichten"] == n_toets and m["geen_voorstel"] == 0
    assert m["alles_goed"] < n_toets and m["poort"] is False
    assert "Per stijl" in s["verslag"] and "straattaal" in s["verslag"] and "Oefen tegen toets" in s["verslag"]      # altijd hetzelfde antwoord: zakt, zoals het hoort
    assert "Keuze volgens de regel" in s["verslag"] and s["keuze"] == "eigen: testmodel"
    assert len(_NepAI.gezien) == len(items)
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        acties = [r[0] for r in con.execute("select actie from audit.log where actie like 'systeem.ai_proef%%' order by id")]
    assert acties[-2:] == ["systeem.ai_proef_gestart", "systeem.ai_proef"]
    # Een tweede tegelijk kan niet.
    ai_beheer._stand["stand"] = "bezig"
    try:
        assert c.post("/api/sak/systeem/ai/proef").status_code == 409
    finally:
        ai_beheer._stand["stand"] = "klaar"
    # Niet-beheerders zien niets.
    c2, _ = _inloggen(sys["app"], {"sak": "centralist"})
    assert c2.get("/api/sak/systeem/ai/proef").status_code == 403
