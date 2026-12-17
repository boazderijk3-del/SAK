"""Ruimtes en de superadmin (Boaz, 17-12-2026): "ik moet een super admin account
hebben om ook andere ruimtes voor andere beheerders in te richten. en ik moet er
in noodgevallen bij kunnen"."""
import os
import uuid

import psycopg
import pyotp
import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

WW = "een-lang-wachtwoord"


def _inloggen(app, email, wachtwoord, totp):
    c = TestClient(app)
    assert c.post("/api/auth/inloggen", json={"email": email, "wachtwoord": wachtwoord}).status_code == 200
    assert c.post("/api/auth/code", json={"code": totp.now()}).status_code == 200
    return c


def _account(app, rollen, superadmin=False):
    from sak_api import auth
    email = f"ruimte-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    gid, uri = auth.nieuw_account("Test Persoon", email, WW, rollen)
    totp = pyotp.TOTP(pyotp.parse_uri(uri).secret)
    if superadmin:
        with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
            con.execute("update auth.gebruiker set superadmin = false where superadmin")
            con.execute("update auth.gebruiker set superadmin = true where id = %s", (gid,))
    return {"c": _inloggen(app, email, WW, totp), "totp": totp, "email": email, "id": gid}


def _evenement(c, naam):
    r = c.post("/api/sak/opdrachtgevers", json={"naam": naam})
    assert r.status_code == 200, r.text
    o = next(x for x in r.json()["opdrachtgevers"] if x["naam"] == naam)
    r = c.post(f"/api/sak/opdrachtgevers/{o['id']}/opdrachten", json={"naam": "Feest", "datum": "2026-12-20"})
    assert r.status_code == 200, r.text
    return o["id"], r.json()["nieuw"]


@pytest.fixture
def twee(app_schoon):
    """De hoofdruimte (een beheerder van vóór de ruimtes) en een nieuwe ruimte B,
    ingericht door de superadmin, met een eigen beheerder en evenement."""
    app = app_schoon
    sa = _account(app, {"sak": "beheerder"}, superadmin=True)
    hoofd = _account(app, {"sak": "beheerder"})
    a_og, a_pid = _evenement(hoofd["c"], f"Club A {uuid.uuid4().hex[:5]}")
    naam = f"Bedrijf {uuid.uuid4().hex[:5]}"
    email = f"b-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    r = sa["c"].post("/api/sak/ruimtes", json={"naam": naam, "beheerderNaam": "Bea Beheer",
                                               "beheerderEmail": email, "code": sa["totp"].now()})
    assert r.status_code == 200, r.text
    nieuw = r.json()["beheerder"]
    totp = pyotp.TOTP(pyotp.parse_uri(nieuw["otpauth"]).secret)
    b = {"c": _inloggen(app, email, nieuw["wachtwoord"], totp), "totp": totp, "email": email, "id": nieuw["id"],
         "ruimte": r.json()["id"], "naam": naam}
    b_og, b_pid = _evenement(b["c"], f"Club B {uuid.uuid4().hex[:5]}")
    return {"app": app, "sa": sa, "hoofd": hoofd, "b": b, "a_og": a_og, "a_pid": a_pid, "b_og": b_og, "b_pid": b_pid}


def _pids(c):
    return {p["id"] for o in c.get("/api/sak/projecten").json()["opdrachtgevers"] for p in o["projecten"]}


def test_elke_meldkamerroute_heeft_een_ruimteregel(app_schoon):
    """Een nieuwe route zonder regel in ruimte.ROUTES is dicht; deze test zegt het vóór de server."""
    from sak_api import ruimte

    def wandel(routes):
        for r in routes:
            if isinstance(r, APIRoute):
                yield r
            elif hasattr(r, "original_router"):
                yield from wandel(r.original_router.routes)
            elif hasattr(r, "routes"):
                yield from wandel(r.routes)

    paden = {(m, r.path) for r in wandel(app_schoon.routes) for m in r.methods if r.path.startswith("/api/sak/")}
    assert len(paden) > 150
    zonder = sorted(p for p in paden if ruimte.regel(*p) is None)
    assert not zonder, f"geen ruimteregel in ruimte.ROUTES: {zonder}"
    oud = sorted(k for k in ruimte.ROUTES if k not in paden)
    assert not oud, f"regels voor routes die niet (meer) bestaan: {oud}"


