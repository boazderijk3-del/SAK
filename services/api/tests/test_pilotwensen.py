"""Pilotwensen (Boaz, 13-12-2026): standaardtaken en herhalen, teamleider als
meldkamer, hoofd beveiliging, service medewerker, afgehandelde meldingen met
notities voor de teamleider, en het puntje in Beheer."""
import os
import uuid

import pytest

from test_opdrachten import opzet, personeelslid, uitzetten, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _ander_evenement():
    """Een tweede evenement van dezelfde opdrachtgever, met één open melding."""
    from sak_api.db import pool
    pid, mid = uuid.uuid4(), uuid.uuid4()
    with pool().connection() as con:
        og = con.execute("select id from ssot.opdrachtgever where slug = 'minerva'").fetchone()["id"]
        con.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, 'Ander feest')",
                    (pid, og, f"ander-{pid.hex[:8]}"))
        con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, type, prioriteit)"
                    " values (%s, %s, %s, now(), 'medewerker', 'Vechtpartij', 'P2')", (mid, og, pid))
    return str(pid), str(mid)


def _veld(o, aan: bool):
    r = o["mk"].put(f"/api/sak/beheer/{_project(o)}/veldmeldkamer", json={"teamleiders": aan})
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------- standaardtaken

def _standaard(o, **extra):
    body = {"id": str(uuid.uuid4()), "project": _project(o), "titel": "Rondje sanitair", "locatie": "Toiletten boven", **extra}
    r = o["mk"].post("/api/sak/standaardtaken", json=body)
    assert r.status_code == 200, r.text
    return next(t for t in r.json()["taken"] if t["id"] == body["id"])


def test_standaardtaak_in_de_lijst_zetten_is_een_nieuwe_taakmelding_met_herkomst(opzet):
    t = _standaard(opzet)
    mid = str(uuid.uuid4())
    for _ in range(2):   # twee keer tikken is één melding
        d = opzet["mk"].post(f"/api/sak/standaardtaken/{t['id']}/zetten", json={"meldingId": mid}).json()
    assert d["id"] == mid and d["type"] == "Taak" and d["status"] == "Nieuw"
    assert d["standaardtaakId"] == t["id"] and d["locatie"] == "Toiletten boven"
    lijst = opzet["mk"].get("/api/sak/meldingen", params={"project": _project(opzet)}).json()["meldingen"]
    assert sum(m["id"] == mid for m in lijst) == 1
    h = opzet["mk"].get(f"/api/sak/meldingen/{mid}/herkomst").json()
    assert h["regels"][0]["kanaal"] == "Standaardtaak, met de hand in de lijst gezet"
    taken = opzet["mk"].get("/api/sak/standaardtaken", params={"project": _project(opzet)}).json()["taken"]
    assert next(x for x in taken if x["id"] == t["id"])["laatst"]["status"] == "Nieuw"


def test_standaardtaak_meteen_uitzetten(opzet):
    t = _standaard(opzet, titel="Nooduitgangen vrij?")
    d = opzet["mk"].post(f"/api/sak/standaardtaken/{t['id']}/zetten",
                         json={"meldingId": str(uuid.uuid4()), "toegewezen": [opzet["jan_id"]]}).json()
    assert d["status"] == "In behandeling"
    assert d["opdrachten"][0]["titel"] == "Nooduitgangen vrij?"
    assert "Nooduitgangen vrij?" in [x["titel"] for x in opzet["jan"].get("/api/mobiel/opdrachten").json()["opdrachten"]]


