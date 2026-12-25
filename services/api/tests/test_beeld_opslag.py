"""Beeld opslaan (Boaz, 24-12-2026): elk stuk van een minuut gaat rechtstreeks naar de
objectopslag, is binnen de termijn te downloaden en wordt daarna verwijderd."""
import os
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from test_beheer import _naam, aanmelden, beheer  # noqa: F401  (fixtures)
from test_beeld import GEHEIM, _aan, _bron, media  # noqa: F401

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


@pytest.fixture(autouse=True)
def schoon(beheer):
    """Het testproject is gedeeld met test_beeld: laat het achter zoals het begon (uit, standaardtermijn)."""
    yield
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("delete from sak.beeld_project where project_id = %s", (beheer["pid"],))


@pytest.fixture
def s3(monkeypatch, media):
    for k, v in {"ADRES": "https://fsn1.opslag.voorbeeld", "BAK": "sak-beeld", "REGIO": "fsn1",
                 "SLEUTEL": "TESTSLEUTEL", "GEHEIM": "testgeheim"}.items():
        monkeypatch.setenv(f"BEELD_S3_{k}", v)


def _stuk(app, pad, bestand="2026-12-24_03-10-00-000000_+0100.mp4", duur="1m0.04s", dienst=GEHEIM):
    return TestClient(app).post(f"/api/beeld/opname?dienst={dienst}",
                                json={"pad": pad, "bestand": bestand, "duur": duur, "bytes": 15_000_000})


def _rij(oid):
    from sak_api.db import pool
    with pool().connection() as con:
        return con.execute("select * from sak.beeld_opname where id = %s", (oid,)).fetchone()


def test_duur_en_begin_uit_mediamtx():
    from sak_api.beeld import _begin, _duur_ms
    assert _duur_ms("1m0.04s") == 60040 and _duur_ms("59.5") == 59500 and _duur_ms("1h2m") == 3_720_000
    assert _begin("2026-12-24_03-10-00-000000_+0100", 0) == datetime(2026, 12, 24, 2, 10, tzinfo=timezone.utc)
    assert _begin("2026-12-24_03-10-00-500000", 0) == datetime(2026, 12, 24, 3, 10, 0, 500000, tzinfo=timezone.utc)
    nu = datetime.now(timezone.utc)
    assert abs((_begin("rommel.mp4", 60_000) - (nu - timedelta(minutes=1))).total_seconds()) < 5


def test_zonder_opslag_of_uit_gaat_het_stuk_weg(beheer, media):
    br = _bron(beheer)
    _aan(beheer)
    beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/opslag", json={"opslaan": True, "bewaarDagen": 90, "meldingDagen": 90})
    r = _stuk(beheer["app"], br["pad"])
    assert r.status_code == 200 and r.text.startswith("weg")      # geen objectopslag ingesteld
    assert _stuk(beheer["app"], br["pad"], dienst="raden").status_code == 401
    o = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()
    assert o["opslag"] == {"ingesteld": False, "opslaan": True, "bewaarDagen": 90, "meldingDagen": 90}


