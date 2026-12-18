"""Pushmeldingen voor de mobiele meldkamer (Boaz, 17-12-2026): per evenement, met
een nieuwe melding van buiten, een hulpknop, een bericht van het personeel en een
nieuw bericht in een gesprek."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_opdrachten import _project, opzet  # noqa: F401  (fixture)
from test_push import opnemer  # noqa: F401  (fixture)
from test_gesprek import wa, _webhook, _bericht  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture(autouse=True)
def opruimen():
    """Geen abonnement laten staan: de pushtests hierna tellen wat er verstuurd wordt."""
    yield
    from sak_api import push
    from sak_api.db import pool
    push.wacht()
    with pool().connection() as con:
        con.execute("delete from sak.push_meldkamer where endpoint like 'https://fcm.googleapis.com/fcm/send/%%'")


def _abonneer(client, project, naam="mk"):
    ep = f"https://fcm.googleapis.com/fcm/send/{naam}-{uuid.uuid4().hex[:8]}"
    r = client.post("/api/sak/push", json={"project": project, "endpoint": ep, "p256dh": "B" + "x" * 86, "auth": "a" * 22})
    assert r.status_code == 200, r.text
    return ep


def _aan(gestuurd, ep):
    return [d for e, d, _ in gestuurd if e == ep]


def test_meldkamer_krijgt_melding_hulp_en_bericht_als_push(opzet, opnemer):
    from sak_api import push
    gestuurd, _ = opnemer
    pid = _project(opzet)
    mk = opzet["mk"]
    assert mk.get("/api/sak/push/sleutel").json()["sleutel"]
    # Personeel kan zich hier niet aanmelden; een onbekend evenement bestaat niet.
    assert opzet["jan"].post("/api/sak/push", json={"project": pid, "endpoint": "https://x/y/z/1", "p256dh": "B" * 20, "auth": "a" * 8}).status_code == 403
    assert mk.post("/api/sak/push", json={"project": str(uuid.uuid4()), "endpoint": "https://x/y/z/2", "p256dh": "B" * 20, "auth": "a" * 8}).status_code == 404
    assert mk.post("/api/sak/push", json={"project": pid, "endpoint": "http://nep/123456", "p256dh": "B" * 20, "auth": "a" * 8}).status_code == 422
    ep = _abonneer(mk, pid)
    push.wacht(); gestuurd.clear()

    # Publieke melding: soort, plek en nummer; geen naam of nummer van de melder.
    mid = str(uuid.uuid4())
    assert TestClient(mk.app).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": "Ruzie of agressie", "plaats": "club", "locatie": "Bar voor", "tekst": "ruzie",
        "contact": {"anon": False, "naam": "Sanne", "telefoon": "0612345678"}}).status_code == 200
    push.wacht()
    [d] = _aan(gestuurd, ep)
    assert "Bar voor" in d["titel"] and d["tag"] == f"melding-{mid}" and d["soort"] == "meldkamer"
    assert d["url"] == f"/sak/meldkamer/mobiel?project={pid}&m={mid}"
    assert "0612345678" not in str(d) and "Sanne" not in str(d)

    # Hulpknop rood: SPOED met de naam van de medewerker, als hulp (harder trillen, blijft staan).
    gestuurd.clear()
    hid = str(uuid.uuid4())
    assert opzet["jan"].post("/api/mobiel/hulp", json={"id": hid, "knop": "rood"}).status_code == 200
    push.wacht()
    [d] = _aan(gestuurd, ep)
    assert d["titel"].startswith("SPOED: Jan Beveiliger") and d["soort"] == "hulp" and d["tag"] == f"melding-{hid}"

    # Een bericht van het personeel aan de meldkamer: naar het tabblad Berichten.
    gestuurd.clear()
    assert opzet["jan"].post("/api/mobiel/berichten", json={"id": str(uuid.uuid4()), "tekst": "deur 3 staat open"}).status_code == 200
    push.wacht()
    [d] = _aan(gestuurd, ep)
    assert (d["titel"], d["tekst"], d["soort"]) == ("Bericht van Jan Beveiliger", "deur 3 staat open", "bericht")
    assert d["url"].endswith("&tab=berichten")

    # Een bericht van de meldkamer aan het personeel gaat NIET naar de meldkamer zelf.
    gestuurd.clear()
    mk.post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": "iedereen", "tekst": "sluiting om 4"})
    push.wacht()
    assert _aan(gestuurd, ep) == []

    # Proef: alleen naar je eigen toestel.
    gestuurd.clear()
    assert mk.post("/api/sak/push/proef", json={"project": pid}).json()["verstuurd"] == 1
    push.wacht()
    assert [d["tag"] for d in _aan(gestuurd, ep)] == ["proef-meldkamer"]

    # Uit: niets meer.
    assert mk.post("/api/sak/push/uit", json={"project": pid, "endpoint": ep}).json()["aan"] is False
    gestuurd.clear()
    TestClient(mk.app).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": str(uuid.uuid4()), "sub": "Onwel", "plaats": "club", "locatie": "Garderobe", "tekst": "x", "contact": {"anon": True}})
    push.wacht()
    assert _aan(gestuurd, ep) == []


def test_meldkamer_krijgt_een_nieuw_gespreksbericht_als_push(wa, opnemer):
    from sak_api import push
    gestuurd, _ = opnemer
    pid = _project(wa)
    ep = _abonneer(wa["mk"], pid, "gesprek")
    push.wacht(); gestuurd.clear()

    # WhatsApp: nog niet ingedeeld, dus naar het tabblad Gesprekken. Geen naam of nummer.
    assert _webhook(wa["mk"].app, _bericht(wa["nummer"], "er ligt iemand op de grond bij de bar", naam="Lotte")).status_code == 200
    push.wacht()
    [d] = _aan(gestuurd, ep)
    assert d["titel"] == "Nieuw WhatsApp-bericht" and d["tekst"] == "er ligt iemand op de grond bij de bar"
    assert d["url"] == f"/sak/meldkamer/mobiel?project={pid}&tab=gesprekken"
    assert "Lotte" not in str(d) and wa["nummer"] not in str(d)

    # De melder op de meldpagina: het gesprek hoort bij zijn melding.
    gestuurd.clear()
    mid = str(uuid.uuid4())
    r = TestClient(wa["mk"].app).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": "Lastiggevallen", "plaats": "club", "locatie": "Bar", "tekst": "man", "contact": {"anon": True}})
    melder = TestClient(wa["mk"].app, headers={"X-Gesprek": r.json()["gesprek"]})
    push.wacht(); gestuurd.clear()
    assert melder.post("/api/publiek/gesprek", json={"id": str(uuid.uuid4()), "tekst": "hij staat nu bij de garderobe"}).status_code == 200
    push.wacht()
    [d] = _aan(gestuurd, ep)
    assert d["titel"] == "Nieuw bericht van een melder" and d["url"] == f"/sak/meldkamer/mobiel?project={pid}&m={mid}"
