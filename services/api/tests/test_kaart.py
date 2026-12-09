"""Openbare meldkaart (10-meldkaart.md) met drie niveaus (Boaz 09-12-2026)."""
import json
import os
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient

from test_meldkamer import ingelogd

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

# Ver weg van Leiden: andere tests in dezelfde database raken deze cellen niet.
LAT, LNG = 10.00070, 20.00100   # midden van één cel


def cel(lat=LAT, lng=LNG):
    from sak_api.kaart import CEL_LAT, CEL_LNG
    import math
    return f"{math.floor(lat / CEL_LAT)}:{math.floor(lng / CEL_LNG)}"


@pytest.fixture
def web(app_schoon):
    from sak_api import kaart, publiek
    kaart._cache.clear()
    publiek._tellers.clear()
    return TestClient(app_schoon)


def zet(n, lat=LAT, lng=LNG, soort="Nageroepen of gevolgd", uur_geleden=48, **velden):
    """n meldingen direct in de database, zoals de meldpagina ze maakt."""
    ids = []
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=psycopg.rows.dict_row) as c:
        p = c.execute("select p.id, p.opdrachtgever_id from ssot.project p join ssot.opdrachtgever o"
                      " on o.id = p.opdrachtgever_id where o.slug = 'minerva' and p.slug = 'sine-regno'").fetchone()
        for _ in range(n):
            mid = uuid.uuid4()
            v = {"status": "Nieuw", "verifieerbaar": False, "tekst": "[Nageroepen] geheim detail", **velden}
            c.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, tijd, bron, soort, plaats,"
                      " geo_lat, geo_lng, type, prioriteit, locatie, tekst, status, verifieerbaar, contact)"
                      " values (%s, %s, %s, now(), now() - make_interval(hours => %s), 'publiek', %s, 'onderweg', %s, %s,"
                      " 'Overlast', 'P2', 'Op straat: x', %s, %s, %s, %s)",
                      (mid, p["opdrachtgever_id"], p["id"], uur_geleden, soort, lat, lng, v["tekst"], v["status"],
                       v["verifieerbaar"], json.dumps({"anon": True})))
            ids.append(mid)
    return ids


def cellen(web, **q):
    from sak_api import kaart
    kaart._cache.clear()
    r = web.get("/api/kaart", params=q)
    assert r.status_code == 200, r.text
    return r.json(), {c["id"]: c for c in r.json()["cellen"]}


def test_elke_melding_telt_in_haar_blok_ook_een_enkele(web):
    """Boaz: geen drempel van 3 meer, elke melding telt (beslissingen.md #15)."""
    lat, lng = 10.1007, 20.1010
    voor, _ = cellen(web)
    zet(1, lat, lng)
    d, c = cellen(web)
    assert c[cel(lat, lng)]["aantal"] == 1
    assert d["totaal"] == voor["totaal"] + 1 and d["opStraat"] == voor["opStraat"] + 1


def test_verse_melding_pas_na_een_dag_op_de_kaart(web):
    """Niet laten zien waar iemand NET alleen liep: ook de tellers wachten."""
    from sak_api.kaart import VERTRAGING_UUR
    lat, lng = 10.1507, 20.1510
    voor, _ = cellen(web)
    zet(1, lat, lng, uur_geleden=1)
    d, c = cellen(web)
    assert cel(lat, lng) not in c and d["totaal"] == voor["totaal"] and d["vertragingUur"] == VERTRAGING_UUR
    zet(1, lat, lng, uur_geleden=VERTRAGING_UUR + 1)
    _, c = cellen(web)
    assert c[cel(lat, lng)]["aantal"] == 1


def test_geen_losse_melding_geen_tijd_geen_tekst_naar_buiten(web):
    ids = zet(3, 10.2007, 20.2010)
    r = web.get("/api/kaart")
    tekst = r.text
    assert "geheim detail" not in tekst and "Op straat: x" not in tekst
    assert not any(str(i) in tekst for i in ids)
    c = {x["id"]: x for x in r.json()["cellen"]}[cel(10.2007, 20.2010)]
    assert set(c) == {"id", "zuid", "west", "noord", "oost", "aantal", "niveaus", "top"}


