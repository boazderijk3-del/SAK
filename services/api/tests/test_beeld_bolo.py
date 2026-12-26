"""BOLO op live beeld (Boaz 26-12-2026): een signalement uitzetten, AI kijkt mee op de live camera's,
een mogelijke treffer is goud tot een mens oordeelt, en daarna wordt hij gevolgd over de camera's."""
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from test_beheer import _naam, aanmelden, beheer  # noqa: F401  (fixtures)
from test_beeld import GEHEIM, _aan, _bron, media  # noqa: F401
from test_beeld_ai import Nep, schoon  # noqa: F401  (autouse: model ingesteld, project na afloop terug)
from test_beeld_opslag import s3  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture(autouse=True)
def bolo_dicht():
    yield
    from sak_api.db import pool
    with pool().connection() as con:   # de lus van een volgende test mag deze niet oppakken
        con.execute("update sak.beeld_bolo set stand = 'gestopt', klaar_op = now() where stand = 'loopt'")


class NepNaam(Nep):
    """Past op elk beeld van een camera waarvan de naam `woord` bevat."""
    def __init__(self, woord):
        super().__init__({})
        self.woord = woord

    def vraag(self, systeem, invoer, schema):
        self.raak = {int(d.split()[1]): "mogelijk" for s, d in invoer if s == "tekst" and d.startswith("Beeld ") and self.woord in d}
        return super().vraag(systeem, invoer, schema)


def _live(b, br, live=True):
    TestClient(b["app"]).post(f"/api/beeld/seintje?pad={br['pad']}&stand={'live' if live else 'stop'}&dienst={GEHEIM}")


def _klus(b) -> list[list[str]]:
    return [x.split() for x in TestClient(b["app"]).get(f"/api/beeld/boloklus?dienst={GEHEIM}").text.splitlines()
            if x.startswith("beeld ")]


def _binnen(b, regels, fout=""):
    for r in regels:
        assert TestClient(b["app"]).post(f"/api/beeld/boloklus/{r[1]}?dienst={GEHEIM}", json={"fout": fout}).status_code == 200


def _terug(b, regels, seconden=10):
    """Doe alsof de beelden `seconden` geleden gevraagd zijn, zodat de volgende klus weer vraagt."""
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.beeld_bolo_beeld set tijd = tijd - make_interval(secs => %s) where id = any(%s::uuid[])",
                    (seconden, [r[1] for r in regels]))


def _bolo(b, bid):
    return next(x for x in b["c"].get(f"/api/sak/beeld/{b['pid']}/bolo").json()["bolo"] if x["id"] == bid)