def test_een_stuk_krijgt_een_uploadlink_en_is_daarna_te_downloaden(beheer, s3):
    br = _bron(beheer, soort="telefoon", naam="Telefoon Jan")
    _aan(beheer, False)     # het testproject is gedeeld; eerst zelf uit
    assert _stuk(beheer["app"], br["pad"]).text.startswith("weg")     # beeld staat nog uit
    _aan(beheer)
    regels = _stuk(beheer["app"], br["pad"]).text.splitlines()
    assert regels[0] == "bewaar", regels
    oid, url = regels[1], urlsplit(regels[2])
    assert url.netloc == "fsn1.opslag.voorbeeld" and url.path.startswith(f"/sak-beeld/beeld/{beheer['pid']}/{br['id']}/2026-12-24/")
    q = parse_qs(url.query)
    assert q["X-Amz-Expires"] == ["900"] and "X-Amz-Signature" in q
    r = _rij(oid)
    assert r["stand"] == "upload" and r["duur_ms"] == 60040
    assert r["begin_op"] == datetime(2026, 12, 24, 2, 10, tzinfo=timezone.utc)
    # De begintijd volgens de beeldserver gaat terug, voor creation_time in de mp4 (opslaan.sh).
    assert regels[4] == "2026-12-24T02:10:00.000000Z"
    assert r["bewaren_tot"] == r["begin_op"] + timedelta(days=90)
    # Nog niet klaar: niet te downloaden. (In de naam: Nederlandse tijd.)
    assert beheer["c"].get(f"/api/sak/beeld/opnames/{oid}/download", follow_redirects=False).status_code == 404
    assert TestClient(beheer["app"]).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}").status_code == 200
    lijst = beheer["c"].get(f"/api/sak/beeld/bronnen/{br['id']}/opnames").json()
    assert [x["id"] for x in lijst["opnames"]] == [oid] and lijst["opnames"][0]["stand"] == "klaar"
    d = beheer["c"].get(f"/api/sak/beeld/opnames/{oid}/download", follow_redirects=False)
    assert d.status_code == 302
    q = parse_qs(urlsplit(d.headers["location"]).query)
    assert q["X-Amz-Expires"] == ["300"]
    assert q["response-content-disposition"] == ['attachment; filename="Telefoon-Jan_2026-12-24_03-10-00.mp4"']
    from sak_api.db import pool
    with pool().connection() as con:
        n = con.execute("select count(*) as n from audit.log where actie = 'beeld.gedownload'"
                        " and details->>'opname' = %s", (oid,)).fetchone()["n"]
    assert n == 1
    # Bekijken in de app (ook op de telefoon): inline, met vaste soort (Safari speelt geen
    # octet-stream), langer geldig voor de stukjes die een speler opvraagt, en eigen regel in het logboek.
    k = beheer["c"].get(f"/api/sak/beeld/opnames/{oid}/download?bekijken=1", follow_redirects=False)
    assert k.status_code == 302
    q = parse_qs(urlsplit(k.headers["location"]).query)
    assert q["response-content-disposition"] == ['inline; filename="Telefoon-Jan_2026-12-24_03-10-00.mp4"']
    assert q["response-content-type"] == ["video/mp4"] and q["X-Amz-Expires"] == ["1800"]
    with pool().connection() as con:
        acties = [x["actie"] for x in con.execute("select actie from audit.log where details->>'opname' = %s"
                                                   " and actie like 'beeld.%%' order by tijd", (oid,)).fetchall()]
    assert acties[-2:] == ["beeld.gedownload", "beeld.bekeken"]


def test_een_upload_die_blijft_hangen_heet_mislukt(beheer, s3):
    br = _bron(beheer)
    _aan(beheer)
    oid = _stuk(beheer["app"], br["pad"]).text.splitlines()[1]
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.beeld_opname set gemaakt = now() - interval '2 hours' where id = %s", (oid,))
    lijst = beheer["c"].get(f"/api/sak/beeld/bronnen/{br['id']}/opnames").json()["opnames"]
    assert lijst[0]["stand"] == "mislukt"    # nooit stil als "upload" laten staan