def test_afgewezen_onwel_en_oefening_tellen_niet(web):
    lat, lng = 10.3007, 20.3010
    zet(2, lat, lng)
    zet(3, lat, lng, status="Afgewezen")
    zet(3, lat, lng, soort="Onwel")
    oefen = zet(3, lat, lng)
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        g = c.execute("select id from auth.gebruiker limit 1").fetchone()
        if g is None:
            from sak_api import auth
            auth.nieuw_account("Oefen Leider", f"o-{uuid.uuid4().hex[:6]}@voorbeeld.nl", "een-lang-wachtwoord", {"sak": "beheerder"})
            g = c.execute("select id from auth.gebruiker limit 1").fetchone()
        p = c.execute("select project_id from sak.melding where id = %s", (oefen[0],)).fetchone()
        oid = uuid.uuid4()
        c.execute("insert into sak.oefening (id, project_id, door, duur_min) values (%s, %s, %s, 30)", (oid, p[0], g[0]))
        for i in oefen:
            c.execute("insert into sak.oefen_stap (id, oefening_id, tijd, sub, locatie, tekst, verstuurd)"
                      " values (%s, %s, now(), 'Nageroepen of gevolgd', 'Op straat', 'OEFENING', now())", (i, oid))
    _, c = cellen(web)
    assert c[cel(lat, lng)]["aantal"] == 2  # alleen de 2 echte


def test_drie_niveaus_en_filter(web):
    lat, lng = 10.4007, 20.4010
    zet(1, lat, lng)                                # rauw
    zet(1, lat, lng, verifieerbaar=True)            # verifieerbaar
    te_bevestigen = zet(2, lat, lng)
    mk = ingelogd(web.app, {"sak": "meldkamer"})
    for i in te_bevestigen:
        d = mk.post(f"/api/sak/meldingen/{i}/bevestigen").json()
        assert d["bevestigd"]["naam"] == "Sam Centralist"
        assert any(l["actie"] == "bevestigd" for l in d["logboek"])
    _, c = cellen(web)
    assert c[cel(lat, lng)]["niveaus"] == {"rauw": 1, "verifieerbaar": 1, "bevestigd": 2}
    _, c = cellen(web, niveau=2)
    assert c[cel(lat, lng)]["aantal"] == 3
    _, c = cellen(web, niveau=3)
    assert c[cel(lat, lng)]["aantal"] == 2


def test_melding_met_06_is_verifieerbaar_en_blijft_dat_na_anonimiseren(web):
    mid = str(uuid.uuid4())
    r = web.post("/api/publiek/minerva/sine-regno/melding",
                 json={"id": mid, "sub": "Nageroepen of gevolgd", "plaats": "onderweg", "locatie": "",
                       "geo": {"lat": 10.5007, "lng": 20.5010}, "tekst": "volgde me",
                       "contact": {"anon": False, "naam": "Sanne", "telefoon": "0612345678"}})
    assert r.status_code == 200
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("update sak.melding set contact = '{\"anon\": true}' where id = %s", (mid,))
        assert c.execute("select verifieerbaar from sak.melding where id = %s", (mid,)).fetchone()[0] is True


def test_alleen_publieke_niet_afgewezen_melding_te_bevestigen(web):
    (afg,) = zet(1, 10.6007, 20.6010, status="Afgewezen")
    mk = ingelogd(web.app, {"sak": "meldkamer"})
    assert mk.post(f"/api/sak/meldingen/{afg}/bevestigen").status_code == 409
    assert web.post(f"/api/sak/meldingen/{afg}/bevestigen").status_code == 401


def test_openbaar_te_lezen_en_vijf_minuten_bewaard(web):
    from sak_api import kaart
    kaart._cache.clear()
    r = web.get("/api/kaart?dagen=30")
    assert r.headers["access-control-allow-origin"] == "*" and "max-age=300" in r.headers["cache-control"]
    lat, lng = 10.7007, 20.7010
    zet(3, lat, lng)
    assert cel(lat, lng) not in {c["id"] for c in web.get("/api/kaart?dagen=30").json()["cellen"]}  # uit het bewaarde antwoord
    for q in ("dagen=7", "niveau=4", "soort=Onwel"):
        assert web.get(f"/api/kaart?{q}").status_code == 422