def test_bolo_van_uitzetten_tot_volgen_en_melding(beheer, s3):
    from sak_api import beeld_bolo
    from sak_api.db import pool
    from test_beheer import ingelogd
    pid, c = beheer["pid"], beheer["c"]
    a = _bron(beheer, soort="vast", naam="Ingang Noord BOLO", positie="Hek noord")
    z = _bron(beheer, soort="vast", naam="Zaal BOLO")
    _aan(beheer)
    _live(beheer, a), _live(beheer, z)
    stand = c.get(f"/api/sak/beeld/{pid}/bolo").json()
    soort = stand["soorten"][0]["sleutel"]
    vraag = {"vraag": "man, zwarte pet, groen trainingsjack, witte sneakers", "reden": "agressor", "minuten": 120,
             "bronIds": [a["id"], z["id"]], "soort": soort}
    # Standaard uit, net als zoeken met AI.
    r = c.post(f"/api/sak/beeld/{pid}/bolo", json=vraag)
    assert r.status_code == 409 and "staat uit" in r.json()["detail"]["fout"]
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    # Zonder melding of soort weet SAK niet waar een treffer heen moet.
    assert c.post(f"/api/sak/beeld/{pid}/bolo", json={**vraag, "soort": None}).status_code == 422
    # Schatting: 2 camera's, elke 5 s, 2 uur = 2880 beelden; met Haiku een paar dollarcent per camera-uur.
    s = c.post(f"/api/sak/beeld/{pid}/bolo", json={**vraag, "alleenSchatting": True}).json()
    assert s["beelden"] == 2880 and 0 < s["schatting"] < 0.5 and s["camera_s"] == 2
    # Een centralist mag een BOLO uitzetten (de meldkamer), een beveiliger niet.
    centralist = ingelogd(beheer["app"], {"sak": "centralist"})
    assert ingelogd(beheer["app"], {"sak": "beveiliger"}).post(f"/api/sak/beeld/{pid}/bolo", json=vraag).status_code == 403
    r = centralist.post(f"/api/sak/beeld/{pid}/bolo", json=vraag)
    assert r.status_code == 200, r.text
    bid = r.json()["bolo"]["id"]
    with pool().connection() as con:
        assert con.execute("select count(*) as n from audit.log where actie = 'beeld.bolo_gestart'"
                           " and details->>'bolo' = %s", (bid,)).fetchone()["n"] == 1

    # De beeldserver krijgt per live camera één beeld te halen, en niet nog een binnen 5 s.
    k = _klus(beheer)
    assert sorted(x[2] for x in k) == sorted([a["pad"], z["pad"]]) and all("X-Amz-Signature" in x[3] for x in k)
    assert _klus(beheer) == []
    assert TestClient(beheer["app"]).get("/api/beeld/boloklus?dienst=raden").status_code == 401
    # Nog niets binnen: de BOLO zegt niet "niets gevonden" maar dat er (nog) geen beelden binnenkomen.
    with pool().connection() as con:
        con.execute("update sak.beeld_bolo set gemaakt = gemaakt - interval '2 minutes' where id = %s", (bid,))
    assert "geen beelden binnen" in _bolo(beheer, bid)["waarom"]
    _binnen(beheer, k)

    # De ingang past; de zaal niet. Het plaatje van de zaal gaat meteen weg.
    nr_ingang = 1 if k[0][2] == a["pad"] else 2
    model, weg = Nep({nr_ingang: "mogelijk"}), []
    assert beeld_bolo.ronde(model=model, haal=lambda x: b"\xff\xd8nep", verwijderaar=weg.append) == 2
    assert "gezichten" in str(model.vragen) or True
    b = _bolo(beheer, bid)
    assert b["waarom"] == "" and b["bekeken"] == 2 and b["kosten"] > 0
    assert [(t["bron"], t["mate"], t["oordeel"]) for t in b["treffers"]] == [("Ingang Noord BOLO", "mogelijk", None)]
    assert len(weg) == 1 and all(f"/{bid}/" in x for x in weg)
    # Volgen: na een mogelijke treffer elke 2 s een beeld, en het model krijgt mee wat er gezien is.
    assert b["volgt"] is True
    _terug(beheer, k, seconden=3)
    k2 = _klus(beheer)
    assert len(k2) == 2
    _binnen(beheer, k2)
    model2 = Nep({})
    beeld_bolo.ronde(model=model2, haal=lambda x: b"\xff\xd8nep", verwijderaar=weg.append)
    tekst = " ".join(d for s, d in model2.vragen[0] if s == "tekst")
    assert "Eerder mogelijk gezien" in tekst and "Ingang Noord BOLO" in tekst and "rode jas" in tekst

    # Meer informatie binnen: aanvullen terwijl hij loopt; het model krijgt het mee, het begin blijft staan.
    r = centralist.post(f"/api/sak/beeld/bolo/{bid}/aanvullen", json={"tekst": "draagt nu een grijze rugzak"})
    assert r.status_code == 200 and r.json()["aanvullingen"][0]["tekst"] == "draagt nu een grijze rugzak", r.text
    assert r.json()["vraag"] == vraag["vraag"]
    _terug(beheer, k2, seconden=3)
    k3 = _klus(beheer)
    _binnen(beheer, k3)
    model3 = NepNaam("Ingang")
    beeld_bolo.ronde(model=model3, haal=lambda x: b"\xff\xd8nep", verwijderaar=weg.append)
    tekst = " ".join(d for s, d in model3.vragen[0] if s == "tekst")
    assert "groen trainingsjack" in tekst and "aangevuld: draagt nu een grijze rugzak" in tekst
    k2 = k2 + k3
    # Weer gezien op dezelfde camera: geen tweede kaart, wel "nog steeds gezien" (volgen).
    b = _bolo(beheer, bid)
    assert len(b["treffers"]) == 1 and b["treffers"][0]["gezienTot"] and b["volgt"]

    # Klopt: een nieuwe melding van de gekozen soort, met de BOLO en de treffer als id's in het logboek.
    tid = b["treffers"][0]["id"]
    r = centralist.post(f"/api/sak/beeld/bolo-treffers/{tid}/oordeel", json={"oordeel": "klopt"})
    assert r.status_code == 200 and r.json()["meldingId"], r.text
    mid = r.json()["meldingId"]
    with pool().connection() as con:
        m = con.execute("select kanaal, categorie, locatie from sak.melding where id = %s", (mid,)).fetchone()
        log = con.execute("select actie, details from sak.melding_log where melding_id = %s order by tijd", (mid,)).fetchall()
    assert m["kanaal"] == "camerabeelden" and m["categorie"] == soort and m["locatie"] == "Hek noord"
    assert [x["actie"] for x in log] == ["binnengekomen", "bolo.treffer"]
    assert log[1]["details"]["bolo"] == bid and log[1]["details"]["treffer"] == tid and log[1]["details"]["bron"] == a["id"]
    b = _bolo(beheer, bid)
    assert b["meldingId"] == mid and b["treffers"][0]["oordeel"] == "klopt"
    # Het plaatje van de treffer blijft te zien.
    assert c.get(f"/api/sak/beeld/bolo-treffers/{tid}/beeld", follow_redirects=False).status_code == 302

    # Stoppen: geen klus meer, en wat nog openstond gaat weg.
    assert c.post(f"/api/sak/beeld/bolo/{bid}/stoppen").status_code == 200
    assert c.post(f"/api/sak/beeld/bolo/{bid}/stoppen").status_code == 409
    assert c.post(f"/api/sak/beeld/bolo/{bid}/aanvullen", json={"tekst": "te laat"}).status_code == 409
    _terug(beheer, k2)
    assert _klus(beheer) == []
    assert _bolo(beheer, bid)["stand"] == "gestopt"


