"""Telefoonlijn met live uitschrijven (Boaz, 13-12 en 24-12-2026). Twilio is nagebootst:
handtekeningen, TwiML, de geluidsstroom (Media Streams) en het weggooien van de opname."""
import base64
import hashlib
import hmac
import json
import math
import os
import re
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd
from test_opdrachten import _project, opzet  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

TOKEN = "twilio-auth-token"
BASIS = "https://sak.example"


class NepTwilio(BaseHTTPRequestHandler):
    ontvangen: list = []

    def do_DELETE(self):
        NepTwilio.ontvangen.append({"pad": self.path, "auth": self.headers.get("authorization")})
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


def _nummer() -> str:
    return "3185" + str(uuid.uuid4().int)[:7]


@pytest.fixture
def lijn(opzet, monkeypatch):
    srv = HTTPServer(("127.0.0.1", 0), NepTwilio)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    NepTwilio.ontvangen = []
    for k, v in {"TWILIO_ACCOUNT_SID": "AC123", "TWILIO_AUTH_TOKEN": TOKEN, "SPRAAK_AANBIEDER": "",
                 "TWILIO_API": f"http://127.0.0.1:{srv.server_port}"}.items():
        monkeypatch.setenv(k, v)
    bh = ingelogd(opzet["mk"].app, {"sak": "beheerder"})
    nummer = _nummer()
    st = bh.put("/api/sak/telefoon", json={
        "nummer": "+" + nummer, "naam": "Hulplijn", "project": _project(opzet), "aan": True,
        "doorschakelen": [{"naam": "Meldkamer 1", "nummer": "06 1111 2222"}, {"naam": "Teamleider", "nummer": "+31633334444"}],
        "belduur": 15, "voicemail": True})
    assert st.status_code == 200, st.text
    assert any(l["nummer"] == "+" + nummer and l["aan"] for l in st.json()["lijnen"])
    yield {**opzet, "bh": bh, "nummer": nummer, "beller": "316" + str(uuid.uuid4().int)[:8]}
    srv.shutdown()


def _post(app, pad: str, velden: dict, token=TOKEN):
    """Zoals Twilio: formulier, handtekening over de publieke https-URL mét query."""
    url = BASIS + pad
    tekst = url + "".join(k + v for k, v in sorted(velden.items()))
    sig = base64.b64encode(hmac.new(token.encode(), tekst.encode(), hashlib.sha1).digest()).decode()
    return TestClient(app).post(pad, data=velden, headers={"x-twilio-signature": sig, "x-forwarded-proto": "https",
                                                           "host": "sak.example"})


def _bel(lijn, sid=None, van=None):
    return _post(lijn["mk"].app, "/api/telefoon/twilio", {
        "CallSid": sid or f"CA{uuid.uuid4().hex}", "From": "+" + (van or lijn["beller"]), "To": "+" + lijn["nummer"],
        "CallStatus": "ringing", "AccountSid": "AC123", "Direction": "inbound"})


def _gesprek(mk, beller):
    return next(g for g in mk.get("/api/sak/gesprekken").json()["gesprekken"]
                if g["kanaal"] == "telefoon" and g["telefoon"] == "…" + beller[-4:])


# ----- geluid zoals Twilio het stuurt: μ-law 8 kHz, 20 ms per bericht

def _mulaw(s: int) -> int:
    teken = 0x80 if s < 0 else 0
    s = min(abs(s), 32635) + 0x84
    exp = max(0, s.bit_length() - 8)
    man = (s >> (exp + 3)) & 0x0F
    return ~(teken | (exp << 4) | man) & 0xFF


