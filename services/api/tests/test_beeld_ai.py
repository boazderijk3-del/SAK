"""Zoeken met AI in opgeslagen beeld (Boaz 24-12-2026): standaard uit, alleen de beheerder zet het
aan, een plafond op de kosten, de beeldserver leest de beelden uit, het model zegt per beeld of
het past, een mens beoordeelt elke treffer, en plaatjes zonder treffer gaan meteen weg."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from sak_api import taalmodel as tm
from test_beheer import _naam, aanmelden, beheer  # noqa: F401  (fixtures)
from test_beeld import GEHEIM, _aan, _bron, media  # noqa: F401
from test_beeld_opslag import _stuk, s3  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture(autouse=True)
def schoon(beheer, monkeypatch):
    for k, v in {"AI_AANBIEDER": "anthropic", "AI_MODEL": "claude-haiku-5-5", "ANTHROPIC_API_KEY": "test"}.items():
        monkeypatch.setenv(k, v)
    from sak_api import sleutels
    monkeypatch.setattr(sleutels, "waarde", lambda naam, standaard="": os.environ.get(naam, standaard))
    yield
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("delete from sak.beeld_project where project_id = %s", (beheer["pid"],))
        # Lopende zoekopdrachten van deze test niet laten staan voor de volgende (de lus pakt ze anders).
        con.execute("update sak.beeld_zoek set stand = 'gestopt' where stand in ('beelden', 'kijkt')")


class Nep:
    """Een model dat beelden 'ziet': het label staat in de tekst vóór elk plaatje."""
    naam = "claude-haiku-5-5"

    def __init__(self, raak=(), soort="zoek"):
        self.raak, self.soort, self.vragen = dict(raak), soort, []

    def vraag(self, systeem, invoer, schema):
        assert isinstance(invoer, list) and any(s == "jpg" for s, _ in invoer)
        assert "gezichten" in systeem          # de regel staat in elke vraag
        self.vragen.append(invoer)
        nrs = [int(d.split()[1]) for s, d in invoer if s == "tekst" and d.startswith("Beeld ")]
        a = tm.Antwoord(None, invoer_tokens=470 * len(nrs), uitvoer_tokens=40 * len(nrs))
        if self.soort == "zoek":
            a.ruw = {"beelden": [{"nr": n, "past": self.raak.get(n, "nee"), "waarom": "rode jas" if n in self.raak else ""}
                                 for n in nrs]}
        else:
            a.ruw = {"regels": [{"nr": nrs[0], "tekst": "Twee personen lopen het beeld in."}], "twijfel": ""}
        return a


def _opnames(b, br, minuten=2):
    """`minuten` opgeslagen stukken van 60 s, net voorbij."""
    begin = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(minutes=minuten + 1)
    ids = []
    for i in range(minuten):
        t = (begin + timedelta(minutes=i)).astimezone(timezone(timedelta(hours=1)))
        oid = _stuk(b["app"], br["pad"], bestand=t.strftime("%Y-%m-%d_%H-%M-%S-%f_+0100"), duur="60s").text.splitlines()[1]
        TestClient(b["app"]).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
        ids.append(oid)
    return begin, ids


def _ronde_tot_klaar(model, weg):
    from sak_api import beeld_ai
    for _ in range(50):
        if beeld_ai.ronde(model=model, haal=lambda k: b"\xff\xd8nep", verwijderaar=weg.append) == 0:
            break


def test_zoeken_op_signalement_van_aanzetten_tot_oordeel(beheer, s3):
    from sak_api import beeld_ai
    from sak_api.db import pool
    from test_beheer import ingelogd
    br = _bron(beheer, naam="Ingang Noord AI")
    _aan(beheer)
    begin, _ = _opnames(beheer, br)
    pid, c = beheer["pid"], beheer["c"]
    vraag = {"soort": "zoek", "vraag": "kind, rode jas, blauwe rugzak", "reden": "vermissing", "bronIds": [br["id"]],
             "van": begin.isoformat(), "tot": (begin + timedelta(minutes=2)).isoformat()}
    # Standaard uit; alleen de beheerder zet het aan.
    assert c.get(f"/api/sak/beeld/{pid}/ai").json()["aan"] is False
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag).status_code == 409
    centralist = ingelogd(beheer["app"], {"sak": "centralist"})
    assert centralist.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True}).status_code == 403
    r = c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    assert r.status_code == 200 and r.json()["aan"] and r.json()["ingesteld"], r.text
    # Eerst de schatting: elke 5 s een beeld, twee minuten = 24 beelden.
    s = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "alleenSchatting": True}).json()
    assert s["beelden"] == 24 and 0 < s["schatting"] < 0.01 and s["model"] == "claude-haiku-5-5"
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "vraag": ""}).status_code == 422
    # Een camera die niet meedoet met AI (Bediening): weigeren, met de naam. Alleen de beheerder zet dat.
    assert centralist.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [br["id"]], "ai": False}).status_code == 403
    assert c.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [br["id"]], "ai": False}).status_code == 200
    r = c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag)
    assert r.status_code == 422 and "Ingang Noord AI" in r.json()["detail"]["fout"]
    c.put(f"/api/sak/beeld/{pid}/bronnen", json={"ids": [br["id"]], "ai": True})
    zid = c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag).json()["id"]

    # De beeldserver krijgt de stukken en per beeld een uploadlink.
    klus = TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    assert klus[0] == "klus"
    assert sum(1 for x in klus if x.startswith("stuk ")) == 2
    beelden = [x.split() for x in klus if x.startswith("beeld ")]
    assert len(beelden) == 24 and beelden[0][1] == "1" and float(beelden[1][2]) - float(beelden[0][2]) == 5
    assert "X-Amz-Signature" in beelden[0][3]
    assert TestClient(beheer["app"]).get("/api/beeld/beeldklus?dienst=raden").status_code == 401
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{klus[1]}/klaar?dienst={GEHEIM}")

    model, weg = Nep({3: "sterk", 7: "mogelijk"}), []
    _ronde_tot_klaar(model, weg)
    z = next(x for x in c.get(f"/api/sak/beeld/{pid}/zoeken").json()["zoekopdrachten"] if x["id"] == zid)
    assert z["stand"] == "klaar" and z["gedaan"] == 24 and len(model.vragen) == 3     # groepjes van 10
    assert [(t["mate"], t["oordeel"]) for t in z["treffers"]] == [("sterk", None), ("mogelijk", None)]
    assert z["kosten"] > 0
    # Bekeken zonder treffer: meteen weg uit de opslag; de twee treffers blijven.
    assert len(weg) == 22 and all(f"/{zid}/" in k for k in weg)
    t = z["treffers"][0]
    assert c.get(f"/api/sak/beeld/treffers/{t['id']}/beeld", follow_redirects=False).status_code == 302
    # De mens beslist; het logboek legt het vast.
    assert c.post(f"/api/sak/beeld/treffers/{t['id']}/oordeel", json={"oordeel": "klopt"}).status_code == 200
    z = next(x for x in c.get(f"/api/sak/beeld/{pid}/zoeken").json()["zoekopdrachten"] if x["id"] == zid)
    assert z["treffers"][0]["oordeel"] == "klopt" and z["treffers"][0]["oordeelDoor"]
    with pool().connection() as con:
        acties = [r["actie"] for r in con.execute("select actie from audit.log where details->>'zoek' = %s order by id",
                                                  (zid,)).fetchall()]
    assert acties == ["beeld.ai_zoeken", "beeld.ai_oordeel"]
    # Personeel en wie niet is ingelogd: niets.
    assert TestClient(beheer["app"]).get(f"/api/sak/beeld/{pid}/zoeken").status_code == 401
    assert beeld_ai.ronde(model=model, haal=lambda k: b"x") == 0


def test_een_storing_van_het_model_staat_erbij_en_het_plafond_houdt_tegen(beheer, s3):
    from sak_api import beeld_ai
    from sak_api.db import pool
    br = _bron(beheer, naam="Ingang Zuid AI")
    _aan(beheer)
    begin, _ = _opnames(beheer, br, minuten=1)
    pid, c = beheer["pid"], beheer["c"]
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    vraag = {"soort": "zoek", "vraag": "man, gele hes", "reden": "incident", "bronIds": [br["id"]],
             "van": begin.isoformat(), "tot": (begin + timedelta(minutes=1)).isoformat()}
    zid = c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag).json()["id"]
    klus = TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{klus[1]}/klaar?dienst={GEHEIM}")

    class Stuk(Nep):
        def vraag(self, systeem, invoer, schema):
            return tm.Antwoord(None, fout="APIConnectionError: geen verbinding")
    _ronde_tot_klaar(Stuk(), [])
    z = next(x for x in c.get(f"/api/sak/beeld/{pid}/zoeken").json()["zoekopdrachten"] if x["id"] == zid)
    assert z["stand"] == "mislukt" and "geen verbinding" in z["fout"]
    # Een beschrijving is van één camera en hooguit 5 minuten.
    lang = {**vraag, "soort": "beschrijf", "tot": (begin + timedelta(minutes=6)).isoformat()}
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json=lang).status_code == 422
    # Het maandplafond: wat al uitgegeven is telt mee; daarboven geen nieuwe zoekopdracht.
    with pool().connection() as con:
        con.execute("update sak.beeld_zoek set kosten = 25 where id = %s", (zid,))
    try:
        r = c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag)
        assert r.status_code == 409 and "nog $0.00 over" in r.json()["detail"]["fout"], r.text
    finally:
        with pool().connection() as con:
            con.execute("update sak.beeld_zoek set kosten = 0 where id = %s", (zid,))


def test_beschrijving_is_een_concept_met_tijden(beheer, s3):
    br = _bron(beheer, naam="Podium AI")
    _aan(beheer)
    begin, _ = _opnames(beheer, br, minuten=1)
    pid, c = beheer["pid"], beheer["c"]
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    zid = c.post(f"/api/sak/beeld/{pid}/zoeken", json={
        "soort": "beschrijf", "reden": "incident", "bronIds": [br["id"]], "van": begin.isoformat(),
        "tot": (begin + timedelta(seconds=60)).isoformat()}).json()["id"]
    klus = TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    assert sum(1 for x in klus if x.startswith("beeld ")) == 30        # elke 2 s
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{klus[1]}/klaar?dienst={GEHEIM}")
    model, weg = Nep(soort="beschrijf"), []
    _ronde_tot_klaar(model, weg)
    z = next(x for x in c.get(f"/api/sak/beeld/{pid}/zoeken").json()["zoekopdrachten"] if x["id"] == zid)
    assert z["stand"] == "klaar" and len(model.vragen) == 1 and len(weg) == 30
    assert z["beschrijving"] == [{"tijd": begin.isoformat(), "tekst": "Twee personen lopen het beeld in."}]


def test_zoeken_op_wat_er_gezegd_wordt(beheer, s3, monkeypatch):
    """Alleen bronnen waar geluid mag; het geluid wordt uitgeschreven (één keer per opname, daarna uit
    de cache), letterlijk doorzocht, het mp3'tje gaat altijd weg, en de tekst gaat mee met de opname."""
    from sak_api import beeld, beeld_ai, spraak
    from sak_api.db import pool
    br = _bron(beheer, soort="telefoon", naam="Telefoon Geluid", geluid=True)
    stil = _bron(beheer, naam="Bodycam Stil")              # geen geluid toegestaan: telt niet mee
    _aan(beheer)
    begin, ids = _opnames(beheer, br)
    _opnames(beheer, stil)
    pid, c = beheer["pid"], beheer["c"]
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    vraag = {"soort": "gesproken", "vraag": "hulp, mes", "reden": "incident", "bronIds": [br["id"], stil["id"]],
             "van": begin.isoformat(), "tot": (begin + timedelta(minutes=2)).isoformat()}
    monkeypatch.setattr(spraak, "instelling", lambda: None)
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag).json()["detail"]["fout"].startswith("Er is geen spraakherkenner")
    monkeypatch.setattr(spraak, "instelling", lambda: {"soort": "openai", "model": "whisper-1"})
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "vraag": ", ;"}).status_code == 422
    s = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "alleenSchatting": True}).json()
    assert s["beelden"] == 2 and s["schatting"] == 0.012          # 2 minuten x $0,006
    zid = c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag).json()["id"]

    klus = TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    geluid = [x.split() for x in klus if x.startswith("geluid ")]
    assert len(geluid) == 2 and not any(x.startswith("beeld ") for x in klus) and ".mp3" in geluid[0][2]
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{klus[1]}/klaar?dienst={GEHEIM}")

    teksten = iter(["Kan iemand helpen? Ik heb HULP nodig bij de ingang!", "Hij heeft een mes, bel de politie."])
    uitgeschreven = []
    def nep(audio, mime, woorden, c=None, inleiding=""):
        uitgeschreven.append(mime)
        return next(teksten), "openai/whisper-1"
    monkeypatch.setattr(spraak, "schrijf_uit", nep)
    weg = []
    for _ in range(10):
        if beeld_ai.ronde(model=None, haal=lambda k: b"ID3nep", verwijderaar=weg.append) == 0:
            break
    z = next(x for x in c.get(f"/api/sak/beeld/{pid}/zoeken").json()["zoekopdrachten"] if x["id"] == zid)
    assert z["stand"] == "klaar" and uitgeschreven == ["audio/mpeg", "audio/mpeg"], z
    assert [(t["mate"], t["opnameId"]) for t in z["treffers"]] == [("mogelijk", ids[0]), ("mogelijk", ids[1])]
    assert "hulp nodig" in z["treffers"][0]["waarom"] and "een mes" in z["treffers"][1]["waarom"]
    assert z["kosten"] == pytest.approx(0.012) and len(weg) == 2 and all(k.endswith(".mp3") for k in weg)

    # Opnieuw zoeken op dezelfde opnames: uit de cache, kost niets, geen nieuwe herkenning.
    s = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "vraag": "politie", "alleenSchatting": True}).json()
    assert s["schatting"] == 0
    zid2 = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "vraag": "politie"}).json()["id"]
    klus = TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{klus[1]}/klaar?dienst={GEHEIM}")
    for _ in range(10):
        if beeld_ai.ronde(model=None, haal=lambda k: None, verwijderaar=weg.append) == 0:
            break
    z = next(x for x in c.get(f"/api/sak/beeld/{pid}/zoeken").json()["zoekopdrachten"] if x["id"] == zid2)
    assert z["stand"] == "klaar" and [t["opnameId"] for t in z["treffers"]] == [ids[1]] and z["kosten"] == 0
    assert len(uitgeschreven) == 2

    # De tekst gaat mee met de opname.
    with pool().connection() as con:
        con.execute("update sak.beeld_opname set stand = 'verwijderd' where id = %s", (ids[0],))
    beeld.opruimen(verwijderaar=lambda k: None)
    with pool().connection() as con:
        over = [str(r["opname_id"]) for r in con.execute("select opname_id from sak.beeld_transcript where opname_id = any(%s)",
                                                          ([uuid.UUID(i) for i in ids],)).fetchall()]
    assert over == [ids[1]]