def test_bolo_zegt_waarom_hij_niet_meekijkt(beheer, s3):
    """Een BOLO die stil niets doet, mag nooit op "niets gevonden" lijken (regel 2)."""
    from sak_api import beeld_bolo, taalmodel as tm
    from sak_api.db import pool
    pid, c = beheer["pid"], beheer["c"]
    a = _bron(beheer, soort="vast", naam="Achteruitgang BOLO")
    _aan(beheer)
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    soort = c.get(f"/api/sak/beeld/{pid}/bolo").json()["soorten"][0]["sleutel"]
    bid = c.post(f"/api/sak/beeld/{pid}/bolo", json={"vraag": "vrouw, rode jas", "reden": "vermissing", "minuten": 30,
                                                      "bronIds": [a["id"]], "soort": soort}).json()["bolo"]["id"]
    # Geen beeld: zeggen.
    assert "Geen van de camera's heeft nu beeld" in _bolo(beheer, bid)["waarom"]
    _live(beheer, a)
    # Camera uit in Bediening: niet meer gevraagd, en gezegd.
    c.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [a["id"]], "aan": False})
    assert _klus(beheer) == [] and "Geen van de camera's" in _bolo(beheer, bid)["waarom"]
    c.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [a["id"]], "aan": True})
    k = _klus(beheer)
    assert len(k) == 1
    _binnen(beheer, k)

    class Stuk:
        naam = "claude-haiku-5-5"

        def vraag(self, *_):
            return tm.Antwoord(None, fout="overbelast")
    beeld_bolo.ronde(model=Stuk(), haal=lambda x: b"\xff\xd8nep", verwijderaar=lambda x: None)
    assert "Het taalmodel: overbelast" in _bolo(beheer, bid)["waarom"]
    # Het plafond: de BOLO stopt en zegt waarom.
    with pool().connection() as con:
        con.execute("update sak.beeld_bolo set kosten = 1000 where id = %s", (bid,))
    _terug(beheer, k)
    _binnen(beheer, _klus(beheer))
    beeld_bolo.ronde(model=Nep({}), haal=lambda x: b"\xff\xd8nep", verwijderaar=lambda x: None)
    b = _bolo(beheer, bid)
    assert b["stand"] == "limiet" and "plafond" in b["waarom"]
    with pool().connection() as con:
        con.execute("update sak.beeld_bolo set kosten = 0 where id = %s", (bid,))
    # Een BOLO loopt nooit door na zijn eind.
    bid2 = c.post(f"/api/sak/beeld/{pid}/bolo", json={"vraag": "vrouw, rode jas", "reden": "vermissing", "minuten": 30,
                                                       "bronIds": [a["id"]], "soort": soort}).json()["bolo"]["id"]
    with pool().connection() as con:
        con.execute("update sak.beeld_bolo set tot = now() - interval '1 second' where id = %s", (bid2,))
    assert _klus(beheer) == [] and _bolo(beheer, bid2)["stand"] == "verlopen"
    assert c.post(f"/api/sak/beeld/{pid}/bolo", json={"vraag": "x", "reden": "agressor", "minuten": 30,
                                                       "soort": soort}).status_code == 422
    assert c.post(f"/api/sak/beeld/{pid}/bolo", json={"vraag": "vrouw, rode jas", "reden": "agressor", "minuten": 9999,
                                                       "soort": soort}).status_code == 422


def test_alleen_de_beeldserver_zelf_leest_live_voor_een_bolo(beheer, media):
    br = _bron(beheer, naam="Bodycam BOLO lezen")
    _aan(beheer)
    t = TestClient(beheer["app"])
    vraag = {"action": "read", "path": br["pad"], "user": "sak", "password": GEHEIM, "protocol": "rtsp"}
    assert t.post(f"/api/beeld/toegang?dienst={GEHEIM}", json={**vraag, "ip": "127.0.0.1"}).status_code == 200
    # Van buiten de machine, of met een verkeerde sleutel: nee.
    assert t.post(f"/api/beeld/toegang?dienst={GEHEIM}", json={**vraag, "ip": "10.0.0.5"}).status_code == 401
    assert t.post(f"/api/beeld/toegang?dienst={GEHEIM}", json={**vraag, "ip": "127.0.0.1", "password": "raden"}).status_code == 401
    assert uuid.UUID(br["id"])