def test_termijn_instelbaar_langer_bewaren_bij_een_melding_en_daarna_weg(beheer, s3):
    br = _bron(beheer)
    _aan(beheer)
    r = beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/opslag",
                        json={"opslaan": True, "bewaarDagen": 90, "meldingDagen": 30})
    assert r.status_code == 422        # melding korter dan gewoon: nee
    r = beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/opslag",
                        json={"opslaan": True, "bewaarDagen": 7, "meldingDagen": 90})
    assert r.status_code == 200 and r.json()["opslag"]["bewaarDagen"] == 7
    nu = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=1)))
    bestand = nu.strftime("%Y-%m-%d_%H-%M-%S-%f_+0100")
    a = _stuk(beheer["app"], br["pad"], bestand=bestand).text.splitlines()[1]
    b = _stuk(beheer["app"], br["pad"], bestand=bestand).text.splitlines()[1]
    assert (_rij(a)["bewaren_tot"] - _rij(a)["begin_op"]).days == 7
    # Een melding uit een ander project mag er niet aan.
    from sak_api.db import pool
    with pool().connection() as con:
        vreemd = con.execute("select id from sak.melding where project_id <> %s limit 1", (beheer["pid"],)).fetchone()
    if vreemd:
        assert beheer["c"].post(f"/api/sak/beeld/opnames/{a}/bewaren",
                                json={"meldingId": str(vreemd["id"])}).status_code == 422
    l = beheer["c"].post(f"/api/sak/beeld/opnames/{a}/bewaren", json={})
    assert l.status_code == 200, l.text
    assert (_rij(a)["bewaren_tot"] - _rij(a)["begin_op"]).days == 90
    # Opslaan uit: nieuwe stukken gaan weg.
    beheer["c"].put(f"/api/sak/beeld/{beheer['pid']}/opslag", json={"opslaan": False, "bewaarDagen": 7, "meldingDagen": 90})
    assert _stuk(beheer["app"], br["pad"]).text.startswith("weg")
    # De termijn van b is om: opruimen verwijdert hem uit de opslag, a blijft.
    with pool().connection() as con:
        con.execute("update sak.beeld_opname set bewaren_tot = now() - interval '1 minute' where id = %s", (b,))
    from sak_api import beeld
    weg = []
    beeld.opruimen(verwijderaar=weg.append)
    assert _rij(b)["sleutel"] in weg and _rij(a)["sleutel"] not in weg
    assert _rij(b)["stand"] == "verwijderd" and _rij(a)["stand"] == "upload"
    assert beheer["c"].post(f"/api/sak/beeld/opnames/{b}/bewaren", json={}).status_code == 404
    lijst = beheer["c"].get(f"/api/sak/beeld/bronnen/{br['id']}/opnames").json()["opnames"]
    assert b not in [x["id"] for x in lijst]


def test_mislukt_verwijderen_blijft_staan_voor_de_volgende_ronde(beheer, s3):
    br = _bron(beheer)
    _aan(beheer)
    oid = _stuk(beheer["app"], br["pad"]).text.splitlines()[1]
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.beeld_opname set bewaren_tot = now() - interval '1 minute' where id = %s", (oid,))
    from sak_api import beeld

    def stuk(_):
        raise OSError("opslag onbereikbaar")
    beeld.opruimen(verwijderaar=stuk)
    assert _rij(oid)["stand"] == "upload"        # niet als verwijderd boeken wat er nog staat
    beeld.opruimen(verwijderaar=lambda k: None)
    assert _rij(oid)["stand"] == "verwijderd"


def test_personeel_ziet_geen_opnames(beheer, s3):
    br = _bron(beheer)
    _aan(beheer)
    oid = _stuk(beheer["app"], br["pad"]).text.splitlines()[1]
    TestClient(beheer["app"]).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
    anoniem = TestClient(beheer["app"])
    assert anoniem.get(f"/api/sak/beeld/bronnen/{br['id']}/opnames").status_code == 401
    assert anoniem.get(f"/api/sak/beeld/opnames/{oid}/download", follow_redirects=False).status_code == 401