def test_een_beheerder_ziet_alleen_zijn_eigen_ruimte(twee):
    a, b = twee["hoofd"]["c"], twee["b"]["c"]
    a_pid, b_pid = twee["a_pid"], twee["b_pid"]
    assert b_pid in _pids(b) and a_pid not in _pids(b)
    assert a_pid in _pids(a) and b_pid not in _pids(a)
    assert {o["id"] for o in b.get("/api/sak/opdrachtgevers").json()["opdrachtgevers"]} == {twee["b_og"]}
    assert twee["b_og"] not in {o["id"] for o in a.get("/api/sak/opdrachtgevers").json()["opdrachtgevers"]}

    # Een melding in A: B ziet hem nergens, ook niet met het id.
    mid = str(uuid.uuid4())
    assert a.post("/api/sak/registraties", json={"id": mid, "project": a_pid, "categorie": "roken"}).status_code == 200
    assert mid not in {m["id"] for m in b.get("/api/sak/meldingen").json()["meldingen"]}
    assert mid in {m["id"] for m in a.get("/api/sak/meldingen").json()["meldingen"]}
    assert b.get(f"/api/sak/meldingen/{mid}").status_code == 404
    assert b.post(f"/api/sak/meldingen/{mid}/behandelen").status_code == 404
    assert b.get(f"/api/sak/meldingen?project={a_pid}").status_code == 404
    assert b.get(f"/api/sak/dashboard/{a_pid}").status_code == 404
    assert b.get(f"/api/sak/beheer/{a_pid}").status_code == 404
    assert b.get(f"/api/sak/rapport/{a_pid}").status_code == 404
    assert b.put(f"/api/sak/opdrachtgevers/{twee['a_og']}/huisstijl", json={"kleur": "#203962"}).status_code == 404
    # Een evenement van A in de body.
    assert b.post("/api/sak/registraties", json={"id": str(uuid.uuid4()), "project": a_pid,
                                                "categorie": "roken"}).status_code == 404
    assert b.post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": a_pid, "aan": "iedereen",
                                             "tekst": "hallo"}).status_code == 404
    # B werkt gewoon in zijn eigen evenement.
    assert b.post("/api/sak/registraties", json={"id": str(uuid.uuid4()), "project": b_pid,
                                                "categorie": "roken"}).status_code == 200
    assert b.get(f"/api/sak/dashboard/{b_pid}").status_code == 200


def test_materiaal_is_van_het_eigen_bedrijf(twee):
    a, b = twee["hoofd"]["c"], twee["b"]["c"]
    code = uuid.uuid4().hex[:6]
    assert a.post("/api/sak/materiaal", json={"soort": "Portofoon", "codes": code}).status_code == 200
    # Hetzelfde nummer mag bij een ander bedrijf ook bestaan.
    r = b.post("/api/sak/materiaal", json={"soort": "Portofoon", "codes": code})
    assert r.status_code == 200 and r.json()["toegevoegd"] == 1
    in_b = [m for m in b.get("/api/sak/materiaal").json()["materiaal"] if m["code"] == code]
    in_a = [m for m in a.get("/api/sak/materiaal").json()["materiaal"] if m["code"] == code]
    assert len(in_a) == 1 and len(in_b) == 1 and in_a[0]["id"] != in_b[0]["id"]
    assert b.post(f"/api/sak/materiaal/{in_a[0]['id']}/kapot", json={"omschrijving": "stuk"}).status_code == 404


def test_systeem_en_whatsapp_zijn_van_de_installatie(twee):
    b = twee["b"]["c"]
    for pad in ("/api/sak/systeem", "/api/sak/whatsapp", "/api/sak/havens", "/api/sak/contact"):
        assert b.get(pad).status_code == 403, pad
    assert twee["hoofd"]["c"].get("/api/sak/systeem").status_code == 200
    assert twee["sa"]["c"].get("/api/sak/systeem").status_code == 200
    r = b.get("/api/sak/projecten").json()["ruimte"]
    assert r["naam"] == twee["b"]["naam"] and r["systeem"] is False and r["superadmin"] is False
    assert twee["hoofd"]["c"].get("/api/sak/projecten").json()["ruimte"]["systeem"] is True


def test_alleen_de_superadmin_richt_ruimtes_in(twee):
    for c in (twee["hoofd"]["c"], twee["b"]["c"]):
        assert c.get("/api/sak/ruimtes").status_code == 403
        assert c.post("/api/sak/ruimtes", json={"naam": "Nep", "beheerderNaam": "X Y",
                                                "beheerderEmail": "x@voorbeeld.nl", "code": "123456"}).status_code == 403
    sa = twee["sa"]
    o = sa["c"].get("/api/sak/ruimtes").json()
    r = next(x for x in o["ruimtes"] if x["id"] == twee["b"]["ruimte"])
    assert r["opdrachtgevers"] == 1 and [x["email"] for x in r["beheerders"]] == [twee["b"]["email"]]
    assert next(x for x in o["ruimtes"] if x["hoofd"])
    # Zonder geldige code geen ruimte, en geen dubbele naam.
    assert sa["c"].post("/api/sak/ruimtes", json={"naam": "Nog een", "beheerderNaam": "X Y",
                                                  "beheerderEmail": f"x{uuid.uuid4().hex[:6]}@voorbeeld.nl",
                                                  "code": "000000"}).status_code == 401
    assert sa["c"].post("/api/sak/ruimtes", json={"naam": twee["b"]["naam"], "beheerderNaam": "X Y",
                                                  "beheerderEmail": f"x{uuid.uuid4().hex[:6]}@voorbeeld.nl",
                                                  "code": sa["totp"].now()}).status_code == 409
    # Een bestaand account verhuist niet stil naar een nieuwe ruimte.
    assert sa["c"].post(f"/api/sak/ruimtes/{twee['b']['ruimte']}/beheerders",
                        json={"naam": "Dubbel", "email": twee["hoofd"]["email"], "code": sa["totp"].now()}).status_code == 409