def test_letterlijk_zoeken_zonder_hoofdletters_en_accenten():
    from sak_api.beeld_ai import _termen, treffer_in
    assert _termen("Hulp, mes;  politie\n x") == ["hulp", "mes", "politie"]
    assert treffer_in("Ik zie een MES!", ["mes"])[0] == "sterk"
    assert treffer_in("messing", ["mes"]) is None                  # korte woorden: alleen heel
    assert treffer_in("Café de Zwaan", ["cafe"]) is not None
    assert treffer_in("ambulance graag", ["ambulance", "mes"])[0] == "mogelijk"


def test_zoeken_op_een_kenteken_leest_op_volle_breedte(beheer, s3):
    """Gericht op één (deel van een) kenteken: beelden op 1280 breed (op 768 is een kenteken niet te
    lezen), dus een hogere schatting; minstens twee zekere tekens; het staat in de vraag en het logboek."""
    from sak_api.db import pool
    br = _bron(beheer, naam="Parkeerplaats AI")
    _aan(beheer)
    begin, _ = _opnames(beheer, br, minuten=1)
    pid, c = beheer["pid"], beheer["c"]
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    vraag = {"soort": "zoek", "vraag": "voertuig: soort voertuig: bestelbus; kleur: wit", "reden": "incident", "bronIds": [br["id"]],
             "van": begin.isoformat(), "tot": (begin + timedelta(minutes=1)).isoformat()}
    gewoon = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "alleenSchatting": True}).json()["schatting"]
    scherp = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "kenteken": "vx-12?-b", "alleenSchatting": True}).json()["schatting"]
    assert scherp > 1.5 * gewoon
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "kenteken": "?-?"}).status_code == 422
    assert c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "kenteken": "AB'; drop"}).status_code == 422
    # Alleen een kenteken mag ook.
    zid = c.post(f"/api/sak/beeld/{pid}/zoeken", json={**vraag, "vraag": "", "kenteken": "vx-12?-b"}).json()["id"]
    klus = TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    beelden = [x.split() for x in klus if x.startswith("beeld ")]
    assert beelden and all(b[4] == "1280" for b in beelden)
    with pool().connection() as con:
        z = con.execute("select vraag, breedte from sak.beeld_zoek where id = %s", (zid,)).fetchone()
        log = con.execute("select details->>'vraag' as v from audit.log where actie = 'beeld.ai_zoeken'"
                          " and details->>'zoek' = %s", (zid,)).fetchone()["v"]
    assert z["breedte"] == 1280 and z["vraag"] == "kenteken (deel, ? = onbekend): VX12?B" == log


