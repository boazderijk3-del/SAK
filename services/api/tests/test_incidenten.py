"""Incidenten, personen, verhalen, dossiers, uitvraag, gevonden voorwerpen, anonimiseren (Boaz, 08-12-2026)."""
import base64
import os
import uuid
from datetime import datetime, timedelta, timezone

import psycopg
import pytest

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

FOTO = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 32).decode()


def _incident(o, **extra):
    body = {"id": str(uuid.uuid4()), "melding": o["mid"], "titel": "Vechtpartij bar", **extra}
    r = o["mk"].post("/api/sak/incidenten", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def _los_incident(o, **extra):
    """Een incident zonder melding (de melding van opzet kan maar bij één incident)."""
    body = {"id": str(uuid.uuid4()), "project": _project(o), "titel": "Uitzetting", **extra}
    r = o["mk"].post("/api/sak/incidenten", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def _persoon(o, iid, rollen, **velden):
    r = o["mk"].post(f"/api/sak/incidenten/{iid}/personen", json={"nieuw": velden, "rollen": rollen})
    assert r.status_code == 200, r.text
    return r.json()["personen"][-1]


def _verhaal(o, iid, wie="mk", pad="sak", **body):
    return o[wie].post(f"/api/{pad}/incidenten/{iid}/verhalen", json={"id": str(uuid.uuid4()), **body})


def test_melding_omzetten_naar_incident_verwijst_en_kopieert_niet(opzet):
    i = _incident(opzet)
    assert i["nummer"].startswith(f"INC-{datetime.now().year}-") and i["status"] == "Lopend"
    assert [m["id"] for m in i["meldingen"]] == [opzet["mid"]]
    assert i["medisch"]                          # de melding is "Onwel"
    m = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert m["incident"]["nummer"] == i["nummer"] and m["logboek"][-1]["actie"] == "incident"
    # Nog een keer omzetten kan niet; hetzelfde id nog een keer is hetzelfde incident.
    r = opzet["mk"].post("/api/sak/incidenten", json={"id": str(uuid.uuid4()), "melding": opzet["mid"], "titel": "x"})
    assert r.status_code == 409 and r.json()["detail"]["incident"] == i["id"]
    assert opzet["mk"].post("/api/sak/incidenten", json={"id": i["id"], "melding": opzet["mid"], "titel": "x"}).json()["nummer"] == i["nummer"]


def test_indeling_komt_uit_de_ontologie(opzet):
    ont = opzet["mk"].get("/api/sak/ontologie").json()
    opsec = next(h for h in ont["hoofd"] if h["naam"] == "OPSEC")
    assert len(opsec["sub"]) == 8 and {r["id"] for r in ont["rollen"]} >= {"dader", "zorgvrager", "getuige"}
    i = _los_incident(opzet)
    assert not i["medisch"]
    r = opzet["mk"].patch(f"/api/sak/incidenten/{i['id']}", json={"hoofd": "OPSEC", "sub": "Bestaat niet"})
    assert r.status_code == 422
    r = opzet["mk"].patch(f"/api/sak/incidenten/{i['id']}", json={"hoofd": "OPSEC", "sub": "EHBO / Medisch", "reden": "Snijwond"})
    assert r.status_code == 200 and r.json()["medisch"] and r.json()["reden"] == "Snijwond"
    # Een andere sub maakt de reden leeg: die hoort bij de oude sub.
    r = opzet["mk"].patch(f"/api/sak/incidenten/{i['id']}", json={"sub": "Uitzetting"}).json()
    assert (r["sub"], r["reden"], r["medisch"]) == ("Uitzetting", "", False)


def test_een_persoon_kan_meer_rollen_hebben_en_heeft_per_rol_een_verhaal(opzet):
    i = _los_incident(opzet)
    p = _persoon(opzet, i["id"], ["dader", "zorgvrager"], voornaam="Piet", achternaam="Jansen",
                 vereniging="Minerva", lidnummer="12345")
    assert p["rollen"] == ["dader", "zorgvrager"] and p["naam"] == "Piet Jansen"
    onbekend = _persoon(opzet, i["id"], ["getuige"], signalement="man, rode jas")
    assert onbekend["naam"] == "Onbekend"
    # Verhaal alleen in een rol die hij heeft.
    assert _verhaal(opzet, i["id"], persoon=p["id"], rol="getuige", tekst="x").status_code == 422
    r = _verhaal(opzet, i["id"], persoon=p["id"], rol="zorgvrager", tekst="Snijwond hand", fotos=[FOTO])
    assert r.status_code == 200, r.text
    v = r.json()["verhalen"][0]
    assert v["door"] and len(v["fotoIds"]) == 1
    # Correctie = aanvulling, het origineel blijft.
    r = _verhaal(opzet, i["id"], persoon=p["id"], rol="zorgvrager", tekst="Was linkerhand", aanvullingOp=v["id"])
    assert [x["tekst"] for x in r.json()["verhalen"]] == ["Snijwond hand", "Was linkerhand"]
    with psycopg.connect(os.environ["DATABASE_URL"]) as c, pytest.raises(psycopg.errors.RaiseException):
        c.execute("update sak.verhaal set tekst = 'anders' where id = %s", (v["id"],))
    # Zorgvrager maakt het incident medisch.
    assert opzet["mk"].get(f"/api/sak/incidenten/{i['id']}").json()["medisch"]
    # Met een verhaal kun je hem niet meer ontkoppelen.
    assert opzet["mk"].delete(f"/api/sak/incidenten/{i['id']}/personen/{p['id']}").status_code == 409
    assert opzet["mk"].delete(f"/api/sak/incidenten/{i['id']}/personen/{onbekend['id']}").status_code == 200


def test_wie_in_twee_incidenten_zit_heeft_een_dossier(opzet):
    a, b = _los_incident(opzet), _los_incident(opzet)
    p = _persoon(opzet, a["id"], ["dader"], voornaam="Kees", achternaam=uuid.uuid4().hex[:6])
    assert not p["dossier"]
    gevonden = opzet["mk"].get("/api/sak/personen", params={"q": p["achternaam"]}).json()["personen"]
    assert [x["id"] for x in gevonden] == [p["id"]]
    opzet["mk"].post(f"/api/sak/incidenten/{b['id']}/personen", json={"persoon": p["id"], "rollen": ["getuige"]})
    d = opzet["mk"].get(f"/api/sak/personen/{p['id']}").json()
    assert d["dossier"] and d["incidenten"] == 2 and {i["id"] for i in d["incidentenLijst"]} == {a["id"], b["id"]}
    assert opzet["mk"].post(f"/api/sak/personen/{p['id']}/markeren", json={"gemarkeerd": True}).status_code == 422
    d = opzet["mk"].post(f"/api/sak/personen/{p['id']}/markeren", json={"gemarkeerd": True, "reden": "lokaalverbod"}).json()
    assert d["gemarkeerd"]["reden"] == "lokaalverbod"


def test_persoonsfoto_draagt_bewijs_metadata(opzet):
    i = _los_incident(opzet)
    p = _persoon(opzet, i["id"], ["dader"])
    r = opzet["mk"].post(f"/api/sak/personen/{p['id']}/foto", json={"foto": FOTO, "incident": i["id"]}).json()
    assert len(r["fotoMeta"]["sha256"]) == 64 and r["fotoMeta"]["door"] and r["fotoMeta"]["incident"] == i["id"]
    assert opzet["mk"].get(f"/api/sak/personen/{p['id']}/foto/{r['foto']}").status_code == 200


def test_wie_mag_wat_zien(opzet):
    medisch = _los_incident(opzet, hoofd="OPSEC", sub="EHBO / Medisch")
    gewoon = _los_incident(opzet, hoofd="OPSEC", sub="Uitzetting")
    zorg = _persoon(opzet, medisch["id"], ["zorgvrager"], voornaam="Lisa")
    dader = _persoon(opzet, medisch["id"], ["dader"], voornaam="Tom")
    _verhaal(opzet, medisch["id"], persoon=zorg["id"], rol="zorgvrager", tekst="hoofdwond")
    _verhaal(opzet, medisch["id"], persoon=dader["id"], rol="dader", tekst="sloeg met glas", fotos=[FOTO])
    dader_foto = opzet["mk"].get(f"/api/sak/incidenten/{medisch['id']}").json()["verhalen"][-1]["fotoIds"][0]

    # Beveiliger: niets.
    assert opzet["jan"].get("/api/mobiel/incidenten").status_code == 403
    assert opzet["jan"].get(f"/api/mobiel/incidenten/{medisch['id']}").status_code == 404
    # Teamleider: zijn project, maar zonder letsel (audit 16): geen zorgvrager, geen medisch rapport.
    opzet["mk"].patch(f"/api/sak/incidenten/{medisch['id']}", json={"rapport": {"ambulance": True, "ziekenhuis": "LUMC", "aanleiding": "glas"}})
    tl = opzet["tl"].get(f"/api/mobiel/incidenten/{medisch['id']}").json()
    assert tl["zicht"] == "teamleider" and [p["naam"] for p in tl["personen"]] == ["Tom"]
    assert [v["tekst"] for v in tl["verhalen"]] == ["sloeg met glas"] and "hoofdwond" not in str(tl) and "Lisa" not in str(tl)
    assert tl["rapport"] == {"aanleiding": "glas"}
    assert opzet["tl"].get(f"/api/mobiel/incidenten/{medisch['id']}/fotos/{dader_foto}").status_code == 200
    assert _verhaal(opzet, medisch["id"], "tl", "mobiel", persoon=zorg["id"], rol="zorgvrager", tekst="x").status_code == 403
    assert {i["id"] for i in opzet["tl"].get("/api/mobiel/incidenten").json()["incidenten"]} >= {medisch["id"], gewoon["id"]}
    # EHBO: alleen medisch, alleen de zorgvrager.
    lijst = {i["id"] for i in opzet["eva"].get("/api/mobiel/incidenten").json()["incidenten"]}
    assert medisch["id"] in lijst and gewoon["id"] not in lijst
    assert opzet["eva"].get(f"/api/mobiel/incidenten/{gewoon['id']}").status_code == 404
    e = opzet["eva"].get(f"/api/mobiel/incidenten/{medisch['id']}").json()
    assert [p["naam"] for p in e["personen"]] == ["Lisa"] and [v["tekst"] for v in e["verhalen"]] == ["hoofdwond"]
    assert e["log"] == [] and e["uitvragen"] == [] and "sloeg" not in str(e) and "vereniging" not in e["personen"][0]
    assert opzet["eva"].get(f"/api/mobiel/incidenten/{medisch['id']}/fotos/{dader_foto}").status_code == 404
    # EHBO schrijft alleen als zorgvrager.
    assert _verhaal(opzet, medisch["id"], "eva", "mobiel", persoon=dader["id"], rol="dader", tekst="x").status_code == 403
    assert _verhaal(opzet, medisch["id"], "eva", "mobiel", persoon=zorg["id"], rol="zorgvrager", tekst="verbonden").status_code == 200
    # Elke inzage staat in het logboek, één keer per vijf minuten.
    log = opzet["mk"].get(f"/api/sak/incidenten/{medisch['id']}").json()["log"]
    inzage = [l["details"]["via"] for l in log if l["actie"] == "ingezien"]
    assert sorted(inzage) == ["ehbo", "meldkamer", "teamleider"]


def test_afsluiten_vraagt_een_ingevuld_rapport_en_export_wordt_vastgelegd(opzet):
    i = _los_incident(opzet)
    r = opzet["mk"].patch(f"/api/sak/incidenten/{i['id']}", json={"status": "Afgesloten"})
    assert r.status_code == 409 and "aanleiding" in r.json()["detail"]["fout"]
    assert opzet["mk"].patch(f"/api/sak/incidenten/{i['id']}", json={"rapport": {"politie": "ja"}}).status_code == 422
    rap = {"opsteller": "Sanne de Vries", "aanleiding": "ruzie", "maatregelen": "gescheiden", "afloop": "verwijderd",
           "politie": True, "politieReg": "PL1500-2026-123", "geweld": False}
    d = opzet["mk"].patch(f"/api/sak/incidenten/{i['id']}", json={"rapport": rap, "status": "Afgesloten"}).json()
    assert d["status"] == "Afgesloten" and d["rapport"]["politieReg"] == "PL1500-2026-123" and d["rapportNodig"] == []
    e = opzet["mk"].post(f"/api/sak/incidenten/{i['id']}/export").json()
    assert e["geexporteerd"]["door"] and e["log"][-1]["actie"] == "export"
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        assert c.execute("select 1 from audit.log where actie = 'incident.export' and details->>'incident' = %s",
                         (i["id"],)).fetchone()


def test_uitvraag_vraagt_een_verslag_en_het_antwoord_staat_op_naam(opzet):
    i = _los_incident(opzet)
    r = opzet["mk"].post("/api/sak/uitvragen", json={"incident": i["id"], "aan": [opzet["jan_id"]], "vraag": "Wat zag je bij de bar?"})
    assert r.status_code == 200, r.text
    mijn = opzet["jan"].get("/api/mobiel/uitvragen").json()["uitvragen"]
    assert len(mijn) == 1 and mijn[0]["antwoord"] is None and mijn[0]["over"].startswith(i["nummer"])
    uid = mijn[0]["id"]
    assert opzet["eva"].post(f"/api/mobiel/uitvragen/{uid}", json={"gezien": "x"}).status_code == 404
    assert opzet["jan"].post(f"/api/mobiel/uitvragen/{uid}", json={}).status_code == 422
    r = opzet["jan"].post(f"/api/mobiel/uitvragen/{uid}", json={"gezien": "Twee mannen", "gedaan": "Gescheiden", "fotos": [FOTO]})
    assert r.status_code == 200, r.text
    assert opzet["jan"].post(f"/api/mobiel/uitvragen/{uid}", json={"gezien": "nog eens"}).status_code == 409
    d = opzet["mk"].get(f"/api/sak/incidenten/{i['id']}").json()
    u = d["uitvragen"][0]
    assert u["aan"] == "Jan Beveiliger" and u["antwoord"]["gezien"] == "Twee mannen" and len(u["antwoord"]["fotoIds"]) == 1
    assert opzet["mk"].get(f"/api/sak/incidenten/{i['id']}/fotos/{u['antwoord']['fotoIds'][0]}").status_code == 200
    # Ook bij een melding, en een teamleider mag het ook; een beveiliger niet.
    assert opzet["tl"].post("/api/mobiel/uitvragen", json={"melding": opzet["mid"], "aan": [opzet["jan_id"]]}).status_code == 200
    assert opzet["jan"].post("/api/mobiel/uitvragen", json={"melding": opzet["mid"], "aan": [opzet["eva_id"]]}).status_code == 403
    m = opzet["mk"].get("/api/sak/uitvragen", params={"melding": opzet["mid"]}).json()["uitvragen"]
    assert len(m) == 1 and m[0]["door"] == "Sanne de Vries"


def test_gevonden_voorwerpen_registreren_zoeken_en_meegeven(opzet):
    pid = _project(opzet)
    merk = uuid.uuid4().hex[:6]
    r = opzet["jan"].post("/api/mobiel/gevonden", json={"id": str(uuid.uuid4()), "soort": "Telefoon",
                                                        "omschrijving": f"iPhone zwart {merk}", "vindplaats": "Garderobe", "fotos": [FOTO]})
    assert r.status_code == 200, r.text
    v = r.json()
    assert v["nummer"].startswith("G-") and v["door"] == "Jan Beveiliger"
    assert opzet["jan"].post("/api/mobiel/gevonden", json={"id": str(uuid.uuid4()), "soort": "Telefoon"}).status_code == 422
    lijst = opzet["mk"].get("/api/sak/gevonden", params={"project": pid, "q": merk}).json()
    assert [x["id"] for x in lijst["gevonden"]] == [v["id"]]
    assert opzet["mk"].get("/api/sak/gevonden", params={"project": pid, "q": v["nummer"]}).json()["gevonden"][0]["id"] == v["id"]
    assert opzet["mk"].get(f"/api/sak/gevonden/{v['id']}/fotos/{v['fotoIds'][0]}").status_code == 200
    o = opzet["mk"].post(f"/api/sak/gevonden/{v['id']}/opgehaald", json={"naam": "Eigenaar", "notitie": "ID gezien", "legitimatie": "ID-kaart", "bewijs": "telefoon ontgrendeld"}).json()
    assert o["opgehaald"]["naam"] == "Eigenaar"
    assert opzet["mk"].post(f"/api/sak/gevonden/{v['id']}/opgehaald", json={"naam": "Iemand anders", "legitimatie": "Geen"}).status_code == 409
    assert v["id"] not in [x["id"] for x in opzet["mk"].get("/api/sak/gevonden", params={"project": pid, "stand": "open"}).json()["gevonden"]]


def test_anonimiseren_na_de_termijn_behalve_een_gemarkeerd_dossier(opzet):
    from sak_api import anonimiseren
    weg, blijft = _los_incident(opzet, toedracht="Piet belde 0612345678"), _los_incident(opzet)
    piet = _persoon(opzet, weg["id"], ["dader"], voornaam="Piet", achternaam="Weg")
    _verhaal(opzet, weg["id"], persoon=piet["id"], rol="dader", tekst="Piet sloeg", fotos=[FOTO])
    kees = _persoon(opzet, blijft["id"], ["dader"], voornaam="Kees", achternaam="Blijft")
    opzet["mk"].patch(f"/api/sak/incidenten/{weg['id']}", json={"rapport": {"opsteller": "Sanne de Vries", "aanleiding": "Piet sloeg"}})
    opzet["mk"].post(f"/api/sak/personen/{kees['id']}/markeren", json={"gemarkeerd": True, "reden": "herhaling"})
    oud = datetime.now(timezone.utc) - timedelta(days=500)
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("update sak.incident set tijd = %s where id = any(%s)", (oud, [weg["id"], blijft["id"]]))
        c.execute("update sak.persoon set gemaakt = %s where id = any(%s)", (oud, [piet["id"], kees["id"]]))
        # De publieke melding van opzet: vier maanden oud.
        c.execute("update sak.melding set tijd = %s where id = %s", (datetime.now(timezone.utc) - timedelta(days=125), opzet["mid"]))
    tel = anonimiseren.draai()
    assert tel["incidenten"] >= 1 and tel["personen"] >= 1 and tel["publiek"] >= 1

    w = opzet["mk"].get(f"/api/sak/incidenten/{weg['id']}").json()
    assert w["geanonimiseerd"] and w["toedracht"] == "[persoon] belde [verwijderd]"
    assert w["rapport"]["aanleiding"] == "Piet sloeg"   # audit 6: een rapport wordt nooit geanonimiseerd
    assert w["verhalen"][0]["tekst"] == "[geanonimiseerd]" and w["verhalen"][0]["fotoIds"] == []
    assert w["personen"][0]["naam"] == "Onbekend" and w["personen"][0]["rollen"] == ["dader"]   # de rol blijft voor de statistiek
    b = opzet["mk"].get(f"/api/sak/incidenten/{blijft['id']}").json()
    assert not b["geanonimiseerd"] and b["personen"][0]["naam"] == "Kees Blijft"
    m = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()
    assert m["contact"]["anon"] and "0612345678" not in str(m) and m["type"] == "Onwel"
    # Een tweede ronde doet niets meer.
    assert anonimiseren.draai()["incidenten"] == 0
    assert opzet["mk"].patch(f"/api/sak/incidenten/{weg['id']}", json={"titel": "x"}).status_code == 409


def test_jaargrens_is_1_september():
    from sak_api.anonimiseren import jaargrens
    assert jaargrens(datetime(2027, 2, 10, tzinfo=timezone.utc)).date().isoformat() == "2026-09-01"
    assert jaargrens(datetime(2027, 9, 2, tzinfo=timezone.utc)).date().isoformat() == "2027-09-01"
