"""Projectaccounts klaarzetten uit Excel of CSV (Boaz, 17-12-2026): de lijst zet
iedereen klaar met rol, groep, positie en roepnaam; de medewerker scant, vult
dezelfde naam in en kiest een pincode."""
import io
import os
import uuid

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from test_beheer import beheer, _persoon  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _uniek():
    return uuid.uuid4().hex[:5]


def _lees(b, inhoud: bytes):
    return b["c"].post(f"/api/sak/beheer/{b['pid']}/klaarzetten/lezen", content=inhoud,
                       headers={"content-type": "application/octet-stream"})


def _zet(b, rijen):
    return b["c"].post(f"/api/sak/beheer/{b['pid']}/klaarzetten", json={"rijen": rijen})


def _xlsx(regels) -> bytes:
    wb = Workbook()
    for r in regels:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _aanmelden(b, naam, pin="24680"):
    t = TestClient(b["app"])
    return t, t.post(f"/api/inchecken/{b['code']}/aanmelden", json={"naam": naam, "pincode": pin})


def test_csv_klaarzetten_en_aanmelden_met_dezelfde_naam_geeft_rol_en_roepnaam(beheer):
    u = _uniek()
    jan, eva = f"Jan de Vries {u}", f"Eva Bakker {u}"
    # Zoals Excel een CSV opslaat in Nederland: puntkomma, kopjes uit het roosterprogramma.
    csv = (f"Medewerker;Functie;Team;Post;Callsign;Telefoon\r\n"
           f"{jan};TL;Team {u};Ingang {u};Alfa {u[:3]};0612345678\r\n"
           f";;;;;\r\n"
           f"{eva};beveiliger;Team {u};;;\r\n").encode("cp1252")
    r = _lees(beheer, csv)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["kolommen"]["naam"] == "Medewerker" and d["genegeerd"] == ["Telefoon"]
    assert [x["regel"] for x in d["rijen"]] == [2, 4]   # lege regel overgeslagen, regelnummers zoals in Excel
    a, e = d["rijen"]
    assert a["status"] == "nieuw" and a["rol"] == "Teamleider" and a["nieuweGroep"] and a["nieuwePositie"]
    assert e["rol"] == "Beveiliger" and e["roepnaam"] is None
    # Lezen verandert niets.
    assert jan not in [p["naam"] for p in beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}").json()["personeel"]]

    z = _zet(beheer, d["rijen"])
    assert z.status_code == 200, z.text
    assert z.json()["nieuw"] == 2
    p = _persoon(beheer, jan)
    assert p["stand"] == "Klaargezet" and p["rol"] == "Teamleider" and p["groep"] == f"Team {u}"
    assert p["positie"] == f"Ingang {u}" and p["roepnaam"] == f"Alfa {u[:3]}"
    # Klaargezet = er nog niet: de meldkamer kan hem nog geen opdracht geven.
    team = beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]
    assert jan not in [x["naam"] for x in team]

    # De telefoon: dezelfde naam (andere hoofdletters, dubbele spatie), een eigen pincode.
    tel, r = _aanmelden(beheer, "  " + jan.upper().replace(" ", "  ", 1))
    assert r.status_code == 200, r.text
    ik = tel.get("/api/mobiel/ik").json()
    assert ik["naam"] == jan
    plek = ik["plekken"][0]
    assert plek["rol"] == "Teamleider" and plek["roepnaam"] == f"Alfa {u[:3]}" and plek["post"] == f"Ingang {u}"
    assert _persoon(beheer, jan)["stand"] == "Actief"
    team = beheer["c"].get("/api/sak/personeel", params={"project": beheer["pid"]}).json()["personeel"]
    assert jan in [x["naam"] for x in team]
    # Dag twee: gewoon inloggen met de gekozen pincode.
    t2 = TestClient(beheer["app"])
    assert t2.post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": jan, "pincode": "24680"}).status_code == 200
    # Een tweede keer aanmelden met die naam kan niet meer: het account is van hem.
    assert _aanmelden(beheer, jan)[1].status_code == 409


def test_wie_op_de_lijst_staat_komt_erin_ook_als_aanmelden_dicht_is(beheer):
    u = _uniek()
    naam = f"Sanne Dijk {u}"
    assert _zet(beheer, [{"naam": naam, "rol": "EHBO"}]).status_code == 200
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/toegang", json={"open": False})
    try:
        info = TestClient(beheer["app"]).get(f"/api/inchecken/{beheer['code']}").json()
        assert info["open"] is False and info["lijst"] is True
        # Nog geen pincode: inloggen zegt wat je wel moet doen.
        r = TestClient(beheer["app"]).post(f"/api/inchecken/{beheer['code']}/inloggen", json={"naam": naam, "pincode": "11111"})
        assert r.status_code == 409 and "Eerste keer" in r.json()["detail"]["fout"]
        # Een onbekende naam niet.
        _, r = _aanmelden(beheer, f"Onbekend {u}")
        assert r.status_code == 409 and "dicht" in r.json()["detail"]["fout"]
        tel, r = _aanmelden(beheer, naam)
        assert r.status_code == 200, r.text
        assert tel.get("/api/mobiel/ik").json()["plekken"][0]["rol"] == "EHBO"
    finally:
        beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/toegang", json={"open": True})