def test_herhalen_zet_hem_terug_maar_niet_zolang_de_vorige_open_staat(opzet):
    from sak_api import standaardtaken
    from sak_api.db import pool
    t = _standaard(opzet, titel=f"Ronde {uuid.uuid4().hex[:4]}", elkeMin=30)
    assert opzet["mk"].post(f"/api/sak/standaardtaken/{t['id']}/herhalen", json={"aan": True}).status_code == 200
    standaardtaken.herhaal()
    tel = lambda: [m for m in opzet["mk"].get("/api/sak/meldingen", params={"project": _project(opzet)}).json()["meldingen"]  # noqa: E731
                   if m["standaardtaakId"] == t["id"]]
    assert len(tel()) == 1 and tel()[0]["status"] == "Nieuw"
    eerste = tel()[0]["id"]
    # Zijn beurt is weer, maar de vorige staat nog open: geen tweede.
    with pool().connection() as con:
        con.execute("update sak.standaardtaak set volgende = now() - interval '1 second' where id = %s", (t["id"],))
    standaardtaken.herhaal()
    assert len(tel()) == 1
    # Afgesloten: dan komt hij terug, met herkomst "vanzelf".
    opzet["mk"].post(f"/api/sak/meldingen/{eerste}/oplossen", json={"notitie": "gedaan"})
    with pool().connection() as con:
        con.execute("update sak.standaardtaak set volgende = now() - interval '1 second' where id = %s", (t["id"],))
    standaardtaken.herhaal()
    nieuw = [m for m in tel() if m["status"] == "Nieuw"]
    assert len(nieuw) == 1
    h = opzet["mk"].get(f"/api/sak/meldingen/{nieuw[0]['id']}/herkomst").json()
    assert h["regels"][0]["kanaal"] == "Standaardtaak, vanzelf herhaald"
    # De volgende beurt ligt een half uur verder.
    v = next(x for x in opzet["mk"].get("/api/sak/standaardtaken", params={"project": _project(opzet)}).json()["taken"]
             if x["id"] == t["id"])
    assert v["herhalen"] and v["volgende"]
    # Uit: niets meer.
    opzet["mk"].post(f"/api/sak/standaardtaken/{t['id']}/herhalen", json={"aan": False})
    opzet["mk"].post(f"/api/sak/meldingen/{nieuw[0]['id']}/oplossen", json={"notitie": "gedaan"})
    standaardtaken.herhaal()
    assert len([m for m in tel() if m["status"] == "Nieuw"]) == 0


def test_herhalen_buiten_de_tijden_wacht(opzet):
    from sak_api import standaardtaken
    from sak_api.db import pool
    with pool().connection() as con:
        nu = con.execute("select (now() at time zone 'Europe/Amsterdam')::time as t").fetchone()["t"]
    # Een venster dat nu NIET loopt: van over twee uur tot over drie uur.
    van = f"{(nu.hour + 2) % 24:02d}:00"
    tot = f"{(nu.hour + 3) % 24:02d}:00"
    t = _standaard(opzet, titel=f"Nachtronde {uuid.uuid4().hex[:4]}", elkeMin=15, van=van, tot=tot)
    opzet["mk"].post(f"/api/sak/standaardtaken/{t['id']}/herhalen", json={"aan": True})
    standaardtaken.herhaal()
    lijst = opzet["mk"].get("/api/sak/meldingen", params={"project": _project(opzet)}).json()["meldingen"]
    assert not [m for m in lijst if m["standaardtaakId"] == t["id"]]


def test_herhalen_zonder_interval_kan_niet_en_tijden_moeten_kloppen(opzet):
    t = _standaard(opzet)
    assert opzet["mk"].post(f"/api/sak/standaardtaken/{t['id']}/herhalen", json={"aan": True}).status_code == 422
    r = opzet["mk"].post("/api/sak/standaardtaken", json={"id": str(uuid.uuid4()), "project": _project(opzet),
                                                           "titel": "x", "van": "22:00"})
    assert r.status_code == 422


def test_teamleider_ziet_standaardtaken_en_zijn_taak_draagt_de_herkomst(opzet):
    t = _standaard(opzet, titel="Bar 2 controleren")
    keuze = opzet["tl"].get("/api/mobiel/standaardtaken").json()["taken"]
    assert "Bar 2 controleren" in [x["titel"] for x in keuze]
    assert opzet["jan"].get("/api/mobiel/standaardtaken").json()["taken"] == []
    mid = str(uuid.uuid4())
    r = opzet["tl"].post("/api/mobiel/taken", json={"id": str(uuid.uuid4()), "meldingId": mid, "titel": t["titel"],
                                                    "toegewezen": [opzet["jan_id"]], "standaardtaakId": t["id"]})
    assert r.status_code == 200, r.text
    assert opzet["mk"].get(f"/api/sak/meldingen/{mid}").json()["standaardtaakId"] == t["id"]


# ---------------------------------------------------------------- teamleider als meldkamer

