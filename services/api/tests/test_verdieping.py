"""Verdieping bij de hulpknop (Boaz, 10-12-2026; verdieping.py)."""
import math
import os
import uuid

import pytest

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")

H = 3.5   # verdiepinghoogte in de tests


def druk(ref: float, verdiepingen: float, afwijking: float = 0.0) -> float:
    """Wat een telefoon leest die `verdiepingen` boven de referentie ligt, met een eigen afwijking."""
    from sak_api.verdieping import SCHAAL_M
    return ref * math.exp(-verdiepingen * H / SCHAAL_M) + afwijking


# ---------------------------------------------------------------- de rekensom

def test_bereken_haalt_weer_en_afwijking_van_de_telefoon_eruit():
    from sak_api.verdieping import bereken
    # Ijken op de begane grond: de telefoon leest 0,6 hPa te laag (zou 1,3 verdieping "hoger" lijken).
    ijk = {"verdieping": 0, "ref_hpa": 1013.0, "hpa": 1013.0 - 0.6}
    # Uren later is het weer 1,2 hPa gezakt (bijna drie verdiepingen) en staat hij op 3.
    u = bereken(hpa=druk(1011.8, 3, -0.6), ref_hpa=1011.8, ijk=ijk, ref_verdieping=0, hoogte_m=H, laagste=0, hoogste=4)
    assert (u["verdieping"], u["of"], u["zeker"]) == (3, None, True)


def test_bereken_tussen_twee_verdiepingen_noemt_ze_allebei():
    from sak_api.verdieping import bereken
    ijk = {"verdieping": 0, "ref_hpa": 1013.0, "hpa": 1013.0}
    u = bereken(hpa=druk(1013.0, 1.5), ref_hpa=1013.0, ijk=ijk, ref_verdieping=0, hoogte_m=H, laagste=0, hoogste=4)
    assert {u["verdieping"], u["of"]} == {1, 2} and not u["zeker"]


def test_bereken_buiten_het_gebouw_is_onbekend_en_zegt_waarom():
    from sak_api.verdieping import bereken
    ijk = {"verdieping": 0, "ref_hpa": 1013.0, "hpa": 1013.0}
    u = bereken(hpa=druk(1013.0, 9), ref_hpa=1013.0, ijk=ijk, ref_verdieping=0, hoogte_m=H, laagste=0, hoogste=4)
    assert u["verdieping"] is None and "buiten het gebouw" in u["uitleg"]


def test_bereken_met_referentie_op_een_andere_verdieping():
    from sak_api.verdieping import bereken
    # Referentie op de 2e; ijken op de begane grond; nu op de 4e.
    ijk = {"verdieping": 0, "ref_hpa": 1013.0, "hpa": druk(1013.0, -2, 0.3)}
    u = bereken(hpa=druk(1012.0, 2, 0.3), ref_hpa=1012.0, ijk=ijk, ref_verdieping=2, hoogte_m=H, laagste=0, hoogste=4)
    assert (u["verdieping"], u["zeker"]) == (4, True)


# ---------------------------------------------------------------- de keten

def _schoon(pid):
    from sak_api.db import pool
    with pool().connection() as con:
        for t in ("luchtdruk_referentie", "luchtdruk_ijk", "ijkvenster"):
            con.execute(f"delete from sak.{t} where project_id = %s", (pid,))


def _aan(o, pid, aan=True, **extra):
    body = {"aan": aan, "laagste": 0, "hoogste": 4, "hoogteM": H, "referentieGebruiker": o["tl_id"],
            "referentieVerdieping": 0, "ingangVerdieping": 0, **extra}
    r = o["mk"].post(f"/api/sak/beheer/{pid}/verdieping", json=body)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def pand(opzet):
    pid = _project(opzet)
    _schoon(pid)
    _aan(opzet, pid)
    return {**opzet, "pid": pid}


def _hulp(o, wie="jan", knop="rood"):
    r = o[wie].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": knop})
    assert r.status_code == 200, r.text
    return next(h["id"] for h in r.json()["hulp"] if h["knop"] == knop)


