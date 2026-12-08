"""Hulpknoppen en berichten (Boaz, 2026-12-08)."""
import os
import uuid

import pytest

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)
from test_beheer import _groep, _indelen

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _hulp(o, wie, knop, **extra):
    return o[wie].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": knop, **extra})


def _melding(o, mid):
    return o["mk"].get(f"/api/sak/meldingen/{mid}").json()


def test_rood_wordt_een_p1_melding_op_de_eigen_positie(opzet):
    r = _hulp(opzet, "jan", "rood")
    assert r.status_code == 200, r.text
    h = r.json()["hulp"][0]
    assert h["knop"] == "rood" and h["status"] == "Nieuw" and h["locatie"] == "Hoofdingang" and not h["zelfSluiten"]
    m = _melding(opzet, h["id"])
    assert (m["prioriteit"], m["type"], m["bron"], m["door"]) == ("P1", "Assistentie", "medewerker", "Jan Beveiliger")


def test_in_paniek_drie_keer_drukken_is_een_melding(opzet):
    for _ in range(3):
        _hulp(opzet, "jan", "rood")
    assert len([h for h in opzet["jan"].get("/api/mobiel/hulp").json()["hulp"] if h["knop"] == "rood"]) == 1
    # Een andere knop is wel een nieuwe melding.
    _hulp(opzet, "jan", "oranje")
    assert {h["knop"] for h in opzet["jan"].get("/api/mobiel/hulp").json()["hulp"]} == {"rood", "oranje"}


def test_oranje_en_groen_zijn_p2_en_p3(opzet):
    o = _hulp(opzet, "jan", "oranje").json()["hulp"][0]
    g = _hulp(opzet, "eva", "groen", tekst="sleutel kwijt").json()["hulp"][0]
    assert _melding(opzet, o["id"])["prioriteit"] == "P2"
    m = _melding(opzet, g["id"])
    assert m["prioriteit"] == "P3" and "sleutel kwijt" in m["tekst"]


def test_ehbo_telt_als_de_ehbo_categorie_van_de_opdrachtgever(opzet):
    h = _hulp(opzet, "jan", "ehbo").json()["hulp"][0]
    d = opzet["mk"].get(f"/api/sak/dashboard/{_project(opzet)}").json()
    assert any(l["id"] == h["id"] and l["categorie"] == "ehbo" for l in d["laatste"])


def test_rood_kan_de_medewerker_niet_zelf_sluiten(opzet):
    h = _hulp(opzet, "jan", "rood").json()["hulp"][0]
    r = opzet["jan"].post(f"/api/mobiel/hulp/{h['id']}/sluiten")
    assert r.status_code == 409
    g = _hulp(opzet, "jan", "groen").json()["hulp"]
    gid = next(x["id"] for x in g if x["knop"] == "groen")
    assert opzet["jan"].post(f"/api/mobiel/hulp/{gid}/sluiten").status_code == 200
    assert _melding(opzet, gid)["status"] == "Opgelost"


def test_sanitair_vraagt_een_reden_en_de_centralist_geeft_akkoord(opzet):
    assert _hulp(opzet, "eva", "sanitair").status_code == 422
    h = _hulp(opzet, "eva", "sanitair", reden="Eten").json()["hulp"][0]
    assert h["akkoord"] is None and h["zelfSluiten"]
    # Pauze is administratie: niet in de statistiek of de laatste meldingen.
    d = opzet["mk"].get(f"/api/sak/dashboard/{_project(opzet)}").json()
    assert all(l["id"] != h["id"] for l in d["laatste"])

    m = opzet["mk"].post(f"/api/sak/meldingen/{h['id']}/sanitair", json={"akkoord": False, "tekst": "over 10 min"}).json()
    assert m["status"] == "In behandeling"
    h = opzet["eva"].get("/api/mobiel/hulp").json()["hulp"][0]
    assert h["akkoord"]["akkoord"] is False and h["akkoord"]["tekst"] == "over 10 min"
    opzet["mk"].post(f"/api/sak/meldingen/{h['id']}/sanitair", json={"akkoord": True})
    assert opzet["eva"].get("/api/mobiel/hulp").json()["hulp"][0]["akkoord"]["akkoord"] is True
    # Het antwoord staat ook als bericht aan haar.
    tekst = [b["tekst"] for b in opzet["eva"].get("/api/mobiel/berichten").json()["berichten"]]
    assert tekst[:2] == ["Eten: akkoord", "Eten: even wachten · over 10 min"]
    assert opzet["eva"].post(f"/api/mobiel/hulp/{h['id']}/sluiten").status_code == 200
    assert _melding(opzet, h["id"])["opgelost"]["notitie"] == "Terug van pauze"