def test_teamleider_is_alleen_meldkamer_als_beheer_het_aanzet(opzet):
    pid = _project(opzet)
    _veld(opzet, False)
    assert opzet["tl"].get("/api/sak/meldingen", params={"project": pid}).status_code == 403
    assert opzet["tl"].get("/api/mobiel/ik").json()["plekken"][0]["meldkamer"] is False
    assert _veld(opzet, True)["teamleiders"] is True
    assert opzet["tl"].get("/api/mobiel/ik").json()["plekken"][0]["meldkamer"] is True
    r = opzet["tl"].get("/api/sak/meldingen", params={"project": pid})
    assert r.status_code == 200 and opzet["mid"] in [m["id"] for m in r.json()["meldingen"]]
    # Hij kan aannemen, uitzetten en afsluiten, op zijn eigen naam.
    assert opzet["tl"].post(f"/api/sak/meldingen/{opzet['mid']}/behandelen").json()["inBehandeling"]["naam"] == "Sanne de Vries"
    d = opzet["tl"].post(f"/api/sak/meldingen/{opzet['mid']}/opdrachten",
                         json={"id": str(uuid.uuid4()), "titel": "Kijk even", "toegewezen": [opzet["jan_id"]]})
    assert d.status_code == 200, d.text
    # Beveiligers blijven buiten.
    assert opzet["jan"].get("/api/sak/meldingen", params={"project": pid}).status_code == 403
    _veld(opzet, False)
    assert opzet["tl"].get("/api/sak/meldingen", params={"project": pid}).status_code == 403


def test_teamleider_als_meldkamer_ziet_alleen_zijn_evenement_en_niet_de_rest(opzet):
    _veld(opzet, True)
    ander, ander_mid = _ander_evenement()
    tl = opzet["tl"]
    assert tl.get("/api/sak/meldingen").status_code == 403                       # zonder evenement: nee
    assert tl.get("/api/sak/meldingen", params={"project": ander}).status_code == 403
    assert tl.get(f"/api/sak/meldingen/{ander_mid}").status_code == 403
    assert tl.post(f"/api/sak/meldingen/{ander_mid}/behandelen").status_code == 403
    assert tl.post("/api/sak/berichten", json={"id": str(uuid.uuid4()), "project": ander, "aan": "iedereen",
                                               "tekst": "x"}).status_code == 403
    ids = [p["id"] for o in tl.get("/api/sak/projecten").json()["opdrachtgevers"] for p in o["projecten"]]
    assert ids == [_project(opzet)]
    # Wat niet op de witte lijst staat, blijft van de centralist.
    assert tl.get(f"/api/sak/beheer/{_project(opzet)}").status_code == 403
    assert tl.get("/api/sak/incidenten", params={"project": _project(opzet)}).status_code == 403
    assert tl.get(f"/api/sak/rapport/{_project(opzet)}").status_code == 403
    assert tl.put(f"/api/sak/beheer/{_project(opzet)}/veldmeldkamer", json={"teamleiders": True}).status_code == 403


# ---------------------------------------------------------------- hoofd beveiliging

@pytest.fixture
def hoofd(opzet):
    c, gid = personeelslid(opzet["mk"].app, "Henk Hoofd", "Hoofd beveiliging", "Centrale Hal")
    return {**opzet, "hb": c, "hb_id": gid}


def test_hoofd_beveiliging_is_altijd_meldkamer_en_teamleider_over_iedereen(hoofd):
    _veld(hoofd, False)
    pid = _project(hoofd)
    assert hoofd["hb"].get("/api/sak/meldingen", params={"project": pid}).status_code == 200
    plek = hoofd["hb"].get("/api/mobiel/ik").json()["plekken"][0]
    assert plek["meldkamer"] and plek["beheer"] and plek["service"] and plek["werkplek"] == "beveiliging"
    team = {t["id"] for t in hoofd["hb"].get("/api/mobiel/opdrachten").json()["team"]}
    assert {str(hoofd["jan_id"]), str(hoofd["eva_id"]), str(hoofd["tl_id"])} <= team


