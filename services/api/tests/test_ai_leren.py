"""De AI inleren: werkinstructie per project en voorbeelden uit wat de meldkamer
zelf indeelde (Boaz, 15-12-2026: "instructie + leren van correcties")."""
import json
import os
import time
import uuid

import psycopg
import pytest

from sak_api import taalmodel as tm

from test_systeem import _inloggen, _NepAI, _zet, nep_ai, sys  # noqa: F401  (fixtures)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


# ---------------------------------------------------------------- zonder database

def test_voorbeelden_kiezen_op_gedeelde_woorden_en_nooit_een_uitgezette():
    vb = [{"id": "a", "berichten": ["Gevecht bij de garderobe"], "indeling": "melding"},
          {"id": "b", "berichten": ["Iemand flauwgevallen in de kelder"], "indeling": "melding"},
          {"id": "c", "berichten": ["Iemand flauwgevallen bij de kelder trap"], "indeling": "melding", "uit": True},
          {"id": "d", "berichten": ["Hoe laat sluit de bar?"], "indeling": "bericht"}]
    assert [v["id"] for v in tm.kies_voorbeelden(["Er is iemand flauwgevallen in de kelder!"], vb)] == ["b"]
    assert tm.kies_voorbeelden(["xyz"], vb) == []            # niets gemeen: geen voorbeeld
    assert len(tm.kies_voorbeelden(["iemand de bij"], [dict(v, uit=False) for v in vb] * 3, n=5)) == 5


def test_instructie_gaat_in_het_vaste_deel_en_voorbeelden_bij_het_bericht():
    ctx = tm.Context(soorten=[{"sleutel": "ehbo", "naam": "EHBO", "standaard_prioriteit": "P1"}], plekken=["Garderobe"],
                     instructie="De kelder is de Garderobe. {niet formatteren}",
                     voorbeelden=[{"berichten": ["flauwgevallen kelder, bel 0612345678"], "indeling": "melding",
                                   "soort": "ehbo", "plek": "kelder", "prioriteit": "P1"}])
    s = tm.systeem(ctx)
    assert "<werkinstructie>\nDe kelder is de Garderobe. {niet formatteren}\n</werkinstructie>" in s
    i = tm.invoer(["iemand flauwgevallen in de kelder"], "whatsapp", ctx)
    assert '"flauwgevallen kelder, bel [telefoon]" -> melding, soort ehbo, plek kelder, P1' in i
    assert i.index("<voorbeelden>") < i.index("<berichten>")
    leeg = tm.Context(soorten=ctx.soorten, plekken=ctx.plekken)
    assert "werkinstructie" not in tm.systeem(leeg) and "<voorbeelden>" not in tm.invoer(["x"], "web", leeg)


# ---------------------------------------------------------------- met database

def _project(con):
    oid, pid = uuid.uuid4(), uuid.uuid4()
    con.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'AI-club', %s, 'beheer')",
                (oid, "ai-" + oid.hex[:8]))
    con.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, 'AI-feest')",
                (pid, oid, "f-" + pid.hex[:8]))
    return oid, pid


def _whatsapp(con, pid, oid, teksten, indeling, categorie=None, locatie="", prio="P2"):
    gid = uuid.uuid4()
    mid = None
    if indeling == "melding":
        mid = uuid.uuid4()
        con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit,"
                    " locatie, tekst, kanaal, categorie) values (%s, %s, %s, now(), 'whatsapp', 'whatsapp', 'Overig', %s, %s, %s,"
                    " 'whatsapp', %s)", (mid, oid, pid, prio, locatie, " / ".join(teksten), categorie))
    # Een eigen nummer: WhatsApp-tests zoeken het laatste gesprek van hún nummer op.
    con.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam, soort, melding_id) values"
                " (%s, %s, 'whatsapp', %s, 'Piet', %s, %s)", (gid, pid, "3169" + str(gid.int)[:7], indeling, mid))
    for t in teksten:
        con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status) values (%s, %s, 'in', %s, 'ontvangen')",
                    (uuid.uuid4(), gid, t))
    return gid, mid