def _frames(ms: int, luid: bool, freq=440):
    for i in range(ms // 20):
        if luid:
            pcm = [int(8000 * math.sin(2 * math.pi * freq * (i * 160 + n) / 8000)) for n in range(160)]
        else:
            pcm = [0] * 160
        yield base64.b64encode(bytes(_mulaw(s) for s in pcm)).decode()


def _stuur_geluid(ws, kant: str, begin_ms: int, stukken: list[tuple[int, bool]]) -> int:
    t = begin_ms
    for ms, luid in stukken:
        for p in _frames(ms, luid):
            ws.send_text(json.dumps({"event": "media", "media": {"track": kant, "timestamp": str(t), "payload": p}}))
            t += 20
    return t


def _stroom_params(twiml: str) -> dict:
    return dict(re.findall(r'<Parameter name="(\w+)" value="([^"]+)"/>', twiml))


def test_niet_aan_of_valse_handtekening_bewaart_niets(lijn):
    app = lijn["mk"].app
    assert _post(app, "/api/telefoon/twilio", {"CallSid": "CA1", "To": "+" + lijn["nummer"]}, token="fout").status_code == 401
    # Een nummer dat SAK niet kent (er zijn meer lijnen in deze database): onbemand, met 112.
    r = _post(app, "/api/telefoon/twilio", {"CallSid": f"CA{uuid.uuid4().hex}", "From": "+31600000000", "To": "+3120000"})
    assert r.status_code == 200 and "112" in r.text and "<Hangup/>" in r.text and "<Dial" not in r.text
    lijn["bh"].put("/api/sak/telefoon", json={"nummer": lijn["nummer"], "project": _project(lijn), "aan": False})
    r = _bel(lijn)
    assert "alleen bemand tijdens evenementen" in r.text and "<Stream" not in r.text
    assert all(g["telefoon"] != "…" + lijn["beller"][-4:] for g in lijn["mk"].get("/api/sak/gesprekken").json()["gesprekken"])
    # Aan zonder evenement kan niet.
    r = lijn["bh"].put("/api/sak/telefoon", json={"nummer": lijn["nummer"], "aan": True})
    assert r.status_code == 422 and "evenement" in r.json()["detail"]["fout"]
    # Een centralist mag de lijn niet instellen.
    assert lijn["mk"].put("/api/sak/telefoon", json={"nummer": lijn["nummer"]}).status_code == 403


def test_bellen_doorschakelen_live_uitschrijven_en_indelen(lijn):
    from sak_api import telefoon
    from sak_api.db import pool
    app, mk = lijn["mk"].app, lijn["mk"]
    sid = f"CA{uuid.uuid4().hex}"
    r = _bel(lijn, sid)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/xml")
    t = r.text
    assert '<Stream url="wss://sak.example/api/telefoon/stroom" track="both_tracks">' in t
    assert "Bij direct levensgevaar: hang op en bel 112" in t and 'language="nl-NL"' in t
    assert '<Dial timeout="15"' in t and "<Number" in t and "+31611112222</Number>" in t and "+31633334444</Number>" in t
    p = _stroom_params(t)
    # Meteen in Gesprekken, als nieuw: de telefoon gaat over.
    gs = _gesprek(mk, lijn["beller"])
    assert gs["ongelezen"] == 1
    d = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()
    assert [o["uitkomst"] for o in d["oproepen"]] == ["gaat over"] and d["oproepen"][0]["stroom"] == "geen"
    # Twilio vraagt het nog eens (time-out): dezelfde oproep, geen tweede regel.
    p2 = _stroom_params(_bel(lijn, sid).text)
    assert len(mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["oproepen"]) == 1
    p = p2                      # de nieuwste sleutel geldt
    # De teamleider (tweede nummer) neemt op.
    assert _post(app, f"/api/telefoon/twilio/opgenomen?oproep={p['oproep']}&n=1", {"CallSid": sid}).status_code == 204

    with TestClient(app).websocket_connect("/api/telefoon/stroom") as ws:
        ws.send_text(json.dumps({"event": "connected"}))
        ws.send_text(json.dumps({"event": "start", "start": {"callSid": sid, "tracks": ["inbound", "outbound"],
                                                              "customParameters": p}}))
        eind = _stuur_geluid(ws, "inbound", 0, [(400, False), (1500, True), (1200, False)])
        _stuur_geluid(ws, "outbound", 0, [(3100, False)])
        _stuur_geluid(ws, "outbound", eind, [(1000, True), (1000, False)])
        _stuur_geluid(ws, "inbound", eind, [(2000, False)])
        # Een tik (korter dan 0,4 s spraak) wordt geen fragment.
        _stuur_geluid(ws, "inbound", eind + 2000, [(100, True), (1000, False)])
        ws.send_text(json.dumps({"event": "stop"}))
    with pool().connection() as con:
        frag = con.execute("select f.spreker, f.duur_ms, f.mime, length(f.audio) as n from sak.telefoon_fragment f"
                           " join sak.telefoon_oproep o on o.id = f.oproep_id where o.extern_id = %s order by f.begin_op",
                           (sid,)).fetchall()
    assert [f["spreker"] for f in frag] == ["beller", "meldkamer"]
    assert 1500 <= frag[0]["duur_ms"] <= 3000 and frag[0]["mime"] == "audio/wav" and frag[0]["n"] > 20000

    # Dezelfde sleutel nog eens: geweigerd, er komt niets bij.
    with TestClient(app).websocket_connect("/api/telefoon/stroom") as ws:
        ws.send_text(json.dumps({"event": "start", "start": {"customParameters": p}}))
        _stuur_geluid(ws, "inbound", 0, [(1500, True), (1000, False)])
    with pool().connection() as con:
        assert con.execute("select count(*) as n from sak.telefoon_fragment f join sak.telefoon_oproep o on o.id = f.oproep_id"
                           " where o.extern_id = %s", (sid,)).fetchone()["n"] == 2

    gekregen = []

    def schrijver(audio, mime, woorden, c, inleiding=""):
        gekregen.append((mime, inleiding, audio[:4]))
        return ("Er is een vechtpartij bij de bar, twee man." if len(gekregen) == 1 else "We komen eraan."), "nep/model"
    while telefoon.ronde(schrijver):
        pass
    assert all(m == "audio/wav" and a == b"RIFF" and inl.startswith("Telefoongesprek") for m, inl, a in gekregen)

    assert _post(app, f"/api/telefoon/twilio/na?oproep={p['oproep']}", {"CallSid": sid, "DialCallStatus": "completed",
                                                                        "CallStatus": "in-progress"}).text.endswith("<Hangup/></Response>")
    d = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()
    o = d["oproepen"][0]
    assert (o["uitkomst"], o["opgenomenDoor"], o["stroom"], o["fragmenten"]) == ("opgenomen", "Teamleider", "klaar", 2)
    regels = [(b["richting"], b["tekst"], b["automatisch"]) for b in d["berichten"]]
    assert regels == [("in", "Er is een vechtpartij bij de bar, twee man.", "telefoon"), ("uit", "We komen eraan.", "telefoon")]

    # Afspelen: alleen de meldkamer, en het staat in het logboek.
    with pool().connection() as con:
        fid = con.execute("select f.id from sak.telefoon_fragment f join sak.telefoon_oproep o on o.id = f.oproep_id"
                          " where o.extern_id = %s and f.spreker = 'beller'", (sid,)).fetchone()["id"]
    a = mk.get(f"/api/sak/telefoon/fragmenten/{fid}/audio")
    assert a.status_code == 200 and a.headers["content-type"] == "audio/wav" and a.content[:4] == b"RIFF"
    assert lijn["jan"].get(f"/api/sak/telefoon/fragmenten/{fid}/audio").status_code in (401, 403)

    # Terugschrijven kan niet: het is een telefoon.
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "hallo"})
    assert r.status_code == 409 and "Bel terug" in r.json()["detail"]["fout"]

    # Indelen als melding: bron en kanaal telefoon, de woorden van de beller als tekst, het nummer als contact.
    m = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "Vechtpartij", "prioriteit": "P1",
                                                                  "locatie": "Bar"}).json()["melding"]
    assert (m["bron"], m["kanaal"]) == ("telefoon", "telefoon")
    assert m["tekst"] == "[Telefoon] Er is een vechtpartij bij de bar, twee man."
    assert m["contact"]["telefoon"] == "+" + lijn["beller"]

    # De melding verandert: een beller krijgt geen automatische updates in zijn gesprek.
    from sak_api import melder
    melder.volg()
    assert not any(b["automatisch"] not in (None, "telefoon") for b in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"])

    # Anonimiseren: opnames, tekst en nummer weg.
    from datetime import datetime, timezone
    from sak_api import anonimiseren
    with pool().connection() as con:
        anonimiseren._gesprek(con, gs["id"], datetime.now(timezone.utc))
        f = con.execute("select audio, tekst from sak.telefoon_fragment where id = %s", (fid,)).fetchone()
        o = con.execute("select van from sak.telefoon_oproep where extern_id = %s", (sid,)).fetchone()
    assert (f["audio"], f["tekst"], o["van"]) == (None, None, None)


def test_niemand_neemt_op_voicemail_zonder_herkenner(lijn):
    from sak_api import telefoon
    app, mk = lijn["mk"].app, lijn["mk"]
    sid = f"CA{uuid.uuid4().hex}"
    p = _stroom_params(_bel(lijn, sid).text)
    r = _post(app, f"/api/telefoon/twilio/na?oproep={p['oproep']}", {"CallSid": sid, "DialCallStatus": "no-answer",
                                                                    "CallStatus": "in-progress"})
    assert "Spreek na de toon" in r.text and '<Record maxLength="120"' in r.text
    with TestClient(app).websocket_connect("/api/telefoon/stroom") as ws:
        ws.send_text(json.dumps({"event": "start", "start": {"customParameters": p}}))
        # Onze eigen voicemailtekst op de andere kant: hoort niet in het gesprek (niemand nam op).
        _stuur_geluid(ws, "outbound", 0, [(2000, True), (1000, False)])
        _stuur_geluid(ws, "inbound", 0, [(3000, False), (2000, True), (1000, False)])
        ws.send_text(json.dumps({"event": "stop"}))
    r = _post(app, f"/api/telefoon/twilio/voicemail?oproep={p['oproep']}", {"CallSid": sid, "RecordingSid": "RE" + "a" * 32})
    assert "Dank u" in r.text
    # Geen herkenner ingesteld: de regel staat er wel, met dat er geen tekst is. Een storing is geen leegte.
    while telefoon.ronde():
        pass
    gs = _gesprek(mk, lijn["beller"])
    d = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()
    assert d["oproepen"][0]["uitkomst"] == "voicemail"
    assert [(b["richting"], b["snelknop"]) for b in d["berichten"]] == [("in", "telefoon:geen-tekst")]
    assert re.fullmatch(r"\(spraak, \d s, niet uitgeschreven\)", d["berichten"][0]["tekst"])
    # De opname bij Twilio is weggegooid.
    import time
    for _ in range(50):
        if NepTwilio.ontvangen:
            break
        time.sleep(0.05)
    assert NepTwilio.ontvangen and NepTwilio.ontvangen[0]["pad"] == f"/2010-04-01/Accounts/AC123/Recordings/RE{'a' * 32}.json"


def test_afgeschermd_nummer_en_zonder_doorschakelen_meteen_voicemail(lijn):
    lijn["bh"].put("/api/sak/telefoon", json={"nummer": lijn["nummer"], "project": _project(lijn), "aan": True,
                                              "doorschakelen": [], "voicemail": False, "begroeting": "Welkom bij Sine Regno."})
    r = _post(lijn["mk"].app, "/api/telefoon/twilio", {"CallSid": f"CA{uuid.uuid4().hex}", "From": "anonymous",
                                                        "To": "+" + lijn["nummer"]})
    assert "Welkom bij Sine Regno." in r.text and "<Dial" not in r.text and "<Record" not in r.text
    assert "Probeer het zo opnieuw" in r.text


def test_knipper_en_nummers():
    from sak_api.telefoon import Knipper, _cijfers
    assert _cijfers("sip:+31853698368@sak.sip.twilio.com") == "31853698368"
    assert _cijfers("085 369 8368") == "31853698368" and _cijfers("0031 85 3698368") == "31853698368"
    k = Knipper()
    uit = []
    t = 0
    for ms, luid in [(600, False), (2000, True), (300, False), (1000, True), (1000, False)]:
        for p in _frames(ms, luid):
            f = k.frame(base64.b64decode(p), t)
            t += 20
            if f:
                uit.append(f)
    # Een korte adempauze (0,3 s) knipt niet; een echte stilte wel. Het fragment begint iets vóór de spraak.
    assert len(uit) == 1 and 200 <= uit[0][0] <= 600 and 3500 <= uit[0][2] <= 4600