def test_noodtoegang_met_reden_en_code_en_de_beheerder_ziet_het(twee):
    sa, b = twee["sa"], twee["b"]
    c = sa["c"]
    # Zonder noodtoegang: de superadmin zit in de hoofdruimte en ziet B niet.
    assert twee["b_pid"] not in _pids(c) and twee["a_pid"] in _pids(c)
    assert c.get(f"/api/sak/dashboard/{twee['b_pid']}").status_code == 404
    rid = b["ruimte"]
    assert c.post(f"/api/sak/ruimtes/{rid}/toegang", json={"reden": "Storing bij B", "code": "000000"}).status_code == 401
    assert c.post(f"/api/sak/ruimtes/{rid}/toegang", json={"reden": "", "code": sa["totp"].now()}).status_code == 422
    r = c.post(f"/api/sak/ruimtes/{rid}/toegang", json={"reden": "Storing bij B, beheerder belde", "code": sa["totp"].now()})
    assert r.status_code == 200, r.text
    assert r.json()["toegang"]["ruimte"] == b["naam"]
    # Nu in B, en alleen in B.
    assert twee["b_pid"] in _pids(c) and twee["a_pid"] not in _pids(c)
    assert c.get(f"/api/sak/dashboard/{twee['b_pid']}").status_code == 200
    stand = c.get("/api/sak/projecten").json()["ruimte"]
    assert stand["naam"] == b["naam"] and stand["noodtoegang"]["reden"] == "Storing bij B, beheerder belde"
    assert stand["systeem"] is True   # de superadmin houdt Systeem
    # De beheerder van B ziet dat de superadmin binnen is.
    t = b["c"].get("/api/sak/ruimte").json()["toegangen"]
    assert t[0]["reden"] == "Storing bij B, beheerder belde" and t[0]["lopend"] is True
    # Een opdrachtgever die de superadmin nu maakt, komt in B.
    og, pid = _evenement(c, f"Club SA {uuid.uuid4().hex[:5]}")
    assert pid in _pids(b["c"])
    # Stoppen: terug in de eigen ruimte.
    assert c.post("/api/sak/ruimtes/toegang/stoppen").json()["toegang"] is None
    assert twee["a_pid"] in _pids(c) and twee["b_pid"] not in _pids(c)
    assert b["c"].get("/api/sak/ruimte").json()["toegangen"][0]["lopend"] is False


def test_niemand_past_de_superadmin_aan(twee):
    b = twee["b"]["c"]
    # B probeert het account van de superadmin of van een beheerder van A naar zich toe te halen.
    r = b.post(f"/api/sak/beheer/{twee['b_pid']}/vast", json={"naam": "Xavier", "email": twee["sa"]["email"], "soort": "beheerder"})
    assert r.status_code == 403
    r = b.post(f"/api/sak/beheer/{twee['b_pid']}/vast", json={"naam": "Xavier", "email": twee["hoofd"]["email"], "soort": "centralist"})
    assert r.status_code == 409
    # Een nieuwe centralist van B komt in B.
    email = f"c-{uuid.uuid4().hex[:8]}@voorbeeld.nl"
    r = b.post(f"/api/sak/beheer/{twee['b_pid']}/vast", json={"naam": "Cees Centralist", "email": email, "soort": "centralist"})
    assert r.status_code == 200, r.text
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        assert con.execute("select ruimte_id from auth.gebruiker where id = %s", (r.json()["id"],)).fetchone()[0] \
            == uuid.UUID(twee["b"]["ruimte"])


def test_hooguit_een_superadmin_via_de_opdrachtregel(app_schoon):
    from sak_api import beheer
    a = _account(app_schoon, {"sak": "beheerder"})
    b = _account(app_schoon, {"sak": "beheerder"})
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.execute("update auth.gebruiker set superadmin = false where superadmin")
    assert beheer.superadmin(a["email"]) == 0
    assert beheer.superadmin(b["email"]) == 1          # er is er al een
    assert beheer.superadmin(b["email"], vervang=True) == 0
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        assert [r[0] for r in con.execute("select email from auth.gebruiker where superadmin")] == [b["email"]]
    assert b["c"].get("/api/sak/ruimtes").status_code == 200
    assert a["c"].get("/api/sak/ruimtes").status_code == 403