def test_hoofd_beveiliging_deelt_personeel_in_maar_raakt_geen_centralist(hoofd):
    pid = _project(hoofd)
    hb = hoofd["hb"]
    r = hb.put(f"/api/sak/beheer/{pid}/personeel/{hoofd['jan_id']}", json={"rol": "Horeca Portier", "positieId": None, "groepId": None})
    assert r.status_code == 200, r.text
    assert hb.post(f"/api/sak/beheer/{pid}/personeel/{hoofd['jan_id']}/intrekken", json={"reden": "naar huis"}).status_code == 200
    assert hb.post(f"/api/sak/beheer/{pid}/personeel/{hoofd['jan_id']}/herstellen").status_code == 200
    # Een centralist aanmaken of aanpassen: alleen de beheerder.
    r = hb.post(f"/api/sak/beheer/{pid}/vast", json={"naam": "Xander", "email": f"x-{uuid.uuid4().hex[:6]}@v.nl",
                                                     "soort": "centralist", "rol": None})
    assert r.status_code == 403
    from sak_api import auth
    cid, _ = auth.nieuw_account("Carla Centralist", f"c-{uuid.uuid4().hex[:6]}@v.nl", "een-lang-wachtwoord", {"sak": "centralist"})
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("insert into sak.personeel (gebruiker_id, project_id, rol) values (%s, %s, 'Beveiliger')", (cid, pid))
    assert hb.post(f"/api/sak/beheer/{pid}/personeel/{cid}/intrekken", json={"reden": ""}).status_code == 403
    assert hb.put(f"/api/sak/beheer/{pid}/personeel/{cid}", json={"rol": "EHBO", "positieId": None, "groepId": None}).status_code == 403
    # Niet in een ander evenement.
    ander, _ = _ander_evenement()
    assert hb.get(f"/api/sak/beheer/{ander}").status_code == 403


def test_hoofd_beveiliging_krijgt_elke_spoed(hoofd):
    from sak_api import hulp
    from sak_api.db import pool
    with pool().connection() as con:
        plek = {"project_id": uuid.UUID(_project(hoofd)), "groep_id": None}
        wie = hulp._teamleiders(con, plek, hoofd["jan_id"])
    wie = {str(x) for x in wie}
    assert str(hoofd["hb_id"]) in wie and str(hoofd["tl_id"]) in wie


# ---------------------------------------------------------------- service medewerker

@pytest.fixture
def service(opzet):
    c, gid = personeelslid(opzet["mk"].app, "Sam Service", "Service medewerker", "Garderobe")
    return {**opzet, "sv": c, "sv_id": gid}


def test_service_medewerker_checkt_in_en_uit(service):
    pid = _project(service)
    sv = service["sv"]
    assert sv.get("/api/mobiel/ik").json()["plekken"][0]["service"] is True
    r = sv.post(f"/api/sak/beheer/{pid}/shifts", json={"id": str(uuid.uuid4()), "gebruiker": str(service["jan_id"])})
    assert r.status_code == 200, r.text
    s = next(x for x in r.json()["shifts"] if x["gebruikerId"] == str(service["jan_id"]) and not x["einde"])
    r = sv.post(f"/api/sak/shifts/{s['id']}/einde")
    assert r.status_code == 200, r.text
    # Geen meldkamer, geen indelen, geen correcties.
    assert sv.get("/api/sak/meldingen", params={"project": pid}).status_code == 403
    assert sv.put(f"/api/sak/beheer/{pid}/personeel/{service['jan_id']}",
                  json={"rol": "Beveiliger", "positieId": None, "groepId": None}).status_code == 403
    assert sv.post(f"/api/sak/shifts/{s['id']}/correctie", json={"einde": "2026-12-13T03:00:00+01:00", "reden": "x"}).status_code == 403
    # Het overzicht om te zien wie er is: ja.
    assert sv.get(f"/api/sak/beheer/{pid}").status_code == 200


def test_service_medewerker_geeft_spullen_uit_en_neemt_in(service):
    pid = _project(service)
    code = f"P-{uuid.uuid4().hex[:5]}"
    service["mk"].post("/api/sak/materiaal", json={"soort": "Portofoon", "codes": code})
    sv = service["sv"]
    m = next(x for x in sv.get("/api/sak/materiaal", params={"project": pid}).json()["materiaal"] if x["code"] == code)
    r = sv.post(f"/api/sak/materiaal/{m['id']}/uitgeven", json={"project": pid, "gebruiker": str(service["jan_id"])})
    assert r.status_code == 200, r.text
    assert code in [x["code"] for x in service["jan"].get("/api/mobiel/materiaal").json()["materiaal"]]
    assert sv.post(f"/api/sak/materiaal/{m['id']}/innemen", json={"werkend": True}).status_code == 200
    # Toevoegen of afhandelen: niet.
    assert sv.post("/api/sak/materiaal", json={"soort": "Portofoon", "codes": "P-zelf"}).status_code == 403
    ander, _ = _ander_evenement()
    assert sv.post(f"/api/sak/materiaal/{m['id']}/uitgeven", json={"project": ander, "gebruiker": str(service["jan_id"])}).status_code == 403


