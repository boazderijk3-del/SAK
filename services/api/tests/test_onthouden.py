"""Onthoud mij op dit apparaat (Boaz, 25-12-2026): na één volledige login
alleen nog de code uit de authenticator. Tegen een echte Postgres."""
import os
import uuid

import psycopg
import pyotp
import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

WW = "een-lang-wachtwoord"


@pytest.fixture
def account(app_schoon):
    from sak_api import auth
    email = f"o-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    gid, uri = auth.nieuw_account("Boaz de Rijk", email, WW, {"sak": "beheerder"})
    return gid, email, pyotp.TOTP(pyotp.parse_uri(uri).secret)


def _client():
    from sak_api.main import app
    return TestClient(app)


def _volledig(c, email, totp, onthouden=True):
    assert c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": WW}).status_code == 200
    r = c.post("/api/auth/code", json={"code": totp.now(), "onthouden": onthouden})
    assert r.status_code == 200
    return r.json()


def _sql(q, *a):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as c:
        return c.execute(q, a).fetchall()


def test_onthouden_daarna_alleen_de_code(account):
    gid, email, totp = account
    c = _client()
    assert _volledig(c, email, totp)["onthouden"] is True
    # Het wachtwoord staat nergens: alleen een hash van een eigen token.
    rij = _sql("select token_hash from auth.vertrouwd_apparaat where gebruiker_id = %s", gid)
    assert len(rij) == 1 and len(rij[0][0]) == 64
    assert c.cookies.get("sak_vertrouwd") and c.cookies.get("sak_vertrouwd") != rij[0][0]
    c.post("/api/auth/uitloggen")
    assert c.get("/api/auth/ik").json() == {"gebruiker": None}
    # Uitloggen vergeet het apparaat niet: dat is juist het gemak.
    assert c.get("/api/auth/vertrouwd").json() == {"account": {"naam": "Boaz de Rijk", "email": email}}
    r = c.post("/api/auth/vertrouwd/code", json={"code": totp.now()})
    assert r.status_code == 200 and r.json()["gebruiker"]["email"] == email
    assert c.get("/api/auth/ik").json()["gebruiker"]["naam"] == "Boaz de Rijk"
    acties = [a for (a,) in _sql("select details->>'vertrouwd' from audit.log where gebruiker_id = %s"
                                 " and actie = 'inloggen.gelukt' order by id", gid)]
    assert acties == [None, "true"]
    assert _sql("select 1 from audit.log where gebruiker_id = %s and actie = 'apparaat.onthouden'", gid)


def test_zonder_vinkje_niets_onthouden(account):
    gid, email, totp = account
    c = _client()
    assert _volledig(c, email, totp, onthouden=False)["onthouden"] is False
    assert not c.cookies.get("sak_vertrouwd")
    assert c.get("/api/auth/vertrouwd").json() == {"account": None}
    assert _sql("select 1 from auth.vertrouwd_apparaat where gebruiker_id = %s", gid) == []


def test_een_ander_apparaat_heeft_niets_aan_een_code_alleen(account):
    _, email, totp = account
    _volledig(_client(), email, totp)
    vreemd = _client()
    assert vreemd.get("/api/auth/vertrouwd").json() == {"account": None}
    r = vreemd.post("/api/auth/vertrouwd/code", json={"code": totp.now()})
    assert r.status_code == 401 and r.json()["detail"]["vergeten"] is True
    vreemd.cookies.set("sak_vertrouwd", "verzonnen", path="/api/auth")
    assert vreemd.post("/api/auth/vertrouwd/code", json={"code": totp.now()}).status_code == 401
    assert vreemd.get("/api/auth/ik").json() == {"gebruiker": None}


def test_foute_codes_blokkeren_ook_op_een_onthouden_apparaat(account):
    gid, email, totp = account
    c = _client()
    _volledig(c, email, totp)
    c.post("/api/auth/uitloggen")
    for _ in range(5):
        assert c.post("/api/auth/vertrouwd/code", json={"code": "000000"}).status_code == 401
    # Na vijf fouten ook met de goede code een kwartier dicht, net als bij het wachtwoord.
    assert c.post("/api/auth/vertrouwd/code", json={"code": totp.now()}).status_code == 401
    assert c.get("/api/auth/ik").json() == {"gebruiker": None}
    assert _sql("select geblokkeerd_tot is not null from auth.gebruiker where id = %s", gid)[0][0]
    # En dezelfde teller: het wachtwoord helpt dan ook niet.
    assert c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": WW}).status_code == 401