def _ijk_briefing(o, pid, wie="jan", hpa=1013.0, verdieping=0):
    assert o["mk"].post(f"/api/sak/beheer/{pid}/verdieping/ijk", json={"verdieping": verdieping}).status_code == 200
    r = o[wie].post("/api/mobiel/luchtdruk/ijk", json={"hpa": hpa, "bron": "beheer"}).json()
    assert r["geijkt"], r
    return r


def _melding(o, mid):
    return o["mk"].get(f"/api/sak/meldingen/{mid}").json()


def test_rood_op_de_derde_met_weer_en_afwijking(pand):
    o, pid = pand, pand["pid"]
    assert o["tl"].get("/api/mobiel/verdieping").json()["projecten"][0]["referentie"] is True
    assert o["jan"].get("/api/mobiel/verdieping").json()["projecten"][0] == {
        "projectId": pid, "aan": True, "referentie": False, "referentieVerdieping": 0}
    assert o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0}).status_code == 200
    _ijk_briefing(o, pid, hpa=1013.0 - 0.6)
    # Het weer zakt; de referentie meet dat ook.
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1012.4})
    mid = _hulp(o)
    r = o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": druk(1012.4, 3, -0.6)})
    assert r.status_code == 200, r.text
    m = _melding(o, mid)
    assert m["positie"]["verdieping"] == 3 and m["positie"]["tekst"] == "Verdieping 3"
    # De herkomst: wanneer gemeten, welke ijking, welke referentie.
    hk = m["positie"]["herkomst"]
    assert hk["ijk"]["bron"] == "beheer" and hk["referentie"]["hpa"] == 1012.4
    assert any(l["actie"] == "positie.bepaald" and l["details"]["verdieping"] == 3 for l in m["logboek"])
    # Ook in de lijst van de meldkamer.
    lijst = o["mk"].get("/api/sak/meldingen", params={"project": pid}).json()["meldingen"]
    assert next(x for x in lijst if x["id"] == mid)["positie"]["verdieping"] == 3


def test_opnieuw_versturen_verandert_niets(pand):
    o, pid = pand, pand["pid"]
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    _ijk_briefing(o, pid)
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": druk(1013.0, 2)})
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": druk(1013.0, 4)})
    m = _melding(o, mid)
    assert m["positie"]["verdieping"] == 2
    assert sum(l["actie"] == "positie.bepaald" for l in m["logboek"]) == 1


def test_niet_geijkt_is_onbekend_met_de_reden(pand):
    o = pand
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": 1010.0})
    p = _melding(o, mid)["positie"]
    assert p["verdieping"] is None and p["tekst"] == "Verdieping onbekend" and "niet geijkt" in p["uitleg"]


def test_zonder_referentie_is_onbekend_met_de_reden(pand):
    from sak_api.db import pool
    o, pid = pand, pand["pid"]
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    _ijk_briefing(o, pid)
    # De referentietelefoon viel tien minuten geleden stil.
    with pool().connection() as con:
        con.execute("update sak.luchtdruk_referentie set tijd = now() - interval '10 minutes' where project_id = %s", (pid,))
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": 1013.0})
    p = _melding(o, mid)["positie"]
    assert p["verdieping"] is None and "referentietelefoon geeft geen meting" in p["uitleg"]


def test_telefoon_zonder_barometer(pand):
    o = pand
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"geenBarometer": True})
    assert _melding(o, mid)["positie"]["uitleg"] == "Deze telefoon heeft geen barometer"


def test_hulp_zonder_meting_is_geen_leeg_vak(pand):
    o = pand
    mid = _hulp(o)
    assert _melding(o, mid)["positie"]["tekst"] == "Verdieping: wacht op meting"
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.melding set tijd = now() - interval '1 minute' where id = %s", (mid,))
    p = _melding(o, mid)["positie"]
    assert p["tekst"] == "Verdieping onbekend" and "zonder de app" in p["uitleg"]


