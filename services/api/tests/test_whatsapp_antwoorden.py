"""WhatsApp-antwoorden en sjablonen voor op het feest (Boaz, 15-12-2026).

"als iemand naar het nummer whatsappt is die gene op het feest [...] daarom moet
het stukje bel 112 eruit. dat moet wel op de publieke site en als de meldingen
van buiten komen." Plus sjablonen voor informatie doorgeven, automatisch
antwoorden en statusupdates."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from test_gesprek import NepMeta, _bericht, _webhook, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet  # noqa: F401  (fixture)
from test_whatsapp_taken import _contact, _geen_sjablonen, _nummer, _post_ronde, _sjablonen, _uit_naar  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _ronde():
    from sak_api import melder
    melder.volg()
    _post_ronde()


def test_geen_112_in_wat_automatisch_naar_iemand_op_het_feest_gaat():
    from sak_api import gesprek, melder, whatsapp, whatsapp_taken
    automatisch = [whatsapp.BEVESTIGING, *melder.TEKST.values(),
                   *(s["components"][0]["text"] for s in whatsapp_taken.SJABLONEN)]
    assert not [t for t in automatisch if "112" in t]
    # Waar 112 wél hoort: niemand van ons bemant het nummer, of de centralist kiest het voor iemand buiten.
    assert "112" in whatsapp.ONBEMAND and "112" in gesprek.SNEL["buiten"]["tekst"]


def test_oude_standaardtekst_met_112_wordt_vervangen_een_eigen_tekst_niet():
    """Migratie 035 op een gevulde database: de oude standaard gaat eruit."""
    from sak_api.db import MIGRATIES, pool
    sql = (MIGRATIES / "035_whatsapp_antwoorden.sql").read_text()
    oud = "Dank je voor je bericht aan de beveiliging. We lezen mee en reageren zo snel mogelijk. Bij direct levensgevaar: bel 112."
    update = sql[sql.index("update sak.whatsapp"):sql.index(";", sql.index("update sak.whatsapp")) + 1]
    with pool().connection() as con:
        oorspronkelijk = con.execute("select bevestiging_tekst from sak.whatsapp where id = 1").fetchone()
        con.execute("insert into sak.whatsapp (id) values (1) on conflict do nothing")
        for tekst, verwacht in ((oud, True), ("Eigen tekst, bel 112", False)):
            con.execute("update sak.whatsapp set bevestiging_tekst = %s where id = 1", (tekst,))
            con.execute(update)
            nu = con.execute("select bevestiging_tekst from sak.whatsapp where id = 1").fetchone()["bevestiging_tekst"]
            assert ("112" not in nu) is verwacht
        from sak_api.whatsapp import BEVESTIGING
        con.execute("update sak.whatsapp set bevestiging_tekst = %s where id = 1",
                    ((oorspronkelijk or {}).get("bevestiging_tekst") or BEVESTIGING,))
        assert BEVESTIGING in sql          # migratie en code zeggen hetzelfde


def test_ontvangstbevestiging_op_het_feest_zonder_112(wa):
    mk, bh = wa["mk"], wa["bh"]
    from sak_api.whatsapp import BEVESTIGING
    bh.put("/api/sak/whatsapp/bevestiging", json={"aan": True, "tekst": BEVESTIGING})
    nr = _nummer()
    _webhook(mk.app, _bericht(nr, "Er wordt iemand lastiggevallen bij de bar"))
    _post_ronde()
    tekst = _uit_naar(nr)[-1]["text"]["body"]
    assert tekst.startswith("Dank je voor je bericht") and "112" not in tekst


def test_niet_bemand_antwoord_met_112_een_keer_per_nummer(wa):
    mk, bh, p = wa["mk"], wa["bh"], _project(wa)
    st = bh.put("/api/sak/whatsapp", json={"project": None}).json()
    assert st["project"] is None and st["onbemand"] is True and "112" in st["onbemandTekst"]
    try:
        nr = _nummer()
        _webhook(mk.app, _bericht(nr, "Hallo, is daar iemand?"))
        _webhook(mk.app, _bericht(nr, "Hallo??"))
        uit = _uit_naar(nr)
        assert len(uit) == 1 and "bel 112" in uit[0]["text"]["body"]              # niet bij elk bericht
        # Geen gesprek, niets bewaard: er is niemand die het leest.
        assert all(g["telefoon"] != "…" + nr[-4:] for g in mk.get("/api/sak/gesprekken", params={"project": p}).json()["gesprekken"])
        # Uit te zetten, en de tekst is aan te passen (alleen beheerder).
        assert mk.put("/api/sak/whatsapp/onbemand", json={"aan": False, "tekst": "x"}).status_code == 403
        assert bh.put("/api/sak/whatsapp/onbemand", json={"aan": True, "tekst": "  "}).status_code == 422
        st = bh.put("/api/sak/whatsapp/onbemand", json={"aan": False, "tekst": "Nu niemand. Bel 112 bij nood."}).json()
        assert (st["onbemand"], st["onbemandTekst"]) == (False, "Nu niemand. Bel 112 bij nood.")
        nr2 = _nummer()
        _webhook(mk.app, _bericht(nr2, "hoi"))
        assert _uit_naar(nr2) == []
    finally:
        from sak_api.whatsapp import ONBEMAND
        bh.put("/api/sak/whatsapp/onbemand", json={"aan": True, "tekst": ONBEMAND})
        bh.put("/api/sak/whatsapp", json={"project": p})


def test_eigen_statusteksten_en_het_status_sjabloon_na_24_uur(wa):
    mk, bh, nr = wa["mk"], wa["bh"], wa["nummer"]
    st = bh.get("/api/sak/whatsapp").json()
    assert set(st["statusTeksten"]) == set(st["statusStandaard"]) == set(st["statusUitleg"])
    assert bh.put("/api/sak/whatsapp/statusteksten", json={"teksten": {"bestaat": "x"}}).status_code == 422
    assert mk.put("/api/sak/whatsapp/statusteksten", json={"teksten": {}}).status_code == 403
    st = bh.put("/api/sak/whatsapp/statusteksten", json={"teksten": {
        "opgepakt": "Wij zijn ermee bezig ({nr}). {geen veld}", "afgehandeld": st["statusStandaard"]["afgehandeld"]}}).json()
    assert st["statusTeksten"]["opgepakt"] == "Wij zijn ermee bezig ({nr}). {geen veld}"
    try:
        _webhook(mk.app, _bericht(nr, "Glas op de dansvloer"))
        gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": _project(wa)}).json()["gesprekken"]
                  if g["telefoon"] == "…" + nr[-4:])
        m = mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "melding", "type": "Onveilige situatie"}).json()["melding"]
        _ronde()
        mk.post(f"/api/sak/meldingen/{m['id']}/behandelen")
        _ronde()
        assert _uit_naar(nr)[-1]["text"]["body"] == f"Wij zijn ermee bezig ({m['nummer']}). {{geen veld}}"
        # Na 24 uur stilte: het status-sjabloon, als Meta het goedkeurde.
        _sjablonen("sak_bericht", "sak_status")
        from sak_api.db import pool
        with pool().connection() as con:
            con.execute("update sak.gesprek set laatst_in = %s where id = %s", (datetime.now(timezone.utc) - timedelta(hours=25), gs["id"]))
        mk.post(f"/api/sak/meldingen/{m['id']}/oplossen", json={})
        _ronde()
        t = _uit_naar(nr)[-1]["template"]
        assert t["name"] == "sak_status"
        assert t["components"][0]["parameters"][0]["text"] == f"Je melding {m['nummer']} is afgehandeld. Dank je wel voor het melden."
    finally:
        bh.put("/api/sak/whatsapp/statusteksten", json={"teksten": {}})


def test_informatie_doorgeven_aan_een_groep(wa):
    mk, p = wa["mk"], _project(wa)
    _, piet = _contact(wa, "Piet Poets", "schoonmaak")
    _, olga = _contact(wa, "Olga Organisatie", "organisatie")
    _, sam = _contact(wa, "Sam Stroom", "stroom")
    body = {"id": str(uuid.uuid4()), "project": p, "tekst": "Nooduitgang hal 2 is dicht.\nStuur mensen via de hoofdingang.",
            "groepen": ["schoonmaak", "organisatie"]}
    # Zonder sjabloon en zonder recent bericht: zichtbaar mislukt, per persoon.
    r = mk.post("/api/sak/whatsapp/informatie", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["mislukt"] == 2 and {x["naam"] for x in r.json()["ontvangers"]} == {"Piet Poets", "Olga Organisatie"}

    _sjablonen("sak_bericht", "sak_info")
    _webhook(mk.app, _bericht(olga, "ok"))                      # Olga schreef net: vrije tekst
    body2 = body | {"id": str(uuid.uuid4())}
    r = mk.post("/api/sak/whatsapp/informatie", json=body2)
    assert r.json()["mislukt"] == 0
    assert mk.post("/api/sak/whatsapp/informatie", json=body2).json() == r.json()     # opnieuw versturen = één keer
    _post_ronde()
    t = [u for u in _uit_naar(piet) if u.get("type") == "template"][-1]["template"]
    assert t["name"] == "sak_info" and t["components"][0]["parameters"][0]["text"].startswith("Nooduitgang hal 2 is dicht. / ")
    assert _uit_naar(olga)[-1]["text"]["body"] == body["tekst"]
    assert _uit_naar(sam) == []                                 # stroom zat er niet bij
    # Het staat in het gesprek met die persoon; een antwoord komt daar binnen.
    gs = next(g for g in mk.get("/api/sak/gesprekken", params={"project": p}).json()["gesprekken"] if g["telefoon"] == "…" + piet[-4:])
    b = mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"]
    assert [x["snelknop"] for x in b if x["richting"] == "uit"][-1] == "info"
    assert mk.post("/api/sak/whatsapp/informatie", json=body | {"id": str(uuid.uuid4()), "groepen": ["kassa"]}).status_code == 422
    assert wa["jan"].post("/api/sak/whatsapp/informatie", json=body | {"id": str(uuid.uuid4())}).status_code == 403


def test_nieuwe_sjablonen_worden_bij_meta_aangevraagd(wa, monkeypatch):
    from sak_api import whatsapp_taken
    monkeypatch.setenv("WHATSAPP_WABA_ID", "1940331944")
    gevraagd = []

    def nep(methode, pad, data=None):
        if methode == "GET":
            return {"data": [{"name": n, "language": "nl", "status": "APPROVED"} for n in ("sak_bericht", "sak_taak")]}
        gevraagd.append(data)
        return {"id": "1", "status": "PENDING"}
    monkeypatch.setattr(whatsapp_taken, "_graph", nep)
    st = wa["bh"].post("/api/sak/whatsapp/sjablonen/aanvragen").json()
    assert [d["name"] for d in gevraagd] == ["sak_gesprek", "sak_inzet", "sak_dienst", "sak_info", "sak_camera", "sak_status"]
    for d in gevraagd:
        body = d["components"][0]["text"]
        assert d["category"] == "UTILITY" and not body.startswith("{{") and not body.endswith("}}") and "112" not in body
    assert {s["naam"]: s["status"] for s in st["sjablonen"]}["sak_status"] == "PENDING"