def test_vergeten_op_het_inlogscherm(account):
    gid, email, totp = account
    c = _client()
    _volledig(c, email, totp)
    c.post("/api/auth/uitloggen")
    assert c.delete("/api/auth/vertrouwd").json() == {"ok": True}
    assert not c.cookies.get("sak_vertrouwd")
    assert _sql("select 1 from auth.vertrouwd_apparaat where gebruiker_id = %s", gid) == []
    assert _sql("select 1 from audit.log where gebruiker_id = %s and actie = 'apparaat.vergeten'", gid)


def test_wachtwoord_gewijzigd_of_ingetrokken_dan_weer_het_wachtwoord(account):
    gid, email, totp = account
    c = _client()
    _volledig(c, email, totp)
    c.post("/api/auth/uitloggen")
    _sql("update auth.gebruiker set wachtwoord_gewijzigd = now() + interval '1 second' where id = %s returning 1", gid)
    assert c.get("/api/auth/vertrouwd").json() == {"account": None}
    assert c.post("/api/auth/vertrouwd/code", json={"code": totp.now()}).status_code == 401

    c2 = _client()
    _volledig(c2, email, totp)
    c2.post("/api/auth/uitloggen")
    _sql("update auth.gebruiker set ingetrokken = '{\"reden\": \"test\"}' where id = %s returning 1", gid)
    assert c2.post("/api/auth/vertrouwd/code", json={"code": totp.now()}).status_code == 401
    _sql("update auth.gebruiker set ingetrokken = null where id = %s returning 1", gid)


def test_verlopen_na_dertig_dagen(account):
    gid, email, totp = account
    c = _client()
    _volledig(c, email, totp)
    _sql("update auth.vertrouwd_apparaat set verloopt = now() - interval '1 minute' where gebruiker_id = %s returning 1", gid)
    assert c.get("/api/auth/vertrouwd").json() == {"account": None}


def test_projectaccount_wordt_nooit_onthouden(app_schoon):
    """Tijdelijke accounts loggen in met dienstcode + pincode; zelfs als zo'n
    account ooit via dit pad zou komen, krijgt het geen onthouden apparaat."""
    gid = uuid.uuid4()
    _sql("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, rollen, soort, project_id)"
         " select %s, 'Tijdelijk ' || left(%s::text, 6), null, 'x', '{}', 'project', id from ssot.project limit 1"
         " returning 1", gid, gid)
    from sak_api import auth
    from sak_api.db import pool
    with pool().connection() as con:
        token = auth._onthoud(con, gid, "", "")
    c = _client()
    c.cookies.set("sak_vertrouwd", token, path="/api/auth")
    assert c.get("/api/auth/vertrouwd").json() == {"account": None}


def test_accountscherm_lijst_en_alles_vergeten(account):
    gid, email, totp = account
    a, b = _client(), _client()
    _volledig(a, email, totp)
    _volledig(b, email, totp)
    lijst = a.get("/api/auth/apparaten").json()["apparaten"]
    assert len(lijst) == 2 and sum(x["huidig"] for x in lijst) == 1
    assert a.delete("/api/auth/apparaten/alle").json() == {"ok": True, "aantal": 2}
    assert a.get("/api/auth/apparaten").json() == {"apparaten": []}
    assert b.get("/api/auth/vertrouwd").json() == {"account": None}


def test_ander_toestel_afmelden_vergeet_ook_dat_apparaat(account):
    gid, email, totp = account
    a, b = _client(), _client()
    _volledig(a, email, totp, onthouden=False)
    _volledig(b, email, totp)
    ander = next(s for s in a.get("/api/auth/sessies").json()["sessies"] if not s["huidig"])
    assert a.delete(f"/api/auth/sessies/{ander['id']}").json() == {"ok": True}
    assert b.get("/api/auth/ik").json() == {"gebruiker": None}
    assert b.get("/api/auth/vertrouwd").json() == {"account": None}


def test_hooguit_tien_onthouden_apparaten(account):
    gid, email, totp = account
    for _ in range(12):
        _volledig(_client(), email, totp)
    assert _sql("select count(*) from auth.vertrouwd_apparaat where gebruiker_id = %s", gid)[0][0] == 10

