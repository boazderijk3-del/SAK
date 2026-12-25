"""Portoverkeer: een kastje stuurt uitzendingen, SAK schrijft ze uit, de meldkamer leest na (Boaz, 18-12-2026)."""
import json
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from test_beheer import _naam, _persoon, aanmelden, beheer, groepen  # noqa: F401  (fixtures)
from test_opdrachten import opzet  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture
def herkenner(monkeypatch):
    """Een nep-spraakserver in de OpenAI-vorm op localhost. Hij onthoudt wat hij kreeg."""
    gekregen = []
    antwoord = {"tekst": "Unit drie voor meldkamer, ruzie bij de garderobe.", "status": 200}

    class Dienst(BaseHTTPRequestHandler):
        def do_POST(self):
            lijf = self.rfile.read(int(self.headers["Content-Length"]))
            gekregen.append({"pad": self.path, "soort": self.headers["Content-Type"], "lijf": lijf,
                             "sleutel": self.headers.get("Authorization")})
            self.send_response(antwoord["status"])
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            if antwoord["status"] == 200:
                self.wfile.write(json.dumps({"text": antwoord["tekst"]}).encode())
            else:
                self.wfile.write(json.dumps({"error": {"message": "kapot"}}).encode())

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), Dienst)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setenv("SPRAAK_AANBIEDER", "eigen")
    monkeypatch.setenv("SPRAAK_ADRES", f"http://127.0.0.1:{srv.server_port}/v1")
    monkeypatch.setenv("SPRAAK_EIGEN_SLEUTEL", "geheim-123")
    yield {"gekregen": gekregen, "antwoord": antwoord}
    srv.shutdown()


def _kastje(b, naam="Meldkamer kanaal 1"):
    r = b["c"].post(f"/api/sak/porto/{b['pid']}/kastjes", json={"naam": naam})
    assert r.status_code == 200, r.text
    k = r.json()
    assert k["sleutel"].startswith("porto_")
    return TestClient(b["app"], headers={"Authorization": f"Bearer {k['sleutel']}"}), k


def _stuur(kastje, uid=None, kanaal="1", audio=None):
    from sak_api import spraak
    uid = uid or str(uuid.uuid4())
    begin = (datetime.now(timezone.utc) - timedelta(seconds=3)).isoformat()
    return uid, kastje.post("/api/porto/uitzending", content=audio or spraak.stilte(1.0),
                            headers={"Content-Type": "audio/wav", "X-Id": uid, "X-Begin": begin,
                                     "X-Duur": "1000", "X-Kanaal": kanaal})


def _wacht(b, uid, stand, s=8.0):
    eind = time.time() + s
    while time.time() < eind:
        u = next((x for x in b["c"].get(f"/api/sak/porto/{b['pid']}").json()["uitzendingen"] if x["id"] == uid), None)
        if u and u["tekstStand"] == stand:
            return u
        time.sleep(0.2)
    raise AssertionError(f"{uid} kwam niet op {stand}: {u}")


def _aan(b, aan=True):
    r = b["c"].put(f"/api/sak/porto/{b['pid']}/aan", json={"aan": aan})
    assert r.status_code == 200, r.text
    return r.json()


def test_roepnamen_herkennen_ook_als_het_getal_uitgeschreven_is():
    from sak_api.porto import herken
    roep = [{"roepnaam": "Unit 3", "gebruiker_id": "a"}, {"roepnaam": "Unit 30", "gebruiker_id": "b"},
            {"roepnaam": "Deur 1", "gebruiker_id": "c"}]
    assert [x["roepnaam"] for x in herken("Unit drie voor meldkamer.", roep)] == ["Unit 3"]
    assert [x["roepnaam"] for x in herken("unit 30, kom naar deur één", roep)] == ["Unit 30", "Deur 1"]
    assert herken("", roep) == []


def test_standaard_uit_een_kastje_stuurt_maar_er_wordt_niets_bewaard(beheer):
    from test_ruimtes import _evenement
    _, pid = _evenement(beheer["c"], f"Club {uuid.uuid4().hex[:6]}")
    beheer = {**beheer, "pid": pid}
    o = beheer["c"].get(f"/api/sak/porto/{pid}").json()
    assert o["aan"] is False and o["kastjes"] == [] and o["uitzendingen"] == []
    kastje, k = _kastje(beheer)
    uid, r = _stuur(kastje)
    assert r.status_code == 202 and r.json() == {"bewaard": False}
    o = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()
    assert uid not in [u["id"] for u in o["uitzendingen"]]
    assert next(x for x in o["kastjes"] if x["id"] == k["id"])["laatstGezien"]