def test_sanitair_antwoord_alleen_op_een_sanitair_verzoek(opzet):
    assert opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/sanitair", json={"akkoord": True}).status_code == 409


def test_hulp_van_een_ander_kan_je_niet_sluiten(opzet):
    h = _hulp(opzet, "jan", "groen").json()["hulp"][0]
    assert opzet["eva"].post(f"/api/mobiel/hulp/{h['id']}/sluiten").status_code == 404


# ---------------------------------------------------------------- berichten

def _stuur(o, pid, aan, aan_id=None, tekst="test", prio=None):
    return o["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "aan": aan,
                                                     "aanId": aan_id, "tekst": tekst, "prioriteit": prio})


def _teksten(o, wie):
    return [b["tekst"] for b in o[wie].get("/api/mobiel/berichten").json()["berichten"]]


def test_berichten_aan_iedereen_groep_en_persoon(opzet):
    pid = _project(opzet)
    k = uuid.uuid4().hex[:6]
    gid = _groep(opzet, pid, f"Deur {k}")
    _indelen(opzet, pid, opzet["jan_id"], "Beveiliger", gid)
    assert _stuur(opzet, pid, "iedereen", tekst=f"alle {k}", prio="P1").status_code == 200
    assert _stuur(opzet, pid, "groep", gid, tekst=f"deur {k}").status_code == 200
    assert _stuur(opzet, pid, "persoon", opzet["eva_id"], tekst=f"eva {k}").status_code == 200
    jan, eva = _teksten(opzet, "jan"), _teksten(opzet, "eva")
    assert f"alle {k}" in jan and f"deur {k}" in jan and f"eva {k}" not in jan
    assert f"alle {k}" in eva and f"eva {k}" in eva and f"deur {k}" not in eva
    b = next(b for b in opzet["jan"].get("/api/mobiel/berichten").json()["berichten"] if b["tekst"] == f"deur {k}")
    assert b["aanNaam"] == f"Deur {k}" and b["vanMeldkamer"]
    ied = next(b for b in opzet["mk"].get("/api/sak/berichten", params={"project": pid}).json()["berichten"] if b["tekst"] == f"alle {k}")
    assert ied["prioriteit"] == "P1" and ied["aanNaam"] == "Iedereen"


def test_personeel_schrijft_alleen_terug_naar_de_meldkamer(opzet):
    pid = _project(opzet)
    k = uuid.uuid4().hex[:6]
    bid = str(uuid.uuid4())
    for _ in range(2):   # slecht bereik: twee keer versturen is één bericht
        assert opzet["jan"].post("/api/mobiel/berichten", json={"id": bid, "tekst": f"op post {k}"}).status_code == 200
    mk = [b for b in opzet["mk"].get("/api/sak/berichten", params={"project": pid}).json()["berichten"] if b["tekst"] == f"op post {k}"]
    assert len(mk) == 1 and mk[0]["aan"] == "meldkamer" and mk[0]["van"] == "Jan Beveiliger"
    assert f"op post {k}" in _teksten(opzet, "jan") and f"op post {k}" not in _teksten(opzet, "eva")
    # Personeel kan niet bij de meldkamer-route.
    assert _stuur({"mk": opzet["jan"]}, pid, "iedereen").status_code == 403


def test_bericht_aan_iemand_buiten_het_evenement_wordt_geweigerd(opzet):
    pid = _project(opzet)
    assert _stuur(opzet, pid, "persoon", str(uuid.uuid4())).status_code == 422
    assert _stuur(opzet, pid, "groep", str(uuid.uuid4())).status_code == 422
    assert _stuur(opzet, pid, "groep", None).status_code == 422


