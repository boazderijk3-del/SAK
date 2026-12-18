"""Publieke meldpagina (docs/handoff/sak/09-… en acceptatietests PU3, PU7)."""
import os
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

# Kleinste geldige jpeg-kop is genoeg: de opslag kijkt naar de eerste bytes.
JPEG_B64 = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP////8="


@pytest.fixture
def klant(app_schoon):
    from sak_api import publiek
    publiek._tellers.clear()
    with TestClient(app_schoon) as tc:
        yield tc


def melding(**over):
    m = {"id": str(uuid.uuid4()), "sub": "Lastiggevallen", "plaats": "club", "locatie": "Dansvloer",
         "tekst": "man blijft aandringen", "contact": {"anon": True}}
    m.update(over)
    return m


def rij(mid):
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=psycopg.rows.dict_row) as c:
        return c.execute("select * from sak.melding where id = %s", (mid,)).fetchone()


def test_pagina_geeft_thema_en_geen_interne_ids(klant):
    d = klant.get("/api/publiek/voorbeeld/demo").json()
    assert d["opdrachtgever"] == "Voorbeeldclub" and d["thema"]["toon112"] is False
    assert [s["sub"] for s in d["soorten"]][0] == "Lastiggevallen" and len(d["soorten"]) == 8
    assert "00000000" not in str(d)


def test_onbekende_pagina_is_404(klant):
    assert klant.get("/api/publiek/voorbeeld/bestaat-niet").status_code == 404


def test_type_en_prio_komen_van_de_server(klant):
    m = melding(sub="Iets in een drankje", type="Overig", prioriteit="P3")
    r = klant.post("/api/publiek/voorbeeld/demo/melding", json=m)
    assert r.status_code == 200 and r.json()["nummer"].startswith("M-")
    x = rij(m["id"])
    assert (x["type"], x["prioriteit"], x["bron"], x["status"]) == ("Verdachte situatie", "P1", "publiek", "Nieuw")
    assert x["tekst"] == "[Iets in een drankje] man blijft aandringen"


def test_opnieuw_versturen_geeft_geen_tweede_melding(klant):
    m = melding()
    a = klant.post("/api/publiek/voorbeeld/demo/melding", json=m).json()
    b = klant.post("/api/publiek/voorbeeld/demo/melding", json=m).json()
    assert a["nummer"] == b["nummer"]
    # Kwam het eerste antwoord niet aan, dan geldt de nieuwe sleutel voor het gesprek.
    assert klant.get("/api/publiek/gesprek", headers={"X-Gesprek": b["gesprek"]}).status_code == 200
    assert klant.get("/api/publiek/gesprek", headers={"X-Gesprek": a["gesprek"]}).status_code == 404


def test_op_straat_met_pin(klant):
    m = melding(plaats="onderweg", locatie="", geo={"lat": 52.16, "lng": 4.49}, wanneer="vannacht")
    assert klant.post("/api/publiek/voorbeeld/demo/melding", json=m).status_code == 200
    x = rij(m["id"])
    assert (x["plaats"], x["geo_lat"], x["locatie"]) == ("onderweg", 52.16, "Op straat: zie kaart")
    assert x["voorval_tijd"] < x["tijd"]


def test_in_de_club_bewaart_geen_geo(klant):
    m = melding(geo={"lat": 52.16, "lng": 4.49})
    klant.post("/api/publiek/voorbeeld/demo/melding", json=m)
    assert rij(m["id"])["geo_lat"] is None


def test_verplichte_velden(klant):
    r = klant.post("/api/publiek/voorbeeld/demo/melding",
                   json=melding(plaats="onderweg", locatie="", tekst="", contact={"anon": False, "telefoon": ""}))
    assert r.status_code == 422
    assert r.json()["detail"]["fout"] == "Vul nog in: waar het was, wat je zag (of een foto), je 06-nummer."


def test_contact_wordt_bewaard_anoniem_niet(klant):
    m = melding(contact={"anon": False, "naam": "Sanne", "telefoon": "06 12345678"})
    klant.post("/api/publiek/voorbeeld/demo/melding", json=m)
    assert rij(m["id"])["contact"] == {"anon": False, "naam": "Sanne", "telefoon": "06 12345678"}
    m2 = melding(contact={"anon": True, "naam": "Sanne", "telefoon": "0612345678"})
    klant.post("/api/publiek/voorbeeld/demo/melding", json=m2)
    assert rij(m2["id"])["contact"] == {"anon": True}


