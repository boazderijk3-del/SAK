"""Inloggen tegen een echte Postgres. Geen nep-database: het gedrag dat hier
telt (blokkade, append-only log, sessies) zit juist in de database.

Draaien: DATABASE_URL=postgresql://... pytest
"""
import os
import uuid

import psycopg
import pyotp
import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture(scope="module")
def klant():
    # Elke testrun een schone database: schema's weg, migraties opnieuw.
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as c:
        c.execute("drop schema if exists auth cascade; drop schema if exists audit cascade;"
                  " drop table if exists public.migratie")
    from sak_api.main import app
    with TestClient(app) as tc:
        yield tc


@pytest.fixture
def account(klant):
    from sak_api import auth
    email = f"t-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    _, uri = auth.nieuw_account("M. de Vries", email, "een-lang-wachtwoord", {"sak": "meldkamer"})
    geheim = pyotp.parse_uri(uri).secret
    return email, pyotp.TOTP(geheim)


def test_gezond(klant):
    assert klant.get("/api/gezond").json() == {"ok": True}


def test_volledig_inloggen_en_uitloggen(klant, account):
    email, totp = account
    klant.cookies.clear()
    assert klant.get("/api/auth/ik").json() == {"gebruiker": None}
    r = klant.post("/api/auth/inloggen", json={"email": email.upper(), "wachtwoord": "een-lang-wachtwoord"})
    assert r.json() == {"stap": "twofa"}
    # Na alleen het wachtwoord ben je NIET ingelogd.
    assert klant.get("/api/auth/ik").json() == {"gebruiker": None}
    r = klant.post("/api/auth/code", json={"code": totp.now()})
    assert r.status_code == 200
    ik = klant.get("/api/auth/ik").json()["gebruiker"]
    assert ik["naam"] == "M. de Vries" and ik["rollen"] == {"sak": "meldkamer"}
    klant.post("/api/auth/uitloggen")
    assert klant.get("/api/auth/ik").json() == {"gebruiker": None}


def test_onbekend_adres_en_fout_wachtwoord_zeggen_hetzelfde(klant, account):
    email, _ = account
    a = klant.post("/api/auth/inloggen", json={"email": "bestaat-niet@voorbeeld.nl", "wachtwoord": "x"})
    b = klant.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "fout"})
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json()


def test_blokkade_na_vijf_fouten_ook_met_goed_wachtwoord(klant, account):
    email, _ = account
    for _ in range(5):
        klant.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "fout"})
    r = klant.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "een-lang-wachtwoord"})
    assert r.status_code == 401


def test_foute_code_logt_niet_in(klant, account):
    email, _ = account
    klant.cookies.clear()
    klant.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "een-lang-wachtwoord"})
    assert klant.post("/api/auth/code", json={"code": "000000"}).status_code == 401
    assert klant.get("/api/auth/ik").json() == {"gebruiker": None}


def test_auditlog_is_append_only(klant):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as c:
        assert c.execute("select count(*) from audit.log").fetchone()[0] > 0
        with pytest.raises(psycopg.errors.RaiseException):
            c.execute("delete from audit.log")


def test_ander_toestel_afmelden(klant, account):
    from fastapi.testclient import TestClient
    from sak_api.main import app
    email, totp = account
    def log_in(c):
        c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": "een-lang-wachtwoord"})
        assert c.post("/api/auth/code", json={"code": totp.now()}).status_code == 200
    a, b = TestClient(app), TestClient(app)
    log_in(a)
    # Dezelfde TOTP-code binnen hetzelfde venster mag hier: het zijn twee
    # toestellen van één persoon in één test.
    log_in(b)
    lijst = a.get("/api/auth/sessies").json()["sessies"]
    assert len(lijst) == 2 and sum(s["huidig"] for s in lijst) == 1
    ander = next(s for s in lijst if not s["huidig"])
    assert a.delete(f"/api/auth/sessies/{ander['id']}").json() == {"ok": True}
    assert b.get("/api/auth/ik").json() == {"gebruiker": None}
    assert a.get("/api/auth/ik").json()["gebruiker"] is not None