@pytest.fixture
def leren(sys):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.row_factory = psycopg.rows.dict_row
        oid, pid = _project(con)
        g1, m1 = _whatsapp(con, pid, oid, ["Er is iemand flauwgevallen bij de bar"], "melding", "ehbo", "Bar", "P1")
        g2, _ = _whatsapp(con, pid, oid, ["Hoe laat gaat de bar dicht?"], "bericht")
        _whatsapp(con, pid, oid, ["Nog niet ingedeeld"], None)                       # geen label
        _whatsapp(con, pid, oid, ["Melding zonder soort"], "melding", None)           # geen label
        # Een meldpagina-melding waarvan de meldkamer de soort veranderde: een correctie.
        m3 = uuid.uuid4()
        con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit,"
                    " locatie, tekst, categorie) values (%s, %s, %s, now(), 'publiek', 'p-overig', 'Overig', 'P2', 'Toiletten',"
                    " 'Jongen in de wc deelt pillen uit', 'p-drugs')", (m3, oid, pid))
        con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'soort', %s)",
                    (m3, json.dumps({"van": "p-overig", "naar": "p-drugs"})))
        # Een meldpagina-melding zonder correctie telt niet: de melder koos zelf.
        con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit,"
                    " tekst, categorie) values (%s, %s, %s, now(), 'publiek', 'p-overig', 'Overig', 'P2', 'Gewoon', 'p-overig')",
                    (uuid.uuid4(), oid, pid))
    yield {**sys, "pid": pid, "g1": g1, "g2": g2, "m1": m1, "m3": m3}


def test_voorbeelden_komen_uit_wat_de_meldkamer_indeelde(leren):
    c, pid = leren["c"], leren["pid"]
    r = c.get(f"/api/sak/systeem/ai/leren?project={pid}")
    assert r.status_code == 200, r.text
    o = r.json()
    assert o["instructie"] is None and o["gebruikt"] == 3
    per_id = {v["id"]: v for v in o["voorbeelden"]}
    assert set(per_id) == {str(leren["g1"]), str(leren["g2"]), str(leren["m3"])}
    a = per_id[str(leren["g1"])]
    assert (a["bron"], a["kanaal"], a["indeling"], a["soort"], a["plek"], a["prioriteit"]) == \
        ("gesprek", "whatsapp", "melding", "ehbo", "Bar", "P1")
    assert a["berichten"] == ["Er is iemand flauwgevallen bij de bar"] and a["nummer"]
    assert per_id[str(leren["g2"])]["indeling"] == "bericht" and per_id[str(leren["g2"])]["soort"] is None
    assert per_id[str(leren["m3"])]["soort"] == "p-drugs" and per_id[str(leren["m3"])]["kanaal"] == "meldpagina"
    # Geanonimiseerd telt niet meer mee.
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.execute("update sak.gesprek set geanonimiseerd = now() where id = %s", (leren["g2"],))
    assert c.get(f"/api/sak/systeem/ai/leren?project={pid}").json()["gebruikt"] == 2


def test_instructie_bewaren_wissen_en_in_het_logboek(leren):
    c, pid = leren["c"], leren["pid"]
    r = c.put("/api/sak/systeem/ai/instructie", json={"project": str(pid), "tekst": "  De kelder is de Garderobe.  "})
    assert r.status_code == 200 and r.json()["instructie"]["tekst"] == "De kelder is de Garderobe."
    assert r.json()["instructie"]["door"] == "Boaz Beheer"
    assert c.put("/api/sak/systeem/ai/instructie", json={"project": str(pid), "tekst": "x" * 4001}).status_code == 422
    assert c.put("/api/sak/systeem/ai/instructie", json={"project": str(uuid.uuid4()), "tekst": "x"}).status_code == 404
    assert c.put("/api/sak/systeem/ai/instructie", json={"project": str(pid), "tekst": " "}).json()["instructie"] is None
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        rijen = con.execute("select details from audit.log where actie = 'systeem.ai_instructie' and details->>'project' = %s"
                            " order by id", (str(pid),)).fetchall()
    assert [(d["oud"], d["nieuw"]) for (d,) in rijen] == [("", "De kelder is de Garderobe."), ("De kelder is de Garderobe.", "")]


def test_een_voorbeeld_uitzetten_en_weer_aanzetten(leren):
    c, pid = leren["c"], leren["pid"]
    uit = {"project": str(pid), "bron": "gesprek", "id": str(leren["g1"]), "gebruiken": False}
    o = c.post("/api/sak/systeem/ai/voorbeeld", json=uit).json()
    assert o["gebruikt"] == 2 and next(v for v in o["voorbeelden"] if v["id"] == str(leren["g1"]))["uit"] is True
    assert c.post("/api/sak/systeem/ai/voorbeeld", json=uit).status_code == 200            # twee keer: geen fout
    assert c.post("/api/sak/systeem/ai/voorbeeld", json=uit | {"gebruiken": True}).json()["gebruikt"] == 3
    # Een id uit een ander project kan niet.
    assert c.post("/api/sak/systeem/ai/voorbeeld", json=uit | {"id": str(uuid.uuid4())}).status_code == 404