def test_geluid_alleen_bij_een_bron_die_het_mag_en_meeluisteren_staat_in_het_logboek(beheer, s3):
    _aan(beheer)
    tel = _bron(beheer, soort="telefoon", naam="Telefoon Sanne")
    cam = _bron(beheer, soort="bodycam", naam="Bodycam zonder geluid")
    o = {b["id"]: b for b in beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["bronnen"]}
    assert o[tel["id"]]["geluid"] is True and o[cam["id"]]["geluid"] is False     # telefoon: de zender kiest zelf
    assert _stuk(beheer["app"], tel["pad"]).text.splitlines()[3] == "met-geluid"
    assert _stuk(beheer["app"], cam["pad"]).text.splitlines()[3] == "zonder-geluid"
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{tel['id']}/kijken").json()["geluid"] is True
    # Meeluisteren bij een bron zonder geluid: nee. Bij een bron met geluid: in het logboek.
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{cam['id']}/luisteren").status_code == 409
    assert beheer["c"].post(f"/api/sak/beeld/bronnen/{tel['id']}/luisteren").status_code == 200
    from sak_api.db import pool
    with pool().connection() as con:
        n = con.execute("select count(*) as n from audit.log where actie = 'beeld.meegeluisterd'"
                        " and details->>'bron' = %s", (tel["id"],)).fetchone()["n"]
    assert n == 1
    # Uitzetten: daarna gaat het geluid uit de opslag; leeg laten bij wijzigen houdt de stand.
    r = beheer["c"].put(f"/api/sak/beeld/bronnen/{tel['id']}", json={"naam": "Telefoon Sanne", "geluid": False})
    assert r.status_code == 200
    assert _stuk(beheer["app"], tel["pad"]).text.splitlines()[3] == "zonder-geluid"
    beheer["c"].put(f"/api/sak/beeld/bronnen/{tel['id']}", json={"naam": "Telefoon S."})
    assert _stuk(beheer["app"], tel["pad"]).text.splitlines()[3] == "zonder-geluid"
    # Een bodycam mag geluid als de meldkamer dat bewust aanzet.
    br = _bron(beheer, soort="bodycam", naam="Bodycam met geluid", geluid=True)
    assert _stuk(beheer["app"], br["pad"]).text.splitlines()[3] == "met-geluid"


def test_personeel_streamt_met_een_knop_eigen_bron_en_elke_start_een_nieuwe_sleutel(beheer, media):
    from test_beeld import _toegang
    tel = aanmelden(beheer, _naam())
    pid = beheer["pid"]
    # Beeld uit: de knop verschijnt niet, en starten zegt waarom.
    _aan(beheer, False)
    e = next(x for x in tel.get("/api/mobiel/beeld").json()["evenementen"] if x["projectId"] == pid)
    assert e["aan"] is False and e["kan"] is False
    r = tel.post(f"/api/mobiel/beeld/{pid}/start")
    assert r.status_code == 409 and "niet aangezet" in r.json()["detail"]["fout"]
    _aan(beheer)
    assert next(x for x in tel.get("/api/mobiel/beeld").json()["evenementen"] if x["projectId"] == pid)["kan"] is True
    a = tel.post(f"/api/mobiel/beeld/{pid}/start").json()
    assert a["whip"].endswith("/whip") and a["sleutel"].startswith("beeld_") and a["geluid"] is True
    pad = a["whip"].split("/")[-2]
    assert _toegang(beheer["app"], pad, "publish", a["sleutel"]).status_code == 200
    # Tweede start: dezelfde bron, nieuwe sleutel; de oude werkt niet meer.
    b = tel.post(f"/api/mobiel/beeld/{pid}/start").json()
    assert b["bron"] == a["bron"] and b["sleutel"] != a["sleutel"]
    assert _toegang(beheer["app"], pad, "publish", a["sleutel"]).status_code == 401
    assert _toegang(beheer["app"], pad, "publish", b["sleutel"]).status_code == 200
    # De meldkamer ziet de bron, op naam van de drager.
    bron = next(x for x in beheer["c"].get(f"/api/sak/beeld/{pid}").json()["bronnen"] if x["id"] == a["bron"])
    assert bron["soort"] == "telefoon" and bron["dragerId"] and bron["naam"].startswith("Telefoon ")
    # Niet voor een evenement waar je niet werkt.
    assert tel.post(f"/api/mobiel/beeld/{uuid.uuid4()}/start").status_code == 403