def test_uit_staat_er_niets_en_meet_niemand(pand):
    o, pid = pand, pand["pid"]
    _aan(o, pid, aan=False)
    mid = _hulp(o)
    assert o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": 1013.0}).json() == {"positie": None}
    assert _melding(o, mid)["positie"] is None
    assert o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0}).status_code == 403
    assert o["mk"].post(f"/api/sak/beheer/{pid}/verdieping/ijk", json={"verdieping": 0}).status_code == 409


def test_alleen_de_aangewezen_telefoon_is_referentie(pand):
    assert pand["jan"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0}).status_code == 403


def test_alleen_je_eigen_hulpvraag(pand):
    mid = _hulp(pand, "jan")
    assert pand["eva"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": 1013.0}).status_code == 404
    # En geen gewone melding.
    assert pand["jan"].post(f"/api/mobiel/hulp/{pand['mid']}/positie", json={"hpa": 1013.0}).status_code == 404


def test_ijken_buiten_een_ijkmoment_telt_niet(pand):
    o = pand
    r = o["jan"].post("/api/mobiel/luchtdruk/ijk", json={"hpa": 1013.0, "bron": "beheer"}).json()
    assert r["geijkt"] is False
    r = o["jan"].post("/api/mobiel/luchtdruk/ijk", json={"hpa": 1013.0, "bron": "inchecken"}).json()
    assert r["geijkt"] is False


def test_inchecken_ijkt_op_de_ingang(pand):
    from sak_api.db import pool
    o, pid = pand, pand["pid"]
    _aan(o, pid, ingangVerdieping=1)
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    with pool().connection() as con:
        con.execute("insert into sak.incheck (project_id, gebruiker_id, soort, apparaat) values (%s, %s, 'ingecheckt', 'test')",
                    (pid, o["jan_id"]))
    r = o["jan"].post("/api/mobiel/luchtdruk/ijk", json={"hpa": druk(1013.0, 1, 0.4), "bron": "inchecken"}).json()
    assert r == {"geijkt": True, "verdieping": 1, "uitleg": ""}
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": druk(1013.0, 4, 0.4)})
    assert _melding(o, mid)["positie"]["verdieping"] == 4


def test_beheer_ziet_wie_geijkt_is(pand):
    o, pid = pand, pand["pid"]
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    _ijk_briefing(o, pid)
    b = o["mk"].get(f"/api/sak/beheer/{pid}/verdieping").json()
    assert b["referentieNaam"] == "Sanne de Vries" and b["laatsteReferentie"]["hpa"] == 1013.0
    assert b["ijkvenster"]["verdieping"] == 0
    assert b["geijkt"][o["jan_id"]]["bruikbaar"] is True and o["eva_id"] not in b["geijkt"]


def test_referentie_moet_in_het_project_staan(pand):
    r = pand["mk"].post(f"/api/sak/beheer/{pand['pid']}/verdieping", json={
        "aan": True, "laagste": 0, "hoogste": 4, "hoogteM": H, "referentieGebruiker": str(uuid.uuid4()),
        "referentieVerdieping": 0, "ingangVerdieping": 0})
    assert r.status_code == 422


def test_personeel_mag_niet_aan_de_instelling(pand):
    assert pand["jan"].get(f"/api/sak/beheer/{pand['pid']}/verdieping").status_code == 403


def test_ijkseintje_alleen_naar_telefoons_van_het_project():
    from sak_api.opdrachten import voor_telefoon
    pid = str(uuid.uuid4())
    sein = f'{{"ijk": "{pid}", "project": "{pid}"}}'
    assert voor_telefoon("x", [{"project_id": pid, "rol": "Beveiliger"}], "opdracht", sein)
    assert not voor_telefoon("x", [{"project_id": str(uuid.uuid4()), "rol": "Beveiliger"}], "opdracht", sein)


def test_andere_referentietelefoon_na_het_ijken_vraagt_opnieuw_ijken(pand):
    # Elke barometer wijkt anders af: een wissel van referentie maakt de ijking ongeldig.
    o, pid = pand, pand["pid"]
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    _ijk_briefing(o, pid)
    _aan(o, pid, referentieGebruiker=o["eva_id"])
    o["eva"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1014.0})
    assert o["mk"].get(f"/api/sak/beheer/{pid}/verdieping").json()["geijkt"][o["jan_id"]]["bruikbaar"] is False
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": 1013.0})
    p = _melding(o, mid)["positie"]
    assert p["verdieping"] is None and "opnieuw ijken" in p["uitleg"]
    # De oude referentie telt niet meer mee, ook niet als hij nog meet.
    assert o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0}).status_code == 403