# ---------------------------------------------------------------- afgehandeld + notities

def test_teamleider_ziet_afgehandelde_meldingen_en_schrijft_een_notitie(opzet):
    uitzetten(opzet, [opzet["jan_id"]])
    opzet["mk"].post(f"/api/sak/meldingen/{opzet['mid']}/oplossen", json={"notitie": "Opgelost met EHBO"})
    lijst = opzet["tl"].get("/api/mobiel/afgehandeld").json()["meldingen"]
    m = next(x for x in lijst if x["id"] == opzet["mid"])
    assert m["status"] == "Opgelost" and m["afgehandeld"]["notitie"] == "Opgelost met EHBO"
    assert m["mijnTeam"] is True and m["opdrachten"][0]["wie"] == ["Jan Beveiliger"]
    # Geen melder, geen 06-nummer.
    tekst = opzet["tl"].get("/api/mobiel/afgehandeld").text
    assert "0612345678" not in tekst and "contact" not in tekst
    r = opzet["tl"].post(f"/api/mobiel/meldingen/{opzet['mid']}/notities", json={"tekst": "Jan zag twee man wegrennen"})
    assert r.status_code == 200, r.text
    m = next(x for x in r.json()["meldingen"] if x["id"] == opzet["mid"])
    assert m["notities"][-1]["tekst"] == "Jan zag twee man wegrennen" and m["notities"][-1]["via"] == "Teamleider (app)"
    # In het logboek van de meldkamer, op naam.
    log = opzet["mk"].get(f"/api/sak/meldingen/{opzet['mid']}").json()["logboek"]
    assert any(l["actie"] == "notitie" and l["door"] == "Sanne de Vries" for l in log)
    # Een beveiliger kan dit niet.
    assert opzet["jan"].get("/api/mobiel/afgehandeld").status_code == 403
    assert opzet["jan"].post(f"/api/mobiel/meldingen/{opzet['mid']}/notities", json={"tekst": "x"}).status_code == 403


def test_notitie_bij_melding_van_een_ander_evenement_kan_niet(opzet):
    _, ander_mid = _ander_evenement()
    assert opzet["tl"].post(f"/api/mobiel/meldingen/{ander_mid}/notities", json={"tekst": "x"}).status_code == 404


# ---------------------------------------------------------------- het puntje in Beheer

def test_beheer_ziet_meldingen_en_locatie_van_de_telefoon(opzet):
    pid = _project(opzet)
    rij = lambda: next(p for p in opzet["mk"].get(f"/api/sak/beheer/{pid}").json()["personeel"]  # noqa: E731
                       if p["id"] == str(opzet["jan_id"]))
    assert rij()["locatie"] == "onbekend" and rij()["meldingen"] == "uit"
    assert opzet["jan"].post("/api/mobiel/toestel", json={"locatie": "aan", "meldingen": "aan"}).status_code == 200
    assert rij()["locatie"] == "aan"
    # Meldingen "aan" volgens de telefoon, maar geen abonnement op de server: niet groen.
    assert rij()["meldingen"] == "uit"
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("insert into sak.push_abonnement (endpoint, gebruiker_id, p256dh, auth) values (%s, %s, 'x', 'y')",
                    (f"https://push.voorbeeld/{uuid.uuid4()}", opzet["jan_id"]))
    assert rij()["meldingen"] == "aan"
    opzet["jan"].post("/api/mobiel/toestel", json={"locatie": "geweigerd", "meldingen": "geweigerd"})
    assert rij()["locatie"] == "geweigerd" and rij()["meldingen"] == "geweigerd"
    assert opzet["jan"].post("/api/mobiel/toestel", json={"locatie": "ja", "meldingen": "aan"}).status_code == 422