def test_knippen_over_minuten_heen_en_een_foto(beheer, s3):
    """Een stuk over twee stukken van een minuut heen, met een gat erin; en een foto. De beeldserver
    krijgt precies wat hij nodig heeft (knippen.sh), downloaden staat in het logboek."""
    from sak_api.db import pool
    with pool().connection() as con:      # gedeelde database: geen klussen van een eerdere run voor
        con.execute("update sak.beeld_export set stand = 'mislukt' where stand in ('wacht', 'bezig')")
    br = _bron(beheer, soort="telefoon", naam="Telefoon Knip")
    _aan(beheer)
    app, c = beheer["app"], beheer["c"]
    ids = []
    # 03:10:00-03:11:00 en, na een gat van 30 s, 03:11:30-03:12:30 (Nederlandse tijd = UTC+1)
    for naam in ("2026-12-24_03-10-00-000000_+0100.mp4", "2026-12-24_03-11-30-000000_+0100.mp4"):
        oid = _stuk(app, br["pad"], bestand=naam, duur="1m0s").text.splitlines()[1]
        TestClient(app).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
        ids.append(oid)
    mk = lambda **k: c.post(f"/api/sak/beeld/bronnen/{br['id']}/knippen", json=k)   # noqa: E731
    assert mk(soort="video", van="2026-12-24T02:20:00Z", tot="2026-12-24T02:21:00Z").status_code == 422   # geen beeld
    assert mk(soort="video", van="2026-12-24T02:10:00Z", tot="2026-12-24T04:11:00Z").status_code == 422   # te lang
    r = mk(soort="video", van="2026-12-24T02:10:30Z", tot="2026-12-24T02:12:00Z")
    assert r.status_code == 200, r.text
    assert r.json()["stand"] == "wacht"
    klus = TestClient(app).get(f"/api/beeld/klus?dienst={GEHEIM}").text.splitlines()
    assert TestClient(app).get("/api/beeld/klus?dienst=raden").status_code == 401
    assert klus[0] == "klus" and klus[1] == r.json()["id"] and klus[2] == "video"
    assert float(klus[3]) == 30.0              # 30 s in het eerste stuk
    assert float(klus[4]) == 60.0              # 30 s + (gat telt niet) 30 s
    assert klus[5] == "2026-12-24T02:10:30Z" and "Telefoon Knip" in klus[6] and "24-12-2026 03:10:30" in klus[6]
    assert urlsplit(klus[7]).path.startswith(f"/sak-beeld/export/{beheer['pid']}/{br['id']}/")
    assert len(klus[8:]) == 2 and all("X-Amz-Signature" in x for x in klus[8:])
    assert TestClient(app).get(f"/api/beeld/klus?dienst={GEHEIM}").text == "niets\n"      # al bezig: niet dubbel
    knip = c.get(f"/api/sak/beeld/bronnen/{br['id']}/knipsels").json()["knipsels"][0]
    assert knip["stand"] == "bezig"
    assert c.get(f"/api/sak/beeld/knipsels/{knip['id']}/download", follow_redirects=False).status_code == 404
    TestClient(app).post(f"/api/beeld/klus/{knip['id']}/klaar?dienst={GEHEIM}&bytes=1234")
    d = c.get(f"/api/sak/beeld/knipsels/{knip['id']}/download", follow_redirects=False)
    assert d.status_code == 302
    assert parse_qs(urlsplit(d.headers["location"]).query)["response-content-disposition"] == [
        'attachment; filename="Telefoon-Knip_2026-12-24_03-10-30_tot_03-12-00.mp4"']
    q = parse_qs(urlsplit(c.get(f"/api/sak/beeld/knipsels/{knip['id']}/download?bekijken=1",
                                follow_redirects=False).headers["location"]).query)
    assert q["response-content-type"] == ["video/mp4"] and q["response-content-disposition"][0].startswith("inline;")
    # Foto: één stuk, het moment erin.
    f = mk(soort="foto", van="2026-12-24T02:11:45Z").json()
    klus = TestClient(app).get(f"/api/beeld/klus?dienst={GEHEIM}").text.splitlines()
    assert klus[2] == "foto" and float(klus[3]) == 15.0 and len(klus[8:]) == 1 and klus[7].split("?")[0].endswith(".jpg")
    TestClient(app).post(f"/api/beeld/klus/{f['id']}/mislukt?dienst={GEHEIM}", json={"fout": "foto maken mislukt (ffmpeg)"})
    lijst = {k["id"]: k for k in c.get(f"/api/sak/beeld/bronnen/{br['id']}/knipsels").json()["knipsels"]}
    assert (lijst[f["id"]]["stand"], lijst[f["id"]]["fout"]) == ("mislukt", "foto maken mislukt (ffmpeg)")
    from sak_api.db import pool
    with pool().connection() as con:
        acties = [x["actie"] for x in con.execute("select actie from audit.log where details->>'export' = %s order by tijd",
                                                   (knip["id"],)).fetchall()]
    assert acties == ["beeld.knip_gevraagd", "beeld.knip_gedownload", "beeld.knip_bekeken"]
    with pool().connection() as con:      # niets laten klaarstaan voor de beeldserver van de e2e
        con.execute("update sak.beeld_export set stand = 'mislukt' where stand in ('wacht', 'bezig')")
    # Opruimen: over de termijn gaat een knipsel ook uit de opslag.
    with pool().connection() as con:
        con.execute("update sak.beeld_export set bewaren_tot = now() - interval '1 day' where id = %s", (knip["id"],))
    weg = []
    from sak_api.beeld import opruimen
    opruimen(verwijderaar=weg.append)
    assert any(k.endswith(".mp4") and "/export/" in "/" + k for k in weg)


