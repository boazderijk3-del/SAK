"""Materiaal: uitgeven, innemen en kapot melden (Boaz, 2026-12-08).

Waar het om draait: een kapotte portofoon mag niet stil terug in de bak, want
dan pakt de volgende hem. Dus:
- kapot melden kan door iedereen die het ding heeft (telefoon) en door de
  meldkamer, los of bij een melding/opdracht;
- een gemeld defect zet het ding op Defect, en innemen als "werkend" haalt dat
  NIET weg: alleen beheer of centralist meldt het af als gerepareerd, vervangen
  of afgeschreven;
- Defect en Weg worden niet uitgegeven.
Alles in audit.log; een defect bij een melding ook in het logboek van die melding.
"""
import json
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .opdrachten import personeel_gebruiker
from .personeelsbeheer import beheer_gebruiker

router = APIRouter()

def _soorten(con) -> list[str]:
    """Vaste groepen plus wat de beheerder zelf toevoegde; Overig altijd achteraan."""
    return [r["naam"] for r in con.execute("select naam from sak.materiaal_soort order by volgorde, naam").fetchall()]


def _ruimte(con, g: dict, project=None, mid=None):
    """Materiaal is van het bedrijf: van de ruimte (ruimte.py). De meldkamer heeft
    zijn ruimte; vanuit het veld volgt hij uit het evenement of het ding zelf."""
    if g.get("ruimte"):
        return g["ruimte"]
    if project:
        r = con.execute("select o.ruimte_id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                        " where p.id = %s", (project,)).fetchone()
        if r:
            return r["ruimte_id"]
    if mid:
        r = con.execute("select ruimte_id from sak.materiaal where id = %s", (mid,)).fetchone()
        if r:
            return r["ruimte_id"]
    raise HTTPException(422, {"fout": "Kies een evenement."})


def _overzicht(con, ruimte_id, pid=None) -> dict:
    soorten = _soorten(con)
    rijen = con.execute("""
        select m.id, m.soort, m.code, m.omschrijving, m.staat,
               u.id as uitgifte_id, u.gebruiker_id, g.naam as bij, u.uitgegeven_op, u.project_id,
               (select json_agg(json_build_object('id', d.id, 'tijd', d.tijd, 'omschrijving', d.omschrijving,
                        'door', dg.naam, 'meldingId', d.melding_id, 'opdrachtId', d.opdracht_id,
                        'melding', case when ml.id is null then null else 'M-' || lpad(ml.nummer::text, 4, '0') end)
                        order by d.tijd)
                  from sak.defect d join auth.gebruiker dg on dg.id = d.gemeld_door
                  left join sak.melding ml on ml.id = d.melding_id
                 where d.materiaal_id = m.id and d.afgehandeld_op is null) as defecten
        from sak.materiaal m
        left join sak.uitgifte u on u.materiaal_id = m.id and u.ingenomen_op is null
        left join auth.gebruiker g on g.id = u.gebruiker_id
        where m.ruimte_id = %s
        order by array_position(%s::text[], m.soort), lower(m.code)""", (ruimte_id, soorten)).fetchall()
    return {"soorten": soorten, "materiaal": [{
        "id": str(r["id"]), "soort": r["soort"], "code": r["code"], "omschrijving": r["omschrijving"],
        "staat": r["staat"], "defecten": r["defecten"] or [],
        "uitgifte": ({"id": str(r["uitgifte_id"]), "gebruikerId": str(r["gebruiker_id"]), "naam": r["bij"],
                      "sinds": r["uitgegeven_op"].isoformat(), "projectId": str(r["project_id"]),
                      "ditProject": pid is not None and r["project_id"] == pid}
                     if r["uitgifte_id"] else None),
    } for r in rijen]}


@router.get("/api/sak/materiaal")
def overzicht(project: uuid.UUID | None = None, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        return _overzicht(con, _ruimte(con, g, project), project)


class Nieuw(BaseModel):
    soort: str
    codes: str = Field(min_length=1, max_length=4000)    # één per regel of met komma's
    omschrijving: str = Field(default="", max_length=200)


@router.post("/api/sak/materiaal")
def toevoegen(body: Nieuw, request: Request, g: dict = Depends(beheer_gebruiker)):
    codes = list(dict.fromkeys(c.strip() for c in re.split(r"[,\n]", body.codes) if c.strip()))
    if not codes or len(codes) > 200 or any(len(c) > 40 for c in codes):
        raise HTTPException(422, {"fout": "Geef 1 tot 200 nummers, elk hoogstens 40 tekens."})
    with pool().connection() as con:
        if body.soort not in _soorten(con):
            raise HTTPException(422, {"fout": "Onbekende soort. Voeg de groep eerst toe."})
        ruimte_id = _ruimte(con, g)
        bestaand = {r["code"].lower() for r in con.execute(
            "select code from sak.materiaal where ruimte_id = %s and soort = %s and lower(code) = any(%s)",
            (ruimte_id, body.soort, [c.lower() for c in codes])).fetchall()}
        nieuw = [c for c in codes if c.lower() not in bestaand]
        for c in nieuw:
            con.execute("insert into sak.materiaal (id, soort, code, omschrijving, ruimte_id) values (%s, %s, %s, %s, %s)",
                        (uuid.uuid4(), body.soort, c, body.omschrijving.strip(), ruimte_id))
        _audit(con, g["id"], "materiaal.toegevoegd", _ip(request), soort=body.soort, codes=nieuw)
        uit = _overzicht(con, ruimte_id)
    uit["toegevoegd"] = len(nieuw)
    uit["bestondAl"] = sorted(c for c in codes if c.lower() in bestaand)
    return uit


class NieuweSoort(BaseModel):
    naam: str = Field(min_length=1, max_length=40)


@router.post("/api/sak/materiaal/soorten")
def soort_toevoegen(body: NieuweSoort, request: Request, g: dict = Depends(beheer_gebruiker)):
    naam = " ".join(body.naam.split())
    naam = naam[:1].upper() + naam[1:]
    with pool().connection() as con:
        al = [s for s in _soorten(con) if s.lower() == naam.lower()]
        if al:
            raise HTTPException(409, {"fout": f"De groep {al[0]} bestaat al."})
        con.execute("insert into sak.materiaal_soort (naam, volgorde, door) values (%s,"
                    " (select coalesce(max(volgorde) filter (where volgorde < 1000), 0) + 1 from sak.materiaal_soort), %s)",
                    (naam, g["id"]))
        _audit(con, g["id"], "materiaal.soort_toegevoegd", _ip(request), soort=naam)
        return _overzicht(con, _ruimte(con, g))


def _ding(con, mid) -> dict:
    m = con.execute("select * from sak.materiaal where id = %s for update", (mid,)).fetchone()
    if m is None:
        raise HTTPException(404, {"fout": "Dit materiaal bestaat niet."})
    return m


class Uitgeven(BaseModel):
    project: uuid.UUID
    gebruiker: uuid.UUID


@router.post("/api/sak/materiaal/{mid}/uitgeven")
def uitgeven(mid: uuid.UUID, body: Uitgeven, request: Request, g: dict = Depends(beheer_gebruiker)):
    from .veld import binnen
    binnen(g, body.project)   # service medewerker: alleen in zijn eigen evenement
    with pool().connection() as con:
        m = _ding(con, mid)
        if m["ruimte_id"] != _ruimte(con, {}, body.project):
            raise HTTPException(404, {"fout": "Dit materiaal bestaat niet."})
        if m["staat"] == "Defect":
            raise HTTPException(409, {"fout": f"{m['soort']} {m['code']} is kapot gemeld. Eerst repareren of vervangen."})
        if m["staat"] == "Weg":
            raise HTTPException(409, {"fout": f"{m['soort']} {m['code']} is afgeschreven."})
        if con.execute("select 1 from sak.uitgifte where materiaal_id = %s and ingenomen_op is null", (mid,)).fetchone():
            raise HTTPException(409, {"fout": f"{m['soort']} {m['code']} is al uitgegeven. Neem hem eerst in."})
        p = con.execute("select g.naam from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
                        " where p.project_id = %s and p.gebruiker_id = %s and p.actief and g.ingetrokken is null",
                        (body.project, body.gebruiker)).fetchone()
        if p is None:
            raise HTTPException(422, {"fout": "Deze persoon werkt niet (meer) in dit evenement."})
        con.execute("insert into sak.uitgifte (id, materiaal_id, project_id, gebruiker_id, uitgegeven_door)"
                    " values (%s, %s, %s, %s, %s)", (uuid.uuid4(), mid, body.project, body.gebruiker, g["id"]))
        _sein(con, mid)
        _audit(con, g["id"], "materiaal.uitgegeven", _ip(request), materiaal=str(mid), code=m["code"],
               aan=str(body.gebruiker), naam=p["naam"], project=str(body.project))
        return _overzicht(con, m["ruimte_id"], body.project)


class Innemen(BaseModel):
    werkend: bool = True
    omschrijving: str = Field(default="", max_length=1000)    # verplicht als het kapot is


@router.post("/api/sak/materiaal/{mid}/innemen")
def innemen(mid: uuid.UUID, body: Innemen, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        m = _ding(con, mid)
        u = con.execute("select * from sak.uitgifte where materiaal_id = %s and ingenomen_op is null for update",
                        (mid,)).fetchone()
        if u is None:
            raise HTTPException(409, {"fout": f"{m['soort']} {m['code']} is niet uitgegeven."})
        if not body.werkend and not body.omschrijving.strip():
            raise HTTPException(422, {"fout": "Schrijf op wat er kapot is."})
        con.execute("update sak.uitgifte set ingenomen_op = now(), ingenomen_door = %s, staat_bij_inname = %s"
                    " where id = %s", (g["id"], "Werkend" if body.werkend else "Defect", u["id"]))
        if not body.werkend:
            _defect(con, m, g, body.omschrijving.strip(), None, None)
        _sein(con, mid)
        # Werkend ingenomen haalt een eerder kapot gemeld defect NIET weg: dat is
        # precies de stiekeme inlevering waar Boaz voor waarschuwde.
        _audit(con, g["id"], "materiaal.ingenomen", _ip(request), materiaal=str(mid), code=m["code"],
               van=str(u["gebruiker_id"]), werkend=body.werkend)
        return _overzicht(con, m["ruimte_id"], u["project_id"])


def _sein(con, mid) -> None:
    """Telefoons luisteren op 'opdracht' en halen dan alles opnieuw op, ook "Mijn spullen"."""
    # 'aan': wie hem heeft of als laatste had; alleen die telefoon hoeft te verversen.
    con.execute("select pg_notify('opdracht', json_build_object('materiaal', %s::text, 'aan',"
                " (select gebruiker_id from sak.uitgifte where materiaal_id = %s order by uitgegeven_op desc limit 1))::text)",
                (str(mid), mid))


def _defect(con, m, g, omschrijving, melding_id, opdracht_id) -> None:
    con.execute("insert into sak.defect (id, materiaal_id, gemeld_door, omschrijving, melding_id, opdracht_id)"
                " values (%s, %s, %s, %s, %s, %s)", (uuid.uuid4(), m["id"], g["id"], omschrijving, melding_id, opdracht_id))
    con.execute("update sak.materiaal set staat = 'Defect' where id = %s and staat <> 'Weg'", (m["id"],))
    if melding_id:
        con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, %s, %s)",
                    (melding_id, g["id"], "materiaal.defect",
                     json.dumps({"soort": m["soort"], "code": m["code"], "omschrijving": omschrijving})))
        con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(melding_id),))