def test_uitzending_wordt_live_uitgeschreven_met_roepnamen_en_nagelezen(beheer, herkenner):
    a = _naam()
    aanmelden(beheer, a)
    p = _persoon(beheer, a)
    roep = "Unit 3"
    # Een eerdere testrun kan Unit 3 al hebben uitgedeeld in dit evenement.
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.personeel set roepnaam = null where project_id = %s and lower(roepnaam) = 'unit 3'",
                    (beheer["pid"],))
    beheer["c"].put(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}", json={"rol": "Beveiliger"})
    assert beheer["c"].put(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}/roepnaam",
                           json={"roepnaam": roep}).status_code == 200
    _aan(beheer)
    kastje, k = _kastje(beheer)
    uid, r = _stuur(kastje)
    assert r.status_code == 200 and r.json()["bewaard"] is True

    u = _wacht(beheer, uid, "klaar")
    assert u["tekst"] == herkenner["antwoord"]["tekst"] and u["tekstDoor"] == "eigen/whisper-1"
    assert u["roepnamen"] == [{"roepnaam": roep, "gebruikerId": p["id"]}]
    assert u["nagelezen"] is None and u["kastje"] == "Meldkamer kanaal 1" and u["kanaal"] == "1"
    # De herkenner kreeg de audio, de taal en de roepnamen als woordenlijst; met de sleutel.
    vraag = herkenner["gekregen"][-1]
    assert vraag["pad"] == "/v1/audio/transcriptions" and vraag["sleutel"] == "Bearer geheim-123"
    assert b'name="language"\r\n\r\nnl' in vraag["lijf"] and roep.encode() in vraag["lijf"]
    assert b"RIFF" in vraag["lijf"]

    # Opnieuw versturen na een storing: geen tweede regel.
    _, r = _stuur(kastje, uid=uid)
    assert r.status_code == 200 and r.json()["dubbel"] is True
    o = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()
    assert [x["id"] for x in o["uitzendingen"]].count(uid) == 1

    # Afspelen: de audio zelf, en wie luisterde staat in het logboek.
    r = beheer["c"].get(f"/api/sak/porto/uitzendingen/{uid}/audio")
    assert r.status_code == 200 and r.content[:4] == b"RIFF" and r.headers["content-type"] == "audio/wav"

    # Nalezen: niet meer goud, en de roepnamen volgen de verbeterde tekst.
    r = beheer["c"].put(f"/api/sak/porto/uitzendingen/{uid}/tekst", json={"tekst": "Meldkamer voor allen, test."})
    assert r.status_code == 200, r.text
    assert r.json()["nagelezen"] == "Meldkamer voor allen, test." and r.json()["nagelezenDoor"]
    assert r.json()["roepnamen"] == []
    assert beheer["c"].post(f"/api/sak/porto/uitzendingen/{uid}/opnieuw").status_code == 409
    with pool().connection() as con:
        acties = [x["actie"] for x in con.execute(
            "select actie from audit.log where details->>'uitzending' = %s order by id", (uid,)).fetchall()]
    assert acties == ["porto.afgespeeld", "porto.nagelezen"]


def test_een_kapotte_herkenner_is_een_stand_geen_storing(beheer, herkenner):
    herkenner["antwoord"]["status"] = 500
    _aan(beheer)
    kastje, _ = _kastje(beheer, "Reserve")
    uid, r = _stuur(kastje)
    assert r.status_code == 200
    u = _wacht(beheer, uid, "mislukt")
    assert "500" in u["tekstFout"] and u["tekst"] is None
    # Weer heel: opnieuw laten uitschrijven.
    herkenner["antwoord"]["status"] = 200
    assert beheer["c"].post(f"/api/sak/porto/uitzendingen/{uid}/opnieuw").status_code == 200
    assert _wacht(beheer, uid, "klaar")["tekst"]


def test_zonder_herkenner_komt_de_opname_binnen_met_stand_uit(beheer, monkeypatch):
    monkeypatch.delenv("SPRAAK_AANBIEDER", raising=False)
    _aan(beheer)
    kastje, _ = _kastje(beheer)
    uid, _r = _stuur(kastje)
    u = _wacht(beheer, uid, "uit")
    assert u["audio"] is True
    assert beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["herkenner"]["stand"] == "uit"