def test_alleen_de_beheerder(leren):
    c2, _ = _inloggen(leren["app"], {"sak": "centralist"})
    assert c2.get(f"/api/sak/systeem/ai/leren?project={leren['pid']}").status_code == 403
    assert c2.put("/api/sak/systeem/ai/instructie", json={"project": str(leren["pid"]), "tekst": "x"}).status_code == 403


def test_stille_test_met_instructie_en_voorbeelden_van_het_project(leren, nep_ai):
    c, pid = leren["c"], leren["pid"]
    c.put("/api/sak/systeem/ai/instructie", json={"project": str(pid), "tekst": "Flauwvallen is altijd P1."})
    c.post("/api/sak/systeem/ontgrendel", json={"code": leren["totp"].now()})
    _zet(c, "AI_AANBIEDER", "eigen")
    _zet(c, "AI_MODEL", "testmodel")
    _zet(c, "AI_EIGEN_ADRES", nep_ai)
    r = c.post("/api/sak/systeem/ai/proef", json={"project": str(pid)})
    assert r.status_code == 200, r.text
    # ehbo+Bar en het bericht passen in de lijsten van de testset; p-drugs niet: wel voorbeeld, geen testbericht.
    assert r.json()["leren"] == {"voorbeelden": 3, "extra_testberichten": 2, "instructie": True}
    for _ in range(600):
        s = c.get("/api/sak/systeem/ai/proef").json()
        if s["stand"] != "bezig":
            break
        time.sleep(0.05)
    assert s["stand"] == "klaar", s
    from sak_api import ai_proef
    n_toets = sum(1 for i in ai_proef.laad()["items"] if i.get("deel", "toets") == "toets")
    assert s["modellen"][0]["berichten"] == n_toets + 2 and "echte berichten" in s["verslag"]
    systemen = {g["lijf"]["messages"][0]["content"] for g in _NepAI.gezien}
    assert len(systemen) == 1 and "Flauwvallen is altijd P1." in systemen.pop()
    # Het testbericht van een voorbeeld krijgt zichzelf niet mee; een gelijkend bericht wel.
    eigen = [g["lijf"]["messages"][1]["content"] for g in _NepAI.gezien
             if "<berichten>\nEr is iemand flauwgevallen bij de bar\n</berichten>" in g["lijf"]["messages"][1]["content"]]
    assert len(eigen) == 1 and "Er is iemand flauwgevallen bij de bar\" ->" not in eigen[0]
    assert any('"Er is iemand flauwgevallen bij de bar" -> melding, soort ehbo, plek Bar, P1' in g["lijf"]["messages"][1]["content"]
               for g in _NepAI.gezien)
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        (d,) = con.execute("select details from audit.log where actie = 'systeem.ai_proef_gestart' order by id desc limit 1").fetchone()
    assert d["project"] == str(pid) and d["voorbeelden"] == 3


# ---------------------------------------------------------------- testset zelf aanvullen

def test_testberichten_zelf_toevoegen_met_de_regels_van_de_meldkamer(sys):
    c = sys["c"]
    o = c.get("/api/sak/systeem/ai/testset").json()
    assert "Bar" in o["plekken"] and "straattaal" in o["stijlen"] and o["vast"] >= 256
    goed = {"berichten": ["yo", "iemand ligt gaar in het rookhok"], "kanaal": "whatsapp", "indeling": "melding",
            "soort": "ehbo", "plek": "Rookruimte", "prioriteit": "P1", "stijl": "straattaal", "deel": "oefen"}
    r = c.post("/api/sak/systeem/ai/testset", json=goed)
    assert r.status_code == 200, r.text
    mijn = r.json()["eigen"][0]
    assert mijn["berichten"] == ["yo", "iemand ligt gaar in het rookhok"] and mijn["door"] == "Boaz Beheer"
    for fout, tekst in [({"soort": "brand"}, "soort"), ({"plek": "Kelder"}, "plek"), ({"prioriteit": "P3"}, "minstens P1"),
                        ({"prioriteit": None}, "prioriteit"), ({"berichten": [" "]}, "bericht")]:
        r = c.post("/api/sak/systeem/ai/testset", json=goed | fout)
        assert r.status_code == 422 and tekst in r.json()["detail"]["fout"], (fout, r.text)
    # Een bericht zonder voorval: soort, plek en prio worden leeg, wat er ook gestuurd wordt.
    r = c.post("/api/sak/systeem/ai/testset", json=goed | {"indeling": "bericht", "berichten": ["hoe laat dicht?"]})
    b = r.json()["eigen"][0]
    assert (b["soort"], b["plek"], b["prioriteit"]) == ("geen", "onbekend", None)
    c2, _ = _inloggen(sys["app"], {"sak": "centralist"})
    assert c2.post("/api/sak/systeem/ai/testset", json=goed).status_code == 403
    assert c.delete(f"/api/sak/systeem/ai/testset/{b['id']}").status_code == 200
    assert c.delete(f"/api/sak/systeem/ai/testset/{b['id']}").status_code == 404
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        (n,) = con.execute("select count(*) from audit.log where actie = 'systeem.ai_testbericht'"
                           " and details->>'id' = %s", (b["id"],)).fetchone()
    assert n == 2
    # Ze gaan mee in de stille test, in de vorm van de testset.
    from sak_api import ai_proef, ai_testset
    with psycopg.connect(os.environ["DATABASE_URL"]) as con:
        con.row_factory = psycopg.rows.dict_row
        ts = ai_testset.aanvullen(con, ai_proef.laad())
    eigen = next(i for i in ts["items"] if i["herkomst"].endswith(mijn["id"]))
    assert eigen["deel"] == "oefen" and eigen["verwacht"]["plek"] == "Rookruimte"
    assert len({i["id"] for i in ts["items"]}) == len(ts["items"])
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        con.execute("delete from sak.ai_testbericht")     # niet laten meetellen in andere tests