def test_opslaan_stokt_en_een_krappe_schijf_staan_in_rood(beheer, s3):
    """Live, maar al minuten geen nieuw opgeslagen stuk: 'stokt'. En de beeldserver meldt zijn vrije schijf."""
    from sak_api.db import pool
    br = _bron(beheer, soort="telefoon", naam="Telefoon Stokt")
    _aan(beheer)
    with pool().connection() as con:
        con.execute("update sak.beeld_bron set live = true, live_sinds = now() - interval '10 minutes' where id = %s", (br["id"],))
        con.execute("insert into sak.beeld_dienst (id, bereikbaar, gecontroleerd) values (true, true, now())"
                    " on conflict (id) do update set bereikbaar = true, gecontroleerd = now()")
    stand = lambda: next(b for b in beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["bronnen"] if b["id"] == br["id"])  # noqa: E731
    assert stand()["opslag"] == "stokt"
    oid = _stuk(beheer["app"], br["pad"], bestand="x.mp4").text.splitlines()[1]
    TestClient(beheer["app"]).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
    assert stand()["opslag"] == "ok"
    # Vrije schijf: bij elk stuk meegestuurd, krap onder 5 GB.
    TestClient(beheer["app"]).post(f"/api/beeld/opname?dienst={GEHEIM}",
                                   json={"pad": br["pad"], "bestand": "y.mp4", "duur": "60", "bytes": 1, "vrij_mb": 3200})
    d = beheer["c"].get(f"/api/sak/beeld/{beheer['pid']}").json()["mediadienst"]
    assert d["schijfVrijMb"] == 3200 and d["schijf"] == "krap"
    with pool().connection() as con:
        con.execute("update sak.beeld_bron set live = false where id = %s", (br["id"],))