def test_ingetrokken_of_onbekend_kastje_wordt_geweigerd(beheer):
    _aan(beheer)
    kastje, k = _kastje(beheer)
    assert kastje.post("/api/porto/hartslag", json={"wachtrij": 2, "niveau": 0.1, "versie": "1"}).json() == {"aan": True}
    o = beheer["c"].post(f"/api/sak/porto/kastjes/{k['id']}/intrekken").json()
    assert next(x for x in o["kastjes"] if x["id"] == k["id"])["actief"] is False
    assert _stuur(kastje)[1].status_code == 401
    vreemd = TestClient(beheer["app"], headers={"Authorization": "Bearer porto_verzonnen"})
    assert vreemd.post("/api/porto/hartslag", json={}).status_code == 401
    assert TestClient(beheer["app"]).post("/api/porto/hartslag", json={}).status_code == 401


def test_slechte_uitzendingen_worden_geweigerd(beheer):
    _aan(beheer)
    kastje, _ = _kastje(beheer)
    from sak_api import porto
    _, r = _stuur(kastje, uid="geen-uuid")
    assert r.status_code == 422
    toekomst = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    r = kastje.post("/api/porto/uitzending", content=b"RIFF....",
                    headers={"Content-Type": "audio/wav", "X-Id": str(uuid.uuid4()), "X-Begin": toekomst, "X-Duur": "10"})
    assert r.status_code == 422
    r = kastje.post("/api/porto/uitzending", content=b"x" * (porto.MAX_AUDIO + 1),
                    headers={"Content-Type": "audio/wav", "X-Id": str(uuid.uuid4()),
                             "X-Begin": datetime.now(timezone.utc).isoformat(), "X-Duur": "10"})
    assert r.status_code == 413


def test_alleen_de_meldkamer_teamleider_en_personeel_niet(groepen):
    pid = groepen["pid"]
    assert groepen["tl"].get(f"/api/sak/porto/{pid}").status_code == 403
    assert groepen["jan"].get(f"/api/sak/porto/{pid}").status_code == 403
    assert groepen["mk"].get(f"/api/sak/porto/{pid}").status_code == 200


def test_systeem_test_vraagt_de_herkenner_met_een_stille_opname(herkenner):
    from sak_api import sleutels
    herkenner["antwoord"]["tekst"] = ""
    assert sleutels._test("spraak") == "De spraakherkenner antwoordt (eigen/whisper-1), en hoorde stilte."
    assert b"RIFF" in herkenner["gekregen"][-1]["lijf"]


def test_een_mp3_gaat_als_mp3_naar_de_herkenner(beheer, herkenner):
    """De herkenner leest de soort aan de bestandsnaam; 'uitzending.bin' weigert hij.
    Ook de telefoonlijn gebruikt spraak.schrijf_uit, met mp3 van de telefooncentrale."""
    from sak_api import spraak
    assert spraak.extensie("audio/mpeg") == "mp3" and spraak.extensie("audio/mp4") == "m4a"
    assert spraak.extensie("audio/wav; codecs=1") == "wav" and spraak.extensie("") == "wav"
    tekst, door = spraak.schrijf_uit(b"ID3nep", "audio/mpeg", [])
    assert tekst == herkenner["antwoord"]["tekst"]
    lijf = herkenner["gekregen"][-1]["lijf"]
    assert b'filename="uitzending.mp3"' in lijf and b"Content-Type: audio/mpeg" in lijf


def test_volle_opslag_bewaart_geen_nieuwe_audio_maar_de_log_loopt_door(beheer, herkenner, monkeypatch):
    from sak_api import porto
    from sak_api.db import pool
    _aan(beheer)
    kastje, _ = _kastje(beheer, "Kastje opslag")
    uid, r = _stuur(kastje)
    assert r.status_code == 200
    _wacht(beheer, uid, "klaar")
    with pool().connection() as con:
        n = porto.opslag(con, vers=True)
    assert n > 0
    st = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["opslag"]
    assert st["vol"] is False and st["max"] == porto.OPSLAG_MAX

    # Precies vol: het uitschrijven gaat door, de audio van de nieuwe uitzending gaat weg.
    monkeypatch.setattr(porto, "OPSLAG_MAX", n)
    porto._opslag["op"] = 0
    uid, r = _stuur(kastje)
    assert r.status_code == 200 and r.json()["bewaard"] is True
    u = _wacht(beheer, uid, "klaar")
    assert u["tekst"] == herkenner["antwoord"]["tekst"] and u["audio"] is False
    assert beheer["c"].get(f"/api/sak/porto/uitzendingen/{uid}/audio").status_code == 404
    porto._opslag["op"] = 0
    st = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["opslag"]
    assert st["vol"] is True
    # De oudere opname blijft: dit is een vangnet, geen bewaartermijn.
    oud = next(x for x in beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["uitzendingen"] if x["audio"])
    assert beheer["c"].get(f"/api/sak/porto/uitzendingen/{oud['id']}/audio").status_code == 200

    # Ver erboven (bv. niets schrijft uit): ook tijdelijk niet, maar de regel staat in de log.
    monkeypatch.setattr(porto, "OPSLAG_MAX", 1)
    porto._opslag["op"] = 0
    uid, r = _stuur(kastje)
    assert r.status_code == 200
    u = next(x for x in beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()["uitzendingen"] if x["id"] == uid)
    assert u["tekstStand"] == "mislukt" and u["tekstFout"] == porto.OPSLAG_VOL and u["audio"] is False
    porto._opslag["op"] = 0


