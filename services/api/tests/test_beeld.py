"""Camerabeeld en bodycams, fase 1 (Boaz, 24-12-2026): SAK beslist wie zendt en kijkt,
de mediadienst draagt het beeld. Hier zonder echte mediadienst: de tests spelen MediaMTX na."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_beheer import _naam, aanmelden, beheer  # noqa: F401  (fixtures)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

GEHEIM = "dienst-geheim-123"


@pytest.fixture
def media(monkeypatch):
    monkeypatch.setenv("BEELD_ADRES", "https://beeld.voorbeeld.nl")
    monkeypatch.setenv("BEELD_SLEUTEL", GEHEIM)


def _bron(b, soort="bodycam", naam="Bodycam B-07", **extra):
    r = b["c"].post(f"/api/sak/beeld/{b['pid']}/bronnen", json={"naam": naam, "soort": soort, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def _aan(b, aan=True):
    r = b["c"].put(f"/api/sak/beeld/{b['pid']}/aan", json={"aan": aan})
    assert r.status_code == 200, r.text
    return r.json()


def _toegang(app, pad, actie, sleutel, dienst=GEHEIM, veld="token"):
    return TestClient(app).post(f"/api/beeld/toegang?dienst={dienst}",
                                json={"action": actie, "path": pad, veld: sleutel, "ip": "10.0.0.5", "protocol": "webrtc"})


def _audit(b, actie, bron):
    from sak_api.db import pool
    with pool().connection() as con:
        return con.execute("select count(*) as n from audit.log where actie = %s and details->>'bron' = %s",
                           (actie, bron)).fetchone()["n"]


def test_standaard_uit_en_dan_weigert_de_mediadienst_zenden(beheer, media):
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    assert o["aan"] is False
    br = _bron(beheer)
    assert br["sleutel"].startswith("beeld_") and br["pad"].startswith("b-")
    assert br["zenden"]["whip"] == f"https://beeld.voorbeeld.nl/{br['pad']}/whip"
    # Uit: ook met de goede sleutel komt er geen beeld binnen.
    assert _toegang(beheer["app"], br["pad"], "publish", br["sleutel"]).status_code == 401
    _aan(beheer)
    assert _toegang(beheer["app"], br["pad"], "publish", br["sleutel"]).status_code == 200
    assert _toegang(beheer["app"], br["pad"], "publish", br["sleutel"], veld="password").status_code == 200
    assert _toegang(beheer["app"], br["pad"], "publish", "beeld_fout").status_code == 401
    # Een andere mediadienst (zonder het geheim) krijgt niets.
    assert _toegang(beheer["app"], br["pad"], "publish", br["sleutel"], dienst="raden").status_code == 401
    # Zendsleutel is geen kijksleutel.
    assert _toegang(beheer["app"], br["pad"], "read", br["sleutel"]).status_code == 401


def test_kijken_met_een_kijksleutel_en_wie_keek_staat_in_het_logboek(beheer, media):
    _aan(beheer)
    a, b2 = _bron(beheer, soort="vast", naam="Ingang"), _bron(beheer, soort="vast", naam="Garderobe")
    k = beheer["c"].post(f"/api/sak/beeld/bronnen/{a['id']}/kijken")
    assert k.status_code == 200, k.text
    k = k.json()
    assert k["whep"] == f"https://beeld.voorbeeld.nl/{a['pad']}/whep" and k["sleutel"].startswith("kijk_")
    assert _toegang(beheer["app"], a["pad"], "read", k["sleutel"]).status_code == 200
    # Niet voor een andere bron, en niet met een verzonnen sleutel.
    assert _toegang(beheer["app"], b2["pad"], "read", k["sleutel"]).status_code == 401
    assert _toegang(beheer["app"], a["pad"], "read", "kijk_verzonnen").status_code == 401
    assert _audit(beheer, "beeld.bekeken", a["id"]) == 1
    assert _audit(beheer, "beeld.verbonden", a["id"]) == 1
    # Verlopen = nee.
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.beeld_kijk set tot = now() - interval '1 second' where bron_id = %s", (a["id"],))
    assert _toegang(beheer["app"], a["pad"], "read", k["sleutel"]).status_code == 401
    # Uitzetten sluit ook het kijken af.
    k2 = beheer["c"].post(f"/api/sak/beeld/bronnen/{a['id']}/kijken").json()
    _aan(beheer, False)
    assert _toegang(beheer["app"], a["pad"], "read", k2["sleutel"]).status_code == 401
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{a['id']}/kijken").status_code == 409


def test_zonder_mediadienst_zegt_het_scherm_dat_en_niet_niets(beheer, monkeypatch):
    monkeypatch.delenv("BEELD_ADRES", raising=False)
    monkeypatch.delenv("BEELD_SLEUTEL", raising=False)
    _aan(beheer)
    br = _bron(beheer)
    assert br["zenden"] == {}
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    assert o["mediadienst"]["stand"] == "niet ingesteld"
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{br['id']}/kijken").status_code == 409
    # Zonder geheim kan niemand de toegangsvraag stellen.
    assert _toegang(beheer["app"], br["pad"], "publish", br["sleutel"]).status_code == 401


def test_bodycam_live_is_goud_tot_iemand_kijkt_en_het_seintje_stop(beheer, media):
    _aan(beheer)
    br = _bron(beheer)
    t = TestClient(beheer["app"])
    assert t.post(f"/api/beeld/seintje?pad={br['pad']}&stand=live&dienst=raden").status_code == 401
    assert t.post(f"/api/beeld/seintje?pad={br['pad']}&stand=live&dienst={GEHEIM}").status_code == 200
    x = next(b for b in beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["bronnen"] if b["id"] == br["id"])
    assert x["live"] and x["liveSinds"] and not x["gezien"]
    beheer["c"].post(f"/api/sak/beeld/bronnen/{br['id']}/kijken")
    x = next(b for b in beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["bronnen"] if b["id"] == br["id"])
    assert x["live"] and x["gezien"] and x["gezienDoor"]
    t.post(f"/api/beeld/seintje?pad={br['pad']}&stand=stop&dienst={GEHEIM}")
    x = next(b for b in beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["bronnen"] if b["id"] == br["id"])
    assert not x["live"] and x["gestopt"]
    # Weer live = een nieuwe uitzending: weer goud.
    t.post(f"/api/beeld/seintje?pad={br['pad']}&stand=live&dienst={GEHEIM}")
    x = next(b for b in beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["bronnen"] if b["id"] == br["id"])
    assert x["live"] and not x["gezien"]
    assert _audit(beheer, "beeld.live", br["id"]) == 2


def test_de_controle_corrigeert_een_gemist_seintje_en_ziet_een_dode_mediadienst(beheer, media):
    from sak_api import beeld
    _aan(beheer)
    br = _bron(beheer)
    assert beeld.ronde(lambda c: {br["pad"]})["bereikbaar"]
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    assert o["mediadienst"]["stand"] == "ok"
    assert next(b for b in o["bronnen"] if b["id"] == br["id"])["live"]
    beeld.ronde(lambda c: set())
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    assert not next(b for b in o["bronnen"] if b["id"] == br["id"])["live"]

    def kapot(c):
        raise OSError("Connection refused")
    assert beeld.ronde(kapot) == {"bereikbaar": False}
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    assert o["mediadienst"]["stand"] == "kwijt" and "antwoordt niet" in o["mediadienst"]["uitleg"]


def test_alleen_de_meldkamer_en_een_drager_van_dit_evenement(beheer, media):
    tel = aanmelden(beheer, _naam())
    assert tel.get(f"/api/sak/beeld/{beheer['pid']}").status_code in (401, 403)
    r = beheer["c"].post(f"/api/sak/beeld/{beheer['pid']}/bronnen",
                         json={"naam": "B-1", "soort": "bodycam", "dragerId": str(uuid.uuid4())})
    assert r.status_code == 422
    assert beheer["c"].post(f"/api/sak/beeld/{beheer['pid']}/bronnen",
                            json={"naam": "X", "soort": "satelliet"}).status_code == 422
    br = _bron(beheer)
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{br['id']}/intrekken").status_code == 200
    _aan(beheer)
    assert _toegang(beheer["app"], br["pad"], "publish", br["sleutel"]).status_code == 401
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{br['id']}/kijken").status_code == 404


def test_bediening_zet_meerdere_camera_s_tegelijk_en_elke_staat_in_het_logboek(beheer, media):
    """Bediening (Boaz 25-12-2026): aan/uit, geluid en AI per camera, ook voor meerdere tegelijk."""
    _aan(beheer)
    a, b = _bron(beheer, naam="Ingang A"), _bron(beheer, soort="vast", naam="Ingang B")
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    rij = {x["id"]: x for x in o["bronnen"]}
    assert rij[a["id"]]["aan"] is True and rij[a["id"]]["ai"] is True and rij[b["id"]]["geluid"] is False
    r = beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/bronnen", json={"ids": [a["id"], b["id"]], "aan": False, "geluid": True})
    assert r.status_code == 200, r.text
    rij = {x["id"]: x for x in r.json()["bronnen"]}
    assert rij[a["id"]]["aan"] is False and rij[b["id"]]["aan"] is False and rij[b["id"]]["geluid"] is True
    assert _audit(beheer, "beeld.bron_gezet", a["id"]) == 1 and _audit(beheer, "beeld.bron_gezet", b["id"]) == 1
    # Uit: zenden en live kijken weigert, ook met de goede sleutel.
    assert _toegang(beheer["app"], a["pad"], "publish", a["sleutel"]).status_code == 401
    k = beheer["c"].post(f"/api/sak/beeld/bronnen/{a['id']}/kijken")
    assert k.status_code == 409 and "staat uit" in k.json()["detail"]["fout"]
    # Weer aan: zenden mag weer.
    beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/bronnen", json={"ids": [a["id"]], "aan": True})
    assert _toegang(beheer["app"], a["pad"], "publish", a["sleutel"]).status_code == 200
    # Niets te zetten, of een camera van een ander evenement: weigeren.
    assert beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/bronnen", json={"ids": [a["id"]]}).status_code == 422
    assert beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/bronnen", json={"ids": [str(uuid.uuid4())], "aan": True}).status_code == 422
    # AI per camera: de beheerder mag het.
    r = beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/bronnen", json={"ids": [b["id"]], "ai": False})
    assert r.status_code == 200 and {x["id"]: x for x in r.json()["bronnen"]}[b["id"]]["ai"] is False


def test_ingetrokken_camera_is_niet_meer_te_zetten(beheer, media):
    a = _bron(beheer, naam="Weg")
    beheer["c"].post(f"/api/sak/beeld/bronnen/{a['id']}/intrekken")
    assert beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/bronnen", json={"ids": [a["id"]], "aan": False}).status_code == 422