def test_plaatjes_van_een_mislukte_stap_blijven_niet_in_de_opslag(beheer, s3):
    """Gevonden in de e2e (25-12-2026): plaatjes die niet te lezen waren, of die een mislukte
    beeldklus al uploadde, bleven in de opslag staan. Alleen het plaatje van een treffer mag blijven."""
    from sak_api import beeld
    from sak_api.db import pool
    a, b = _bron(beheer, naam="Ingang Oost AI"), _bron(beheer, naam="Ingang West AI")
    _aan(beheer)
    begin, _ = _opnames(beheer, a)
    _opnames(beheer, b)
    pid, c = beheer["pid"], beheer["c"]
    c.put(f"/api/sak/beeld/{pid}/ai", json={"aan": True})
    vraag = {"soort": "zoek", "vraag": "rode jas", "reden": "vermissing", "bronIds": [a["id"], b["id"]],
             "van": begin.isoformat(), "tot": (begin + timedelta(minutes=1)).isoformat()}
    zid = c.post(f"/api/sak/beeld/{pid}/zoeken", json=vraag).json()["id"]
    beeldklus = lambda: TestClient(beheer["app"]).get(f"/api/beeld/beeldklus?dienst={GEHEIM}").text.splitlines()
    eerste, tweede = beeldklus(), beeldklus()
    assert eerste[0] == tweede[0] == "klus" and eerste[1] != tweede[1]
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{eerste[1]}/klaar?dienst={GEHEIM}")
    TestClient(beheer["app"]).post(f"/api/beeld/beeldklus/{tweede[1]}/mislukt?dienst={GEHEIM}", json={"fout": "schijf vol"})
    with pool().connection() as con:
        rijen = con.execute("select nr, sleutel, taak_id from sak.beeld_zoek_beeld where zoek_id = %s order by nr", (zid,)).fetchall()
    van_mislukt = {r["sleutel"] for r in rijen if str(r["taak_id"]) == tweede[1]}
    goed = [r for r in rijen if str(r["taak_id"]) == eerste[1]]
    raak, leeg = goed[0], goed[1]
    assert van_mislukt
    weg = []
    from sak_api import beeld_ai
    for _ in range(20):
        if beeld_ai.ronde(model=Nep({raak["nr"]: "sterk"}), haal=lambda k: b"" if k == leeg["sleutel"] else b"\xff\xd8nep",
                          verwijderaar=weg.append) == 0:
            break
    # Meteen: het onleesbare plaatje en wat de mislukte stap uploadde; het plaatje van de treffer blijft.
    assert leeg["sleutel"] in weg and van_mislukt <= set(weg) and raak["sleutel"] not in weg
    # En na een tijdje ruimt opruimen alles op wat nog geen 'weg' heet, behalve de treffer.
    with pool().connection() as con:
        con.execute("update sak.beeld_zoek set klaar_op = now() - interval '6 minutes' where id = %s", (zid,))
    nog = []
    beeld.opruimen(verwijderaar=nog.append)
    assert raak["sleutel"] not in nog
    with pool().connection() as con:
        over = [r["sleutel"] for r in con.execute("select sleutel from sak.beeld_zoek_beeld where zoek_id = %s and stand <> 'weg'",
                                                  (zid,)).fetchall()]
    assert over == [raak["sleutel"]]