def test_groepen_samenvoegen_voor_een_opdracht_en_weer_splitsen(opzet):
    pid = _project(opzet)
    k = uuid.uuid4().hex[:6]
    deur, zaal = _groep(opzet, pid, f"Deur {k}"), _groep(opzet, pid, f"Zaal {k}")
    _indelen(opzet, pid, opzet["jan_id"], "Beveiliger", deur)
    _indelen(opzet, pid, opzet["eva_id"], "EHBO", zaal)
    r = opzet["mk"].post("/api/sak/samenvoegingen", json={"project": pid, "groepen": [deur, zaal], "naam": "Vechtpartij foyer"})
    assert r.status_code == 200, r.text
    sv = next(s for s in r.json()["samenvoegingen"] if deur in s["groepIds"])
    assert sv["titel"] == f"Deur {k} + Zaal {k} (Vechtpartij foyer)"
    # Een groep zit in hooguit één samenvoeging.
    assert opzet["mk"].post("/api/sak/samenvoegingen", json={"project": pid, "groepen": [deur, _groep(opzet, pid, f"X {k}")]}).status_code == 409
    assert _stuur(opzet, pid, "samen", sv["id"], tekst=f"samen {k}").status_code == 200
    assert f"samen {k}" in _teksten(opzet, "jan") and f"samen {k}" in _teksten(opzet, "eva")
    # De teamleider staat in geen van beide groepen.
    assert f"samen {k}" not in _teksten(opzet, "tl")

    r = opzet["mk"].post(f"/api/sak/samenvoegingen/{sv['id']}/splitsen")
    assert all(s["id"] != sv["id"] for s in r.json()["samenvoegingen"])
    assert _stuur(opzet, pid, "samen", sv["id"], tekst="te laat").status_code == 409
    assert _stuur(opzet, pid, "groep", deur, tekst=f"alleen deur {k}").status_code == 200
    jan, eva = _teksten(opzet, "jan"), _teksten(opzet, "eva")
    assert jan[0] == f"alleen deur {k}" and f"alleen deur {k}" not in eva
    assert "Weer gesplitst. Berichten gaan weer per groep." in eva and f"samen {k}" in eva   # na te lezen
    # Na het splitsen kunnen ze opnieuw samen.
    assert opzet["mk"].post("/api/sak/samenvoegingen", json={"project": pid, "groepen": [deur, zaal]}).status_code == 200


def test_samenvoegen_vraagt_twee_bestaande_groepen(opzet):
    pid = _project(opzet)
    g1 = _groep(opzet, pid, f"Een {uuid.uuid4().hex[:6]}")
    assert opzet["mk"].post("/api/sak/samenvoegingen", json={"project": pid, "groepen": [g1, g1]}).status_code == 422
    assert opzet["mk"].post("/api/sak/samenvoegingen", json={"project": pid, "groepen": [g1, str(uuid.uuid4())]}).status_code == 422


PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"0" * 64


def _upload(c, data):
    r = c.post("/api/berichten/media", content=data)
    assert r.status_code == 200, r.text
    return r.json()


def test_reacties_blijven_bij_het_bericht_met_foto_en_filmpje(opzet):
    pid = _project(opzet)
    rid = str(uuid.uuid4())
    opzet["mk"].post("/api/sak/berichten", json={"id": rid, "project": pid, "aan": "persoon", "aanId": opzet["jan_id"], "tekst": "Wat zie je bij de bar?"})
    foto, film = _upload(opzet["jan"], PNG), _upload(opzet["jan"], MP4)
    assert film["mime"] == "video/mp4"
    assert opzet["jan"].post("/api/berichten/media", content=b"geen beeld").status_code == 422
    # Jan reageert op het bericht, met foto en filmpje en zonder tekst.
    r = opzet["jan"].post("/api/mobiel/berichten", json={"id": str(uuid.uuid4()), "antwoordOp": rid, "media": [foto["id"], film["id"]]})
    assert r.status_code == 200, r.text
    reactie = next(b for b in r.json()["berichten"] if b["antwoordOp"] == rid)
    assert reactie["aan"] == "meldkamer" and [m["mime"] for m in reactie["media"]] == ["image/png", "video/mp4"]
    # Een bijlage hangt aan één bericht, en alleen aan een eigen upload.
    assert opzet["jan"].post("/api/mobiel/berichten", json={"id": str(uuid.uuid4()), "tekst": "x", "media": [foto["id"]]}).status_code == 422
    eigen = _upload(opzet["eva"], PNG)
    assert opzet["jan"].post("/api/mobiel/berichten", json={"id": str(uuid.uuid4()), "tekst": "x", "media": [eigen["id"]]}).status_code == 422
    # De meldkamer reageert op Jans reactie: komt in dezelfde draad, aan Jan.
    st = opzet["mk"].post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": pid, "antwoordOp": reactie["id"], "tekst": "Duidelijk, kom naar de ingang"})
    assert st.status_code == 200, st.text
    st = st.json()
    draad = [b for b in st["berichten"] if b["antwoordOp"] == rid]
    assert len(draad) == 2 and draad[0]["aanNaam"] == "Jan Beveiliger"
    # Het filmpje kan in stukjes (Safari), en Eva kan er niet bij.
    pad = f"/api/mobiel/berichten/{reactie['id']}/media/{film['id']}"
    d = opzet["jan"].get(pad, headers={"Range": "bytes=0-9"})
    assert d.status_code == 206 and d.content == MP4[:10] and d.headers["content-range"] == f"bytes 0-9/{len(MP4)}"
    assert opzet["eva"].get(pad).status_code == 404
    assert opzet["mk"].get(f"/api/sak/berichten/{reactie['id']}/media/{foto['id']}").content == PNG