class Kapot(BaseModel):
    omschrijving: str = Field(min_length=1, max_length=1000)
    melding: str | None = None          # "M-0045" of het nummer; optioneel
    opdrachtId: uuid.UUID | None = None


def _melding_id(con, melding: str | None, g: dict):
    if not melding or not melding.strip():
        return None
    n = re.sub(r"\D", "", melding)
    r = con.execute("select id, project_id from sak.melding where nummer = %s", (int(n),)).fetchone() if n else None
    if r is not None and g.get("routeProjecten") is not None and r["project_id"] not in g["routeProjecten"]:
        r = None   # een melding van een andere ruimte bestaat hier niet
    if r is None:
        raise HTTPException(422, {"fout": f"Melding {melding.strip()} bestaat niet."})
    return r["id"]


@router.post("/api/sak/materiaal/{mid}/kapot")
def kapot_meldkamer(mid: uuid.UUID, body: Kapot, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        m = _ding(con, mid)
        mel = _melding_id(con, body.melding, g)
        opd = None
        if body.opdrachtId:
            o = con.execute("select id, melding_id, project_id from sak.opdracht where id = %s", (body.opdrachtId,)).fetchone()
            if o is not None and g.get("routeProjecten") is not None and o["project_id"] not in g["routeProjecten"]:
                o = None
            if o is None:
                raise HTTPException(422, {"fout": "Deze opdracht bestaat niet."})
            opd, mel = o["id"], mel or o["melding_id"]
        _defect(con, m, g, body.omschrijving.strip(), mel, opd)
        _audit(con, g["id"], "materiaal.kapot", _ip(request), materiaal=str(mid), code=m["code"])
        return _overzicht(con, m["ruimte_id"])


class Afhandelen(BaseModel):
    afhandeling: str


@router.post("/api/sak/materiaal/{mid}/afhandelen")
def afhandelen(mid: uuid.UUID, body: Afhandelen, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Gerepareerd of vervangen: weer Werkend. Afgeschreven: Weg."""
    if body.afhandeling not in ("Gerepareerd", "Vervangen", "Afgeschreven"):
        raise HTTPException(422, {"fout": "Kies Gerepareerd, Vervangen of Afgeschreven."})
    with pool().connection() as con:
        m = _ding(con, mid)
        if m["staat"] != "Defect":
            raise HTTPException(409, {"fout": f"{m['soort']} {m['code']} staat niet op defect."})
        if body.afhandeling != "Afgeschreven" and con.execute(
                "select 1 from sak.uitgifte where materiaal_id = %s and ingenomen_op is null", (mid,)).fetchone():
            raise HTTPException(409, {"fout": "Neem hem eerst in: wat nog uitgegeven is, kan niet gerepareerd zijn."})
        con.execute("update sak.defect set afgehandeld_op = now(), afgehandeld_door = %s, afhandeling = %s"
                    " where materiaal_id = %s and afgehandeld_op is null", (g["id"], body.afhandeling, mid))
        con.execute("update sak.materiaal set staat = %s where id = %s",
                    ("Weg" if body.afhandeling == "Afgeschreven" else "Werkend", mid))
        _audit(con, g["id"], "materiaal.afgehandeld", _ip(request), materiaal=str(mid), code=m["code"],
               afhandeling=body.afhandeling)
        return _overzicht(con, m["ruimte_id"])


# ================================================================ telefoon

def _mijn(con, g) -> list[dict]:
    rijen = con.execute(
        "select m.id, m.soort, m.code, m.staat, u.uitgegeven_op from sak.uitgifte u join sak.materiaal m on m.id = u.materiaal_id"
        " where u.gebruiker_id = %s and u.ingenomen_op is null order by m.soort, m.code", (g["id"],)).fetchall()
    return [{"id": str(r["id"]), "soort": r["soort"], "code": r["code"], "staat": r["staat"],
             "sinds": r["uitgegeven_op"].isoformat()} for r in rijen]


@router.get("/api/mobiel/materiaal")
def mijn_materiaal(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        return {"materiaal": _mijn(con, g)}


class KapotMobiel(BaseModel):
    omschrijving: str = Field(min_length=1, max_length=1000)
    opdrachtId: uuid.UUID | None = None


@router.post("/api/mobiel/materiaal/{mid}/kapot")
def kapot_mobiel(mid: uuid.UUID, body: KapotMobiel, request: Request, g: dict = Depends(personeel_gebruiker)):
    """Alleen wat jij nu hebt. Bij een opdracht: alleen een opdracht die aan jou gegeven is."""
    omschrijving = body.omschrijving.strip()
    if not omschrijving:
        raise HTTPException(422, {"fout": "Schrijf op wat er kapot is."})
    with pool().connection() as con:
        m = _ding(con, mid)
        if not con.execute("select 1 from sak.uitgifte where materiaal_id = %s and gebruiker_id = %s and ingenomen_op is null",
                           (mid, g["id"])).fetchone():
            raise HTTPException(403, {"fout": "Dit materiaal staat niet op jouw naam."})
        mel = opd = None
        if body.opdrachtId:
            o = con.execute("select id, melding_id from sak.opdracht where id = %s and %s = any(toegewezen)",
                            (body.opdrachtId, g["id"])).fetchone()
            if o is None:
                raise HTTPException(422, {"fout": "Deze opdracht is niet aan jou gegeven."})
            opd, mel = o["id"], o["melding_id"]
        _defect(con, m, g, omschrijving, mel, opd)
        _audit(con, g["id"], "materiaal.kapot", _ip(request), materiaal=str(mid), code=m["code"], via="app")
        return {"materiaal": _mijn(con, g)}
