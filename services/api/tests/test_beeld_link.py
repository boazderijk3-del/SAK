"""Cameralink via WhatsApp en de QR-code voor een evenement (Boaz, 24-12-2026): per persoon
of per scan een eigen bron en sleutel, tijdelijk, in te trekken, en wie niet meer mag gaat eraf."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_beeld import GEHEIM, _toegang, media  # noqa: F401  (fixture)
from test_gesprek import NepMeta, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet  # noqa: F401  (fixture)
from test_whatsapp_taken import _contact, _nummer, _sjablonen, _geen_sjablonen  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _db():
    from sak_api.db import pool
    return pool().connection()


@pytest.fixture
def ev(wa, media):
    """Beeld aan voor het evenement van de WhatsApp-tests, en na afloop weer zoals het was."""
    pid = _project(wa)
    with _db() as con:
        oud = con.execute("select status from ssot.project where id = %s", (pid,)).fetchone()["status"]
        con.execute("update ssot.project set status = 'Actief' where id = %s", (pid,))
    assert wa["bh"].put(f"/api/sak/beeld/{pid}/aan", json={"aan": True}).status_code == 200
    yield {**wa, "pid": pid}
    with _db() as con:
        con.execute("delete from sak.beeld_project where project_id = %s", (pid,))
        con.execute("update ssot.project set status = %s where id = %s", (oud, pid))


def _uit(nr):
    return [o["body"] for o in NepMeta.ontvangen if o["body"].get("to") == nr]


def test_cameralink_via_whatsapp_per_persoon_tijdelijk_en_in_te_trekken(ev):
    bh, pid, nr = ev["bh"], ev["pid"], _nummer()
    body = {"id": str(uuid.uuid4()), "telefoon": "+" + nr, "naam": "Kees", "minuten": 60}
    # Buiten 24 uur en geen sjabloon: weigeren, en er blijft geen bron achter.
    r = bh.post(f"/api/sak/beeld/{pid}/uitnodigen", json=body)
    assert r.status_code == 409 and "sjabloon" in r.json()["detail"]["fout"]
    assert not any(b["naam"] == "Telefoon Kees" for b in bh.get(f"/api/sak/beeld/{pid}").json()["bronnen"])
    assert bh.post(f"/api/sak/beeld/{pid}/uitnodigen", json=body | {"naam": ""}).status_code == 422

    # Met het eigen sjabloon: de link zit in de knop, de tijd in de tekst.
    _sjablonen("sak_bericht", "sak_camera")
    r = bh.post(f"/api/sak/beeld/{pid}/uitnodigen", json=body)
    assert r.status_code == 200, r.text
    b = r.json()["bron"]
    assert (b["naam"], b["soort"], b["uitgenodigd"]) == ("Telefoon Kees", "telefoon", "…" + nr[-4:]) and b["geldigTot"]
    t = _uit(nr)[-1]["template"]
    assert t["name"] == "sak_camera"
    sleutel = t["components"][1]["parameters"][0]["text"]
    assert t["components"][1]["sub_type"] == "url" and sleutel.startswith("beeld_")
    # Opnieuw dezelfde klik: niets dubbel.
    assert bh.post(f"/api/sak/beeld/{pid}/uitnodigen", json=body).json()["bron"]["id"] == b["id"]
    assert len(_uit(nr)) == 1
    # De sleutel staat niet leesbaar in het gesprek.
    with _db() as con:
        teksten = [x["tekst"] for x in con.execute("select tekst from sak.gesprek_bericht m join sak.beeld_bron b"
                                                    " on b.gesprek_id = m.gesprek_id where b.id = %s", (b["id"],)).fetchall()]
        audit = con.execute("select count(*) as n from audit.log where actie = 'beeld.uitgenodigd'"
                            " and details->>'bron' = %s", (b["id"],)).fetchone()["n"]
    assert teksten and all(sleutel not in x for x in teksten) and audit == 1

    # De pagina achter de link, en zenden mag.
    app = bh.app
    p = TestClient(app).post("/api/beeld/link", json={"sleutel": sleutel})
    assert p.status_code == 200 and p.json()["naam"] == "Telefoon Kees" and p.json()["whip"].endswith("/whip")
    assert _toegang(app, b["pad"], "publish", sleutel).status_code == 200

    # Hetzelfde nummer nog eens: dezelfde bron, en de oude link is dood.
    r2 = bh.post(f"/api/sak/beeld/{pid}/uitnodigen", json=body | {"id": str(uuid.uuid4())})
    assert r2.json()["bron"]["id"] == b["id"]
    assert TestClient(app).post("/api/beeld/link", json={"sleutel": sleutel}).status_code == 410
    assert _toegang(app, b["pad"], "publish", sleutel).status_code == 401
    nieuw = _uit(nr)[-1]["template"]["components"][1]["parameters"][0]["text"]

    # Verlopen: de pagina zegt het, de mediadienst weigert, en een lopende uitzending gaat eraf.
    with _db() as con:
        con.execute("update sak.beeld_bron set geldig_tot = now() - interval '1 minute' where id = %s", (b["id"],))
    v = TestClient(app).post("/api/beeld/link", json={"sleutel": nieuw})
    assert v.status_code == 410 and "verlopen" in v.json()["detail"]["fout"]
    assert _toegang(app, b["pad"], "publish", nieuw).status_code == 401
    from sak_api.beeld import ronde
    eraf = []
    uit = ronde(vrager=lambda c: {b["pad"]}, schopper=lambda c, pad: eraf.append(pad))
    assert b["pad"] in uit["eraf"] and eraf == [b["pad"]]


def test_cameralink_naar_een_contact_en_binnen_24_uur_als_tekst(ev):
    from test_gesprek import _bericht, _webhook
    bh, pid = ev["bh"], ev["pid"]
    _, nr = _contact(ev, "Petra Schoonmaak", "schoonmaak")
    contact = next(c for c in ev["mk"].get("/api/sak/whatsapp/contacten", params={"project": pid}).json()["contacten"]
                   if c["naam"] == "Petra Schoonmaak")
    _webhook(bh.app, _bericht(nr, "hoi"))         # venster open
    r = bh.post(f"/api/sak/beeld/{pid}/uitnodigen", json={"id": str(uuid.uuid4()), "contact": contact["id"], "minuten": 30, "geluid": False})
    assert r.status_code == 200, r.text
    assert r.json()["bron"]["geluid"] is False
    m = _uit(nr)[-1]
    assert m["type"] == "text" and "/sak/beeld/c/beeld_" in m["text"]["body"] and "stuur hem niet door" in m["text"]["body"]
    # Ingetrokken bij de bron: de link werkt niet meer.
    sleutel = m["text"]["body"].split("/sak/beeld/c/")[1].split()[0]
    bh.post(f"/api/sak/beeld/bronnen/{r.json()['bron']['id']}/intrekken")
    assert TestClient(bh.app).post("/api/beeld/link", json={"sleutel": sleutel}).status_code == 410


def test_qr_code_eigen_bron_per_scan_grens_en_intrekken(ev):
    bh, pid = ev["bh"], ev["pid"]
    app = bh.app
    q = bh.post(f"/api/sak/beeld/{pid}/qr", json={"naam": "Ingang", "uren": 2, "maxZenders": 2})
    assert q.status_code == 200, q.text
    q = q.json()
    assert q["svg"].startswith("<svg") and 'xmlns="http://www.w3.org/2000/svg"' in q["svg"]
    code = q["link"].split("/sak/beeld/q/")[1]
    # De code staat alleen als hash in de database.
    with _db() as con:
        assert con.execute("select count(*) as n from sak.beeld_qr where sleutel_hash = %s", (code,)).fetchone()["n"] == 0
    publiek = TestClient(app)
    assert publiek.post("/api/beeld/qr", json={"code": code}).json()["evenement"]
    assert publiek.post("/api/beeld/qr", json={"code": "qr_" + "x" * 20, "naam": "Iemand"}).status_code == 410
    # Elke scan een eigen bron, met de zelf ingevulde naam herkenbaar.
    a = publiek.post("/api/beeld/qr", json={"code": code, "naam": "  Lisa  "}).json()
    b = publiek.post("/api/beeld/qr", json={"code": code, "naam": "Omar"}).json()
    assert a["sleutel"] != b["sleutel"] and a["naam"] == "Lisa (QR Ingang)"
    bronnen = {x["naam"]: x for x in bh.get(f"/api/sak/beeld/{pid}").json()["bronnen"]}
    assert bronnen["Lisa (QR Ingang)"]["viaQr"] == q["id"]
    # Opnieuw starten met de eigen sleutel: dezelfde bron, telt niet extra.
    assert publiek.post("/api/beeld/qr", json={"code": code, "sleutel": a["sleutel"]}).json()["naam"] == a["naam"]
    # De grens: twee tegelijk.
    r = publiek.post("/api/beeld/qr", json={"code": code, "naam": "Derde"})
    assert r.status_code == 429 and "maximum" in r.json()["detail"]["fout"]
    pad_a = bronnen["Lisa (QR Ingang)"]["pad"]
    assert _toegang(app, pad_a, "publish", a["sleutel"]).status_code == 200
    assert bh.get(f"/api/sak/beeld/{pid}/qr").json()["qr"][0]["zenders"] == 2
    # Intrekken: de code werkt niet meer, en wie ermee zendt, gaat eraf.
    assert bh.post(f"/api/sak/beeld/qr/{q['id']}/intrekken").json()["geldig"] is False
    assert publiek.post("/api/beeld/qr", json={"code": code, "naam": "Later"}).status_code == 410
    assert _toegang(app, pad_a, "publish", a["sleutel"]).status_code == 401
    from sak_api.beeld import ronde
    assert pad_a in ronde(vrager=lambda c: {pad_a}, schopper=lambda c, pad: None)["eraf"]
    # Een andere ruimte/anoniem: geen QR maken.
    assert TestClient(app).post(f"/api/sak/beeld/{pid}/qr", json={"naam": "x"}).status_code == 401