def test_foto_alleen_en_geen_publieke_toegang(klant):
    m = melding(tekst="", fotos=[JPEG_B64])
    assert klant.post("/api/publiek/voorbeeld/demo/melding", json=m).status_code == 200
    x = rij(m["id"])
    assert len(x["foto_ids"]) == 1 and x["tekst"].endswith("(alleen foto)")
    # Een foto bij een melding is nooit publiek op te halen.
    assert klant.get(f"/api/publiek/media/{x['foto_ids'][0]}").status_code == 404


def test_geen_afbeelding_wordt_geweigerd(klant):
    import base64
    nep = "data:image/jpeg;base64," + base64.b64encode(b"<script>alert(1)</script>").decode()
    assert klant.post("/api/publiek/voorbeeld/demo/melding", json=melding(fotos=[nep])).status_code == 422


def test_rate_limit_vijf_per_tien_minuten(klant):
    codes = [klant.post("/api/publiek/voorbeeld/demo/melding", json=melding()).status_code for _ in range(6)]
    assert codes == [200] * 5 + [429]


def test_logboek_heeft_binnenkomst_en_is_append_only(klant):
    m = melding()
    klant.post("/api/publiek/voorbeeld/demo/melding", json=m)
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as c:
        assert c.execute("select actie from sak.melding_log where melding_id = %s", (m["id"],)).fetchone()[0] == "binnengekomen"
        with pytest.raises(psycopg.errors.RaiseException):
            c.execute("delete from sak.melding_log")


def test_nieuwe_melding_geeft_notify(klant):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as c:
        c.execute("listen melding")
        m = melding()
        klant.post("/api/publiek/voorbeeld/demo/melding", json=m)
        n = next(c.notifies(timeout=2))
        assert m["id"] in n.payload


def test_minerva_pagina_staat_klaar_na_opstarten(klant):
    d = klant.get("/api/publiek/minerva/sine-regno").json()
    assert d["thema"]["naam"] == "Minerva" and d["project"] == "Sine Regno"
    assert klant.get(d["logo"]).headers["content-type"] == "image/png"
    assert klant.get(d["sfeerfoto"]).headers["content-type"] == "image/jpeg"


def test_pu9_thema_met_te_weinig_contrast_wordt_geweigerd():
    import json
    from pathlib import Path
    from sak_api.klanten import controleer
    k = json.loads((Path(__file__).parent.parent / "klanten/minerva/klant.json").read_text())
    k["thema"]["kleur"]["primair"] = "#7fd3d6"   # lichtturquoise: wit erop is onleesbaar
    with pytest.raises(ValueError, match="contrast"):
        controleer(k)
    k["thema"]["kleur"]["primair"] = "#2f5b94"
    k["slug"] = "sak"
    with pytest.raises(ValueError, match="suite"):
        controleer(k)


def test_opnieuw_synchroniseren_maakt_geen_nieuwe_media(klant):
    from sak_api import klanten
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        voor = c.execute("select count(*) from sak.media where publiek").fetchone()[0]
    klanten.synchroniseer()
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        assert c.execute("select count(*) from sak.media where publiek").fetchone()[0] == voor


def test_minerva_meldpagina_is_alleen_voor_de_buurt(klant):
    # Boaz 18-12-2026: de QR gaat alleen naar buurtbewoners, dus geen "In de club";
    # de rest via veiliguit-veiligthuis.nl.
    d = klant.get("/api/publiek/minerva/sine-regno").json()
    t = d["thema"]
    assert t["plaatsen"] == ["onderweg"]
    assert t["verwijzing"]["url"] == "https://veiliguit-veiligthuis.nl"
    subs = [s["sub"] for s in d["soorten"]]
    assert subs[0] == "Overlast in de buurt" and "Iets in een drankje" not in subs and len(subs) == 6
    # Een melding op straat komt gewoon in de meldkamer van het project.
    m = melding(sub="Overlast in de buurt", plaats="onderweg", locatie="", geo={"lat": 52.16, "lng": 4.49})
    r = klant.post("/api/publiek/minerva/sine-regno/melding", json=m)
    assert r.status_code == 200
    assert rij(m["id"])["locatie"] == "Op straat: zie kaart"


@pytest.mark.parametrize("fout", [
    {"plaatsen": []}, {"plaatsen": ["binnen"]}, {"soorten": ["Bestaat niet"]}, {"soorten": []},
    {"verwijzing": {"tekst": "x", "url": "http://x.nl"}},
])
def test_thema_weigert_een_kapotte_buurtinstelling(fout):
    import json
    from pathlib import Path
    from sak_api import klanten
    k = json.loads((Path(klanten.MAP) / "minerva" / "klant.json").read_text())
    klanten.controleer(k)
    k["thema"].update(fout)
    with pytest.raises(ValueError):
        klanten.controleer(k)