def test_beheerder_wist_zelf_per_opname_camera_en_evenement_beeld_bij_een_melding_blijft(beheer, s3, monkeypatch):
    """Boaz 24-12-2026: "ik kan zelf de beelden ook gewoon wissen. als er niets mee aan de hand is."""
    from sak_api import beeld
    from sak_api.db import pool
    from test_beheer import ingelogd
    weg = []
    monkeypatch.setattr(beeld, "opruimen", lambda verwijderaar=None: weg.append(1) or 0)
    a_bron, b_bron = _bron(beheer, naam="Wis A"), _bron(beheer, naam="Wis B")
    _aan(beheer)
    nu = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=1))).strftime("%Y-%m-%d_%H-%M-%S-%f_+0100")

    def klaar(pad):
        oid = _stuk(beheer["app"], pad, bestand=nu).text.splitlines()[1]
        TestClient(beheer["app"]).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
        return oid
    a1, a2, a_melding = klaar(a_bron["pad"]), klaar(a_bron["pad"]), klaar(a_bron["pad"])
    b1 = klaar(b_bron["pad"])
    bezig = _stuk(beheer["app"], b_bron["pad"], bestand=nu).text.splitlines()[1]      # nog niet geüpload
    with pool().connection() as con:
        m = con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, type, prioriteit)"
                        " select %s, opdrachtgever_id, id, now(), 'medewerker', 'Overig', 'P3' from ssot.project where id = %s"
                        " returning id", (uuid.uuid4(), beheer["pid"])).fetchone()
    assert beheer["c"].post(f"/api/sak/beeld/opnames/{a_melding}/bewaren", json={"meldingId": str(m["id"])}).status_code == 200

    # Alleen de beheerder, en alleen met bevestiging.
    centralist = ingelogd(beheer["app"], {"sak": "centralist"})
    assert centralist.post(f"/api/sak/beeld/opnames/{a1}/wissen", json={"bevestigd": True}).status_code == 403
    assert beheer["c"].post(f"/api/sak/beeld/opnames/{a1}/wissen", json={}).status_code == 422

    # Eén opname.
    r = beheer["c"].post(f"/api/sak/beeld/opnames/{a1}/wissen", json={"bevestigd": True})
    assert r.status_code == 200 and r.json()["gewist"] == 1 and weg
    lijst = lambda bid: [x["id"] for x in beheer["c"].get(f"/api/sak/beeld/bronnen/{bid}/opnames").json()["opnames"]]  # noqa: E731
    assert a1 not in lijst(a_bron["id"]) and a2 in lijst(a_bron["id"])
    assert beheer["c"].get(f"/api/sak/beeld/opnames/{a1}/download", follow_redirects=False).status_code == 404
    # Een opname bij een melding alleen met een eigen, tweede bevestiging.
    r = beheer["c"].post(f"/api/sak/beeld/opnames/{a_melding}/wissen", json={"bevestigd": True})
    assert r.status_code == 409 and r.json()["detail"]["melding"] is True

    # Per camera: de melding blijft staan en wordt geteld.
    r = beheer["c"].post(f"/api/sak/beeld/bronnen/{a_bron['id']}/wissen", json={"bevestigd": True})
    assert r.json() == {"gewist": 1, "knipsels": 0, "overgeslagenMelding": 1}
    assert lijst(a_bron["id"]) == [a_melding]
    # Per evenement: b1 weg, wat nog wordt geüpload blijft (anders blijft het in de opslag staan).
    r = beheer["c"].post(f"/api/sak/beeld/{beheer['pid']}/wissen", json={"bevestigd": True})
    assert r.status_code == 200 and r.json()["gewist"] >= 1
    assert b1 not in lijst(b_bron["id"]) and bezig in lijst(b_bron["id"]) and a_melding in lijst(a_bron["id"])

    # Het logboek: wie, wat, wanneer.
    with pool().connection() as con:
        regels = con.execute("select gebruiker_id, details from audit.log where actie = 'beeld.gewist'"
                             " and details->>'project' = %s order by tijd desc limit 3", (str(beheer["pid"]),)).fetchall()
    assert [("evenement" in x["details"], x["details"].get("bron"), x["details"].get("opname")) for x in regels] == [
        (True, None, None), (False, a_bron["id"], None), (False, None, a1)]
    assert regels[1]["details"]["overgeslagen_melding"] == 1 and all(x["gebruiker_id"] for x in regels)