def test_een_lijst_plakken_uit_google_sheets_of_gemini(sys):
    """Boaz 16-12: een sjabloon dat hij met Google/Gemini invult; de rijen plakken in SAK."""
    c = sys["c"]
    kop = "bericht\tkanaal\tindeling\tsoort\tplek\tprioriteit\tstijl\tdeel\topmerking"
    rijen = [
        "yo er gaat hier een chick bad op het dak terras plak-1\twhatsapp\tmelding\tEHBO\tterras\tP1\tstudentenapp gemengd\toefen\tgaat bad = onwel",
        "eerste appje plak-2 // ademt nie goed\t\tmelding\tehbo\tToiletten\tP1\tstraattaal\t\t",
        "hoe laat dicht plak-3\twhatsapp\tbericht\t\t\t\tvraag of bericht\ttoets\t",
        "iemand kotst plak-4\twhatsapp\tmelding\tehbo\tBar\tP3\tstraattaal\ttoets\t",        # onder de standaard
        "ergens plak-5\twhatsapp\tmelding\tbrand\tBar\tP1\tstraattaal\ttoets\t",              # geen soort uit de lijst
        "yo er gaat hier een chick bad op het dak terras plak-1\twhatsapp\tmelding\tehbo\tTerras\tP1\tx\ttoets\t",  # dubbel
    ]
    tekst = "\n".join([kop] + rijen)
    r = c.post("/api/sak/systeem/ai/testset/plak", json={"tekst": tekst})
    assert r.status_code == 200, r.text
    u = r.json()
    assert u["goed"] == 3 and u["toegevoegd"] == 0
    assert [(f["nr"], f["fout"]) for f in u["fouten"]] == [(4, "EHBO is minstens P1."), (5, "Kies een soort uit de lijst."),
                                                          (6, "staat al in de testset")]
    assert c.get("/api/sak/systeem/ai/testset").json()["eigen"] == []       # controleren voegt niets toe
    u = c.post("/api/sak/systeem/ai/testset/plak", json={"tekst": tekst, "toevoegen": True}).json()
    assert u["toegevoegd"] == 3
    eigen = {tuple(e["berichten"]): e for e in u["overzicht"]["eigen"]}
    een = eigen[("yo er gaat hier een chick bad op het dak terras plak-1",)]
    assert (een["soort"], een["plek"], een["deel"]) == ("ehbo", "Terras", "oefen")
    twee = eigen[("eerste appje plak-2", "ademt nie goed")]
    assert twee["kanaal"] == "whatsapp" and twee["deel"] == "toets"
    assert eigen[("hoe laat dicht plak-3",)]["prioriteit"] is None
    # nog een keer plakken: alles staat er al
    assert c.post("/api/sak/systeem/ai/testset/plak", json={"tekst": tekst, "toevoegen": True}).json()["toegevoegd"] == 0
    # het antwoord van Gemini als JSON, in een codeblok
    gem = ('Hier zijn ze:\n```json\n[{"berichten": ["broer ze slopen elkaar plak-6"], "indeling": "melding", "soort": "vechten",'
           ' "plek": "Dansvloer", "prioriteit": "P1", "stijl": "straattaal"}]\n```')
    assert c.post("/api/sak/systeem/ai/testset/plak", json={"tekst": gem}).json()["goed"] == 1
    assert c.post("/api/sak/systeem/ai/testset/plak", json={"tekst": "zomaar wat tekst"}).status_code == 422
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as con:
        n = con.execute("select count(*) from audit.log where actie = 'systeem.ai_testbericht' and details->>'geplakt' = '3'").fetchone()[0]
        assert n >= 1
        con.execute("delete from sak.ai_testbericht")
