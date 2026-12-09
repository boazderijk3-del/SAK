"""Meldkamer-API (acceptatietests M2, M3, en de afhandeling)."""
import os
import uuid

import pyotp
import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def ingelogd(app, rollen):
    from sak_api import auth
    email = f"mk-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    _, uri = auth.nieuw_account("Sam Centralist", email, "een-lang-wachtwoord", rollen)
    c = TestClient(app)
    c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "een-lang-wachtwoord"})
    assert c.post("/api/auth/code", json={"code": pyotp.TOTP(pyotp.parse_uri(uri).secret).now()}).status_code == 200
    return c


@pytest.fixture
def mk(app_schoon):
    return ingelogd(app_schoon, {"sak": "meldkamer"})


@pytest.fixture
def publiek_melding(app_schoon):
    from sak_api import publiek
    publiek._tellers.clear()
    c = TestClient(app_schoon)
    mid = str(uuid.uuid4())
    r = c.post("/api/publiek/minerva/sine-regno/melding",
               json={"id": mid, "sub": "Onwel", "plaats": "club", "locatie": "Toiletten", "tekst": "meisje onwel",
                     "contact": {"anon": False, "naam": "Sanne", "telefoon": "0612345678"}})
    assert r.status_code == 200
    return mid


def test_zonder_login_of_zonder_sak_rol_geen_toegang(app_schoon):
    assert TestClient(app_schoon).get("/api/sak/meldingen").status_code == 401
    alleen_phylax = ingelogd(app_schoon, {"phylax": "onderzoeker"})
    assert alleen_phylax.get("/api/sak/meldingen").status_code == 403


def test_m2_publieke_melding_staat_bovenaan(mk, publiek_melding):
    lijst = mk.get("/api/sak/meldingen").json()["meldingen"]
    m = lijst[0]
    assert m["id"] == publiek_melding
    assert (m["bron"], m["type"], m["prioriteit"], m["status"], m["melder"]) == ("publiek", "Onwel", "P1", "Nieuw", "Sanne")
    assert "telefoon" not in str(m)  # nummer alleen in het detail


def test_projecten_bevat_sine_regno(mk):
    namen = [p["naam"] for o in mk.get("/api/sak/projecten").json()["opdrachtgevers"] for p in o["projecten"]]
    assert "Sine Regno" in namen


def test_m3_in_behandeling_nemen_staat_in_tijdlijn_met_wie(mk, publiek_melding):
    d = mk.post(f"/api/sak/meldingen/{publiek_melding}/behandelen").json()
    assert d["status"] == "In behandeling" and d["inBehandeling"]["naam"] == "Sam Centralist"
    assert [(l["actie"], l["door"]) for l in d["logboek"]] == [("binnengekomen", None), ("in_behandeling", "Sam Centralist")]
    assert d["contact"]["telefoon"] == "0612345678"


def test_twee_keer_aannemen_geeft_409_met_naam(app_schoon, mk, publiek_melding):
    ander = ingelogd(app_schoon, {"sak": "meldkamer"})
    assert mk.post(f"/api/sak/meldingen/{publiek_melding}/behandelen").status_code == 200
    r = ander.post(f"/api/sak/meldingen/{publiek_melding}/behandelen")
    assert r.status_code == 409 and "Sam Centralist" in r.json()["detail"]["fout"]


def test_oplossen_vraagt_een_notitie_en_sluit_af(mk, publiek_melding):
    assert mk.post(f"/api/sak/meldingen/{publiek_melding}/oplossen", json={"notitie": "  "}).status_code == 422
    d = mk.post(f"/api/sak/meldingen/{publiek_melding}/oplossen", json={"notitie": "EHBO ter plaatse, opgehaald"}).json()
    assert d["status"] == "Opgelost" and d["opgelost"]["notitie"] == "EHBO ter plaatse, opgehaald"
    assert d["inBehandeling"] is not None
    assert mk.post(f"/api/sak/meldingen/{publiek_melding}/behandelen").status_code == 409


def test_afwijzen_alleen_open_publieke_melding(mk, publiek_melding):
    d = mk.post(f"/api/sak/meldingen/{publiek_melding}/afwijzen").json()
    assert d["status"] == "Afgewezen" and d["logboek"][-1]["actie"] == "afgewezen"


def test_foto_alleen_ingelogd_en_alleen_bij_de_eigen_melding(app_schoon, mk):
    from sak_api import publiek
    publiek._tellers.clear()
    mid = str(uuid.uuid4())
    TestClient(app_schoon).post("/api/publiek/minerva/sine-regno/melding", json={
        "id": mid, "sub": "Iets anders", "plaats": "club", "tekst": "", "contact": {"anon": True},
        "fotos": ["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP////8="]})
    fid = mk.get(f"/api/sak/meldingen/{mid}").json()["fotoIds"][0]
    assert mk.get(f"/api/sak/meldingen/{mid}/fotos/{fid}").headers["content-type"] == "image/jpeg"
    assert TestClient(app_schoon).get(f"/api/sak/meldingen/{mid}/fotos/{fid}").status_code == 401
    assert mk.get(f"/api/sak/meldingen/{uuid.uuid4()}/fotos/{fid}").status_code == 404


def test_hartslag_komt_ook_als_er_steeds_meldingen_binnenkomen(app_schoon, monkeypatch):
    """Eerder kwam de hartslag alleen na een STIL venster. Een melding vlak voor
    het eind van het venster begon het opnieuw, en dan zat er tot 2 x HARTSLAG
    tussen twee hartslagen: te krap voor de 25 s-grens van de client."""
    import asyncio, time
    import psycopg
    from sak_api import meldkamer
    from sak_api.db import database_url

    monkeypatch.setattr(meldkamer, "HARTSLAG", 0.5)

    class Verzoek:
        async def is_disconnected(self):
            return False

    async def scenario():
        antwoord = await meldkamer.stroom(Verzoek(), {"id": "x"})
        it = antwoord.body_iterator
        assert "hallo" in await it.__anext__()
        stop = time.monotonic() + 2.2

        async def blijf_melden():
            con = await psycopg.AsyncConnection.connect(database_url(), autocommit=True)
            while time.monotonic() < stop:
                await con.execute("select pg_notify('melding', '{}')")
                await asyncio.sleep(0.15)
            await con.close()

        melder = asyncio.create_task(blijf_melden())
        slagen = []
        while time.monotonic() < stop:
            if "hartslag" in await it.__anext__():
                slagen.append(time.monotonic())
        await melder
        await it.aclose()
        return slagen

    slagen = asyncio.run(scenario())
    assert len(slagen) >= 3, slagen
    assert max(b - a for a, b in zip(slagen, slagen[1:])) < 0.9


def test_notitie_toevoegen_staat_in_logboek_met_wie(mk, publiek_melding):
    d = mk.post(f"/api/sak/meldingen/{publiek_melding}/notities", json={"tekst": "Vriendin is bij haar, EHBO onderweg", "via": "Portofoon"}).json()
    l = d["logboek"][-1]
    assert (l["actie"], l["door"], l["details"]["tekst"]) == ("notitie", "Sam Centralist", "Vriendin is bij haar, EHBO onderweg")
    assert mk.post(f"/api/sak/meldingen/{publiek_melding}/notities", json={"tekst": "   ", "via": "Portofoon"}).status_code == 422
    # Herkomst is verplicht: hoe kwam de informatie binnen (Boaz 09-12-2026).
    assert l["details"]["via"] == "Portofoon"
    assert mk.post(f"/api/sak/meldingen/{publiek_melding}/notities", json={"tekst": "zonder herkomst"}).status_code == 422