# ---------------------------------------------------------------- GPS (Boaz 13-12-2026)

GPS = {"lat": 52.15812, "lng": 4.48536, "nauwkeurigheid": 12.0, "tijd": "2026-12-13T21:14:03+01:00"}


def test_gps_gaat_mee_ook_als_de_verdieping_uit_staat(pand):
    o, pid = pand, pand["pid"]
    _aan(o, pid, aan=False)
    mid = _hulp(o)
    r = o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": 1013.0, "gps": GPS, "bron": "browser"})
    assert r.status_code == 200, r.text
    p = _melding(o, mid)["positie"]
    assert p["gps"]["lat"] == GPS["lat"] and p["gps"]["nauwkeurigheid"] == 12.0
    assert p["verdiepingAan"] is False and p["bron"] == "browser"
    # Zonder referentie zegt een luchtdruk niets: niet bewaard.
    from sak_api.db import pool
    with pool().connection() as con:
        assert con.execute("select hpa from sak.hulp_positie where melding_id = %s", (mid,)).fetchone()["hpa"] is None
    log = next(l for l in _melding(o, mid)["logboek"] if l["actie"] == "positie.bepaald")
    assert log["details"]["gps"]["lng"] == GPS["lng"]


def test_gps_en_verdieping_samen(pand):
    o, pid = pand, pand["pid"]
    o["tl"].post("/api/mobiel/luchtdruk/referentie", json={"hpa": 1013.0})
    _ijk_briefing(o, pid)
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"hpa": druk(1013.0, 2), "gps": GPS})
    p = _melding(o, mid)["positie"]
    assert p["verdieping"] == 2 and p["verdiepingAan"] is True and p["gps"]["lat"] == GPS["lat"]


def test_geen_gps_is_een_antwoord_met_reden(pand):
    o, pid = pand, pand["pid"]
    _aan(o, pid, aan=False)
    mid = _hulp(o)
    o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"gpsFout": "geen-toestemming"})
    p = _melding(o, mid)["positie"]
    assert p["gps"] is None and "locatie staat op de telefoon niet aan" in p["gpsUitleg"]


def test_gps_half_of_buiten_bereik_wordt_geweigerd(pand):
    o = pand
    mid = _hulp(o)
    slecht = {**GPS, "lat": 123.0}
    assert o["jan"].post(f"/api/mobiel/hulp/{mid}/positie", json={"gps": slecht}).status_code == 422


def test_noodknop_staat_als_kanaal_bij_de_melding(pand):
    o = pand
    r = o["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "ehbo", "via": "noodknop"})
    assert r.status_code == 200, r.text
    mid = next(h["id"] for h in r.json()["hulp"] if h["knop"] == "ehbo")
    m = _melding(o, mid)
    assert m["kanaal"] == "noodknop" and m["kanaalNaam"] == "Noodknop (Bluetooth)"
    assert next(l for l in m["logboek"] if l["actie"] == "binnengekomen")["details"]["via"] == "noodknop"
    # Sanitair vraagt een keuze (pauze, wc, eten): niet via de noodknop.
    r = o["jan"].post("/api/mobiel/hulp", json={"id": str(uuid.uuid4()), "knop": "sanitair", "reden": "WC", "via": "noodknop"})
    assert r.status_code == 422