def test_van_het_log_naar_een_melding_zonder_ai(beheer, herkenner):
    """Meldkamer herindeling (25-12-2026): regels aanvinken en er een melding van maken, of
    ze bij een bestaande melding hangen. De melding draagt de id's, de log toont waar ze bij horen."""
    from sak_api.db import pool
    _aan(beheer)
    kastje, _ = _kastje(beheer, "Kastje naar melding")
    u1, _r = _stuur(kastje)
    u2, _r = _stuur(kastje)
    _wacht(beheer, u1, "klaar")
    _wacht(beheer, u2, "klaar")
    soort = beheer["c"].get(f"/api/sak/dashboard/{beheer['pid']}").json()["categorieen"][0]["sleutel"]

    r = beheer["c"].post(f"/api/sak/porto/{beheer['pid']}/melding",
                         json={"uitzendingen": [u1], "soort": soort, "plek": "Bar  Noord", "tekst": "Opstootje"})
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["kanaal"] == "portofoon" and m["locatie"] == "Bar Noord"
    assert "Opstootje" in m["tekst"] and "Portolog:" in m["tekst"] and herkenner["antwoord"]["tekst"] in m["tekst"]
    log = next(x for x in m["logboek"] if x["actie"] == "portolog")
    assert log["details"]["uitzendingen"] == [u1]

    # Erbij hangen: alleen wat er nog niet bij hing, en de log weet bij welke melding.
    r = beheer["c"].post("/api/sak/porto/koppel", json={"melding": m["id"], "uitzendingen": [u1, u2]})
    assert r.status_code == 200, r.text
    assert [x["details"]["uitzendingen"] for x in r.json()["logboek"] if x["actie"] == "portolog"] == [[u1], [u2]]
    assert beheer["c"].post("/api/sak/porto/koppel", json={"melding": m["id"], "uitzendingen": [u2]}).status_code == 200
    o = beheer["c"].get(f"/api/sak/porto/{beheer['pid']}").json()
    bij = {x["id"]: x["meldingen"] for x in o["uitzendingen"]}
    assert bij[u1] == bij[u2] == [{"id": m["id"], "nummer": m["nummer"]}]
    with pool().connection() as con:
        n = con.execute("select count(*) as n from sak.melding_log where melding_id = %s and actie = 'portolog'",
                        (m["id"],)).fetchone()["n"]
        acties = [x["actie"] for x in con.execute(
            "select actie from audit.log where details->>'melding' = %s order by id", (m["id"],)).fetchall()]
    assert n == 2 and acties == ["porto.melding", "porto.gekoppeld"]

    # De AI stelt niets meer voor over wat al bij een melding hangt.
    from sak_api.ai_voorstel import _porto_regels
    from datetime import datetime, timezone
    with pool().connection() as con:
        assert {str(x["id"]) for x in _porto_regels(con, beheer["pid"], datetime.now(timezone.utc))} & {u1, u2} == set()

    # Fouten: een soort die er niet is, een uitzending van een ander evenement.
    assert beheer["c"].post(f"/api/sak/porto/{beheer['pid']}/melding",
                            json={"uitzendingen": [u1], "soort": "verzonnen"}).status_code == 422
    assert beheer["c"].post(f"/api/sak/porto/{beheer['pid']}/melding",
                            json={"uitzendingen": [str(uuid.uuid4())], "soort": soort}).status_code == 404


def test_van_het_log_naar_een_melding_alleen_de_meldkamer(groepen):
    pid = groepen["pid"]
    lijf = {"uitzendingen": [str(uuid.uuid4())], "soort": "x"}
    assert groepen["tl"].post(f"/api/sak/porto/{pid}/melding", json=lijf).status_code == 403
    assert groepen["jan"].post("/api/sak/porto/koppel", json={"melding": str(uuid.uuid4()), "uitzendingen": lijf["uitzendingen"]}).status_code == 403