def test_xlsx_met_voornaam_en_achternaam_en_wat_niet_klopt_staat_erbij(beheer):
    u = _uniek()
    inhoud = _xlsx([
        ["Personeelslijst Sine Regno"],                         # titelregel boven de kopjes
        [],
        ["Voornaam", "Tussenvoegsel", "Achternaam", "Rol", "Roepnaam"],
        ["Piet", "van der", f"Berg {u}", "Hondengeleider", "Meldkamer"],   # dubbelzinnige rol, gereserveerde roepnaam
        ["Piet", "van der", f"Berg {u}", "Beveiliger", ""],             # dubbel
        ["Ali", None, f"Yilmaz {u}", "Evenementen beveiliger", 7],      # getal als roepnaam
    ])
    d = _lees(beheer, inhoud).json()
    a, b, c = d["rijen"]
    assert a["naam"] == f"Piet van der Berg {u}" and a["regel"] == 4
    assert a["status"] == "nieuw" and a["rol"] is None and a["roepnaam"] is None
    assert any("Hondengeleider" in m for m in a["meldingen"]) and any("gereserveerd" in m for m in a["meldingen"])
    assert b["status"] == "fout" and "regel 4" in b["meldingen"][0]
    assert c["rol"] == "Evenementen Beveiliger" and c["roepnaam"] == "7"
    # Stuurt de browser toch een foute regel mee, dan zet de server niets klaar.
    r = _zet(beheer, d["rijen"])
    assert r.status_code == 422 and "Niets klaargezet" in r.json()["detail"]["fout"]
    assert f"Ali Yilmaz {u}" not in [p["naam"] for p in beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}").json()["personeel"]]
    assert _zet(beheer, [x for x in d["rijen"] if x["status"] != "fout"]).status_code == 200
    # Zonder rol staat hij klaar; na het aanmelden is hij goud: Wacht op rol.
    _aanmelden(beheer, f"Piet van der Berg {u}")
    assert _persoon(beheer, f"Piet van der Berg {u}")["stand"] == "Wacht op rol"


def test_opnieuw_inlezen_werkt_bij_en_een_lege_cel_laat_staan_wat_er_was(beheer):
    u = _uniek()
    naam = f"Kim Jansen {u}"
    assert _zet(beheer, [{"naam": naam, "rol": "Beveiliger", "groep": f"G {u}", "roepnaam": f"Kim {u}"}]).status_code == 200
    d = _lees(beheer, f"Naam,Rol,Groep\n{naam},Teamleider,\n".encode()).json()
    assert d["rijen"][0]["status"] == "bijwerken"
    r = _zet(beheer, d["rijen"]).json()
    assert r["nieuw"] == 0 and r["bijgewerkt"] == 1
    p = _persoon(beheer, naam)
    assert p["rol"] == "Teamleider" and p["groep"] == f"G {u}" and p["roepnaam"] == f"Kim {u}" and p["stand"] == "Klaargezet"
    # Een roepnaam van een ander gaat er niet over heen.
    d = _lees(beheer, f"Naam;Roepnaam\nAnder {u};Kim {u}\n".encode()).json()
    assert d["rijen"][0]["roepnaam"] is None and "al van" in d["rijen"][0]["meldingen"][0]
    # Ingetrokken: eerst herstellen. Na herstellen staat hij weer klaar, niet actief.
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}/intrekken", json={"reden": "test"})
    d = _lees(beheer, f"Naam\n{naam}\n".encode()).json()
    assert d["rijen"][0]["status"] == "fout" and "ingetrokken" in d["rijen"][0]["meldingen"][0]
    assert _aanmelden(beheer, naam)[1].status_code == 403
    beheer["c"].post(f"/api/sak/beheer/{beheer['pid']}/personeel/{p['id']}/herstellen")
    assert _persoon(beheer, naam)["stand"] == "Klaargezet"


def test_sjabloon_leest_terug_en_een_oud_xls_of_lege_lijst_zegt_wat_er_mis_is(beheer):
    r = beheer["c"].get(f"/api/sak/beheer/{beheer['pid']}/klaarzetten/sjabloon.xlsx")
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/vnd.openxml")
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Personeel", "Rollen"] and wb["Rollen"].max_row > 10
    d = _lees(beheer, r.content).json()
    assert [x["rol"] for x in d["rijen"]] == ["Teamleider", "Beveiliger"]

    r = _lees(beheer, b"\xd0\xcf\x11\xe0" + b"\x00" * 100)
    assert r.status_code == 422 and ".xlsx" in r.json()["detail"]["fout"]
    r = _lees(beheer, b"Telefoon;Adres\n0612;Straat 1\n")
    assert r.status_code == 422 and "Naam" in r.json()["detail"]["fout"]
    r = _lees(beheer, b"Naam;Rol\n")
    assert r.status_code == 422


def test_een_teamleider_of_onbekende_mag_geen_lijst_inlezen(beheer):
    r = TestClient(beheer["app"]).post(f"/api/sak/beheer/{beheer['pid']}/klaarzetten", json={"rijen": [{"naam": "X Y"}]})
    assert r.status_code == 401
