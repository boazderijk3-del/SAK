"""Roepnamen (callsigns): Beheer wijst ze toe, de beveiliger ziet de zijne (Boaz, 15-12-2026)."""
import json
import os

import pytest

from test_beheer import _naam, _persoon, aanmelden, beheer  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def test_elke_rol_heeft_een_patroon_in_de_ontologie():
    from sak_api import roepnamen, werkplekken
    o = roepnamen.ontologie()
    assert set(o["rollen"]) == set(werkplekken.ROLLEN), "een nieuwe rol heeft ook een roepnaampatroon nodig"
    for rol, spec in o["rollen"].items():
        x = roepnamen.voorstel(rol, None, set())
        assert x and len(x) <= roepnamen.MAX, rol


def test_voorstel_neemt_de_post_en_anders_het_eerste_vrije_nummer():
    from sak_api.roepnamen import voorstel
    assert voorstel("Beveiliger", "Deur 1", set()) == "Deur 1"
    assert voorstel("Beveiliger", "Deur 1", {"deur 1"}) == "Deur 1-2"
    assert voorstel("Beveiliger", None, {"unit 1", "unit 2"}) == "Unit 3"
    assert voorstel("EHBO", "Deur 1", set()) == "EHBO 1"           # EHBO houdt zijn eigen naam
    assert voorstel("Hoofd beveiliging", None, set()) == "Hoofd"
    assert voorstel("Hoofd beveiliging", None, {"hoofd"}) == "Hoofd 2"
    assert voorstel("Hondengeleider Speurhond", None, set()) == "Hond Z1"
    assert voorstel(None, None, set()) is None


def _plaats(b, p, rol, positie=None):
    r = b["c"].put(f"/api/sak/beheer/{b['pid']}/personeel/{p['id']}", json={"rol": rol, "positieId": positie})
    assert r.status_code == 200, r.text


def _roepnaam(b, p, x):
    return b["c"].put(f"/api/sak/beheer/{b['pid']}/personeel/{p['id']}/roepnaam", json={"roepnaam": x})


def test_toewijzen_tonen_op_de_telefoon_en_nooit_dubbel(beheer):
    a, z = _naam(), _naam()
    tel = aanmelden(beheer, a)
    aanmelden(beheer, z)
    pa, pz = _persoon(beheer, a), _persoon(beheer, z)
    _plaats(beheer, pa, "Beveiliger")
    _plaats(beheer, pz, "Beveiliger")
    roep = f"Unit {a[-6:]}"[:24]

    r = _roepnaam(beheer, pa, f"  {roep}  ")
    assert r.status_code == 200, r.text
    assert next(x for x in r.json()["personeel"] if x["id"] == pa["id"])["roepnaam"] == roep
    assert tel.get("/api/mobiel/ik").json()["plekken"][0]["roepnaam"] == roep
    team = beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]
    assert next(x for x in team if x["id"] == pa["id"])["roepnaam"] == roep

    # Dezelfde naam (ook in andere letters) bij een ander: geweigerd, met wie hem heeft.
    r = _roepnaam(beheer, pz, roep.upper())
    assert r.status_code == 409 and a in r.json()["detail"]["fout"]
    # Gereserveerd voor het hele kanaal.
    assert _roepnaam(beheer, pz, "meldkamer").status_code == 422
    assert _roepnaam(beheer, pz, "x" * 25).status_code == 422
    assert _roepnaam(beheer, pz, "Unit <3>").status_code == 422

    # Weghalen kan; daarna mag de ander hem hebben.
    assert _roepnaam(beheer, pa, None).json() is not None
    assert tel.get("/api/mobiel/ik").json()["plekken"][0]["roepnaam"] is None
    assert _roepnaam(beheer, pz, roep).status_code == 200


def test_elke_wissel_staat_in_de_auditlog_en_intrekken_maakt_hem_vrij(beheer):
    from sak_api.db import pool
    a = _naam()
    aanmelden(beheer, a)
    p = _persoon(beheer, a)
    _plaats(beheer, p, "EHBO")
    roep = f"EHBO {a[-6:]}"
    assert _roepnaam(beheer, p, roep).status_code == 200
    assert _roepnaam(beheer, p, roep + "b").status_code == 200
    r = beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}/intrekken", json={"reden": "test"})
    assert r.status_code == 200
    assert next(x for x in r.json()["personeel"] if x["id"] == p["id"])["roepnaam"] is None
    with pool().connection() as con:
        log = [(x["actie"], x["details"]) for x in con.execute(
            "select actie, details from audit.log where details->>'wie' = %s order by tijd, id", (p["id"],)).fetchall()]
    wissels = [(d["oud"], d["nieuw"]) for act, d in log if act == "beheer.roepnaam"]
    assert wissels == [(None, roep), (roep, roep + "b")]
    assert [d.get("roepnaam") for act, d in log if act == "beheer.ingetrokken"] == [roep + "b"]
    # Een ingetrokken persoon krijgt geen roepnaam.
    assert _roepnaam(beheer, p, roep).status_code == 409


def test_voorstellen_vult_alleen_wie_er_nog_geen_heeft(beheer):
    c, pid = beheer["c"], beheer["pid"]
    postnaam = f"Poort {_naam()[-6:]}"
    post = c.post(f"/api/sak/beheer/{pid}/posities", json={"naam": postnaam, "soort": "Post"}).json()
    pos = next(x for x in post["posities"] if x["naam"] == postnaam)
    a, z, w = _naam(), _naam(), _naam()
    for n in (a, z, w):
        aanmelden(beheer, n)
    pa, pz, pw = (_persoon(beheer, n) for n in (a, z, w))
    _plaats(beheer, pa, "Horeca Portier", pos["id"])
    _plaats(beheer, pz, "Hondengeleider Surveillance Hond")
    eigen = f"Eigen {a[-6:]}"
    _plaats(beheer, pw, "Support")
    assert _roepnaam(beheer, pw, eigen).status_code == 200

    r = c.post(f"/api/sak/beheer/{pid}/roepnamen/voorstellen")
    assert r.status_code == 200, r.text
    lijst = {x["id"]: x for x in r.json()["personeel"]}
    assert lijst[pa["id"]]["roepnaam"].startswith(pos["naam"])
    assert lijst[pz["id"]]["roepnaam"].startswith("Hond S")
    assert lijst[pw["id"]]["roepnaam"] == eigen          # al gezet: blijft
    namen = [x["roepnaam"].lower() for x in lijst.values() if x["roepnaam"]]
    assert len(namen) == len(set(namen))
    # Nog een keer: er valt niets meer te vullen bij deze drie.
    r2 = c.post(f"/api/sak/beheer/{pid}/roepnamen/voorstellen").json()
    assert {x["id"]: x["roepnaam"] for x in r2["personeel"]}[pz["id"]] == lijst[pz["id"]]["roepnaam"]
    assert json.dumps(c.get(f"/api/sak/beheer/{pid}/roepnamen").json()).count("Meldkamer") == 1