def test_rustige_kopie_hooguit_vijf_minuten_en_een_eigen_naam(beheer, s3):
    """Achteraf stabiliseren (knippen.sh, vidstab): een eigen soort knipsel, hooguit 5 minuten, het
    origineel blijft staan; de download heet _rustig."""
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update sak.beeld_export set stand = 'mislukt' where stand in ('wacht', 'bezig')")
    br = _bron(beheer, soort="telefoon", naam="Telefoon Rustig")
    _aan(beheer)
    app, c = beheer["app"], beheer["c"]
    oid = _stuk(app, br["pad"], bestand="2026-12-24_04-00-00-000000_+0100.mp4", duur="1m0s").text.splitlines()[1]
    TestClient(app).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
    mk = lambda **k: c.post(f"/api/sak/beeld/bronnen/{br['id']}/knippen", json={"soort": "rustig", **k})
    r = mk(van="2026-12-24T03:00:00Z", tot="2026-12-24T03:06:00Z")
    assert r.status_code == 422 and "5 minuten" in r.json()["detail"]["fout"]
    assert mk(van="2026-12-24T03:00:10Z", tot="2026-12-24T03:00:10Z").status_code == 422
    k = mk(van="2026-12-24T03:00:10Z", tot="2026-12-24T03:00:40Z").json()
    assert k["soort"] == "rustig" and k["stand"] == "wacht"
    klus = TestClient(app).get(f"/api/beeld/klus?dienst={GEHEIM}").text.splitlines()
    assert klus[1] == k["id"] and klus[2] == "rustig" and float(klus[3]) == 10.0 and float(klus[4]) == 30.0
    assert klus[7].split("?")[0].endswith(".mp4")
    TestClient(app).post(f"/api/beeld/klus/{k['id']}/klaar?dienst={GEHEIM}&bytes=99")
    d = c.get(f"/api/sak/beeld/knipsels/{k['id']}/download", follow_redirects=False)
    assert parse_qs(urlsplit(d.headers["location"]).query)["response-content-disposition"] == [
        'attachment; filename="Telefoon-Rustig_2026-12-24_04-00-10_tot_04-00-40_rustig.mp4"']
    assert _rij(oid)["stand"] == "klaar"           # het origineel blijft


def test_rustig_bij_bekijken_een_kopie_per_opname_en_foto_s_gaan_voor(beheer, s3):
    """Opent iemand een opname, dan vraagt de speler een rustige kopie van die minuut. Eén per opname
    (de tweede kijker krijgt dezelfde), niet in de lijst met knipsels, en een foto die daarna gevraagd
    wordt, maakt de beeldserver eerst (daar wacht iemand op)."""
    from sak_api.db import pool
    from test_beheer import ingelogd
    with pool().connection() as con:
        con.execute("update sak.beeld_export set stand = 'mislukt' where stand in ('wacht', 'bezig')")
    br = _bron(beheer, soort="telefoon", naam="Telefoon Kijk")
    _aan(beheer)
    app, c = beheer["app"], beheer["c"]
    oid = _stuk(app, br["pad"], bestand="2026-12-24_05-00-00-000000_+0100.mp4", duur="1m0s").text.splitlines()[1]
    assert c.post(f"/api/sak/beeld/opnames/{oid}/rustig").status_code == 404        # nog niet klaar
    TestClient(app).post(f"/api/beeld/opname/{oid}/klaar?dienst={GEHEIM}")
    k = c.post(f"/api/sak/beeld/opnames/{oid}/rustig").json()
    assert k["soort"] == "rustig" and k["stand"] == "wacht"
    assert k["van"] == "2026-12-24T04:00:00+00:00" and k["tot"] == "2026-12-24T04:01:00+00:00"
    centralist = ingelogd(app, {"sak": "centralist"})
    assert centralist.post(f"/api/sak/beeld/opnames/{oid}/rustig").json()["id"] == k["id"]
    assert c.get(f"/api/sak/beeld/bronnen/{br['id']}/knipsels").json()["knipsels"] == []
    foto = c.post(f"/api/sak/beeld/bronnen/{br['id']}/knippen", json={"soort": "foto", "van": "2026-12-24T04:00:30Z"}).json()
    eerst = TestClient(app).get(f"/api/beeld/klus?dienst={GEHEIM}").text.splitlines()
    assert eerst[1] == foto["id"]
    dan = TestClient(app).get(f"/api/beeld/klus?dienst={GEHEIM}").text.splitlines()
    assert dan[1] == k["id"] and dan[2] == "rustig" and float(dan[3]) == 0.0 and float(dan[4]) == 60.0
    TestClient(app).post(f"/api/beeld/klus/{k['id']}/klaar?dienst={GEHEIM}&bytes=10")
    assert c.get(f"/api/sak/beeld/knipsels/{k['id']}").json()["stand"] == "klaar"
    with pool().connection() as con:
        n = con.execute("select count(*) as n from audit.log where actie = 'beeld.rustig_gevraagd' and details->>'opname' = %s",
                        (oid,)).fetchone()["n"]
    assert n == 1
