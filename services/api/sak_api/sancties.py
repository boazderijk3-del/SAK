"""Sancties en de zwarte lijst voor de deur (Boaz, 08-12-2026; 01-…, 03-…).

Soorten: Boete, Ontzegging, Ontzegging en boete, Royement. Actief:
- een ontzegging (ook met boete) van <= vandaag <= tot;
- een royement vanaf de begindatum, tot intrekking;
- een boete zolang hij niet betaald is ("openstaand"): de deur ziet het, maar
  het is geen ontzegging.
Ingetrokken is nooit actief. Geldt een sanctie voor één evenement
(project_id), dan ziet alleen dat evenement hem aan de deur.

De deur (AVG, dataminimalisatie): personeel met een rol in het evenement ziet
alleen wie NU een actieve sanctie heeft, met naam, vereniging, lidnummer, foto,
soort en einddatum. Geen reden, geen incident, geen bedrag, geen historie. Wie
geen actieve sanctie heeft, bestaat voor de deur niet. Elke zoekopdracht staat
in audit.log.
"""
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import opslag, werkplekken
from .auth import _audit, _ip
from .db import pool
from .incidenten import _ilog, _notify
from .meldkamer import sak_gebruiker
from .opdrachten import personeel_gebruiker

router = APIRouter()
NL = ZoneInfo("Europe/Amsterdam")
SOORTEN = ["Boete", "Ontzegging", "Ontzegging en boete", "Royement"]


def vandaag() -> date:
    return datetime.now(NL).date()


# Actief, als SQL (alias s). %(d)s = vandaag.
ACTIEF = ("s.ingetrokken is null and s.van <= %(d)s and ("
          " (s.soort in ('Ontzegging', 'Ontzegging en boete') and s.tot >= %(d)s)"
          " or s.soort = 'Royement'"
          " or (s.soort in ('Boete', 'Ontzegging en boete') and s.betaald is null))")
# Mag niet naar binnen (zonder de openstaande boete).
ONTZEGD = ("s.ingetrokken is null and s.van <= %(d)s and ("
           " (s.soort in ('Ontzegging', 'Ontzegging en boete') and s.tot >= %(d)s) or s.soort = 'Royement')")


def _toestand(s, d: date) -> str:
    if s["ingetrokken"]:
        return "Ingetrokken"
    if s["van"] > d:
        return "Gaat in"
    ontzegd = (s["soort"] in ("Ontzegging", "Ontzegging en boete") and s["tot"] >= d) or s["soort"] == "Royement"
    if ontzegd:
        return "Actief"
    if s["soort"] in ("Boete", "Ontzegging en boete") and s["betaald"] is None:
        return "Boete open"
    return "Afgelopen"


def _uit(s, d: date) -> dict:
    return {"id": str(s["id"]), "soort": s["soort"], "van": s["van"].isoformat(),
            "tot": s["tot"].isoformat() if s["tot"] else None,
            "bedrag": float(s["bedrag"]) if s["bedrag"] is not None else None,
            "doorgegevenAan": s["doorgegeven_aan"], "reden": s["reden"], "tijd": s["tijd"].isoformat(),
            "door": s.get("door_naam"), "betaald": s["betaald"], "ingetrokken": s["ingetrokken"],
            "persoonId": str(s["persoon_id"]), "incidentId": str(s["incident_id"]) if s["incident_id"] else None,
            "projectId": str(s["project_id"]) if s["project_id"] else None, "toestand": _toestand(s, d)}


SELECT = ("select s.*, g.naam as door_naam, p.voornaam, p.achternaam, p.vereniging, p.lidnummer,"
          " i.jaar, i.nummer as inummer from sak.sanctie s join auth.gebruiker g on g.id = s.door"
          " join sak.persoon p on p.id = s.persoon_id left join sak.incident i on i.id = s.incident_id")


def sancties_van(con, persoon_id) -> list[dict]:
    d = vandaag()
    return [_uit(s, d) for s in con.execute(f"{SELECT} where s.persoon_id = %s order by s.tijd desc", (persoon_id,)).fetchall()]


class NieuweSanctie(BaseModel):
    id: uuid.UUID
    soort: Literal["Boete", "Ontzegging", "Ontzegging en boete", "Royement"]
    van: date | None = None
    tot: date | None = None
    dagen: int | None = Field(default=None, ge=1, le=3650)   # duur in plaats van een einddatum: van t/m van + dagen - 1
    bedrag: Decimal | None = Field(default=None, gt=0, le=100000)
    doorgegevenAan: str = Field(default="", max_length=200)
    reden: str = Field(min_length=1, max_length=2000)
    incident: uuid.UUID | None = None
    project: uuid.UUID | None = None           # gezet: alleen voor dit evenement


@router.post("/api/sak/personen/{pid}/sancties")
def opleggen(pid: uuid.UUID, body: NieuweSanctie, request: Request, g: dict = Depends(sak_gebruiker)):
    van = body.van or vandaag()
    if body.dagen and not body.tot:
        from datetime import timedelta
        body.tot = van + timedelta(days=body.dagen - 1)
    boete = body.soort in ("Boete", "Ontzegging en boete")
    if boete and body.bedrag is None:
        raise HTTPException(422, {"fout": "Vul het bedrag van de boete in."})
    if body.soort in ("Ontzegging", "Ontzegging en boete") and body.tot is None:
        raise HTTPException(422, {"fout": "Hoe lang geldt de ontzegging? Geef een einddatum of een aantal dagen."})
    tot = None if body.soort in ("Royement", "Boete") else body.tot
    if tot and tot < van:
        raise HTTPException(422, {"fout": "De einddatum ligt voor de begindatum."})
    if not body.reden.strip():
        raise HTTPException(422, {"fout": "Schrijf de reden op."})
    with pool().connection() as con:
        p = con.execute("select * from sak.persoon where id = %s", (pid,)).fetchone()
        if p is None or p["geanonimiseerd"]:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
        if con.execute("select 1 from sak.sanctie where id = %s", (body.id,)).fetchone() is None:
            if body.incident:
                i = con.execute("select opdrachtgever_id from sak.incident where id = %s", (body.incident,)).fetchone()
                if i is None or i["opdrachtgever_id"] != p["opdrachtgever_id"]:
                    raise HTTPException(404, {"fout": "Dit incident bestaat niet."})
            if body.project and not con.execute("select 1 from ssot.project where id = %s and opdrachtgever_id = %s",
                                                (body.project, p["opdrachtgever_id"])).fetchone():
                raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
            con.execute(
                "insert into sak.sanctie (id, opdrachtgever_id, project_id, persoon_id, incident_id, soort, van, tot, bedrag,"
                " doorgegeven_aan, reden, door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (body.id, p["opdrachtgever_id"], body.project, pid, body.incident, body.soort, van, tot,
                 body.bedrag if boete else None, body.doorgegevenAan.strip() if boete else "", body.reden.strip(), g["id"]))
            _audit(con, g["id"], "sanctie.opgelegd", _ip(request), sanctie=str(body.id), persoon=str(pid), soort=body.soort)
            if body.incident:
                _ilog(con, body.incident, g, "sanctie", persoon=str(pid), soort=body.soort,
                      tot=tot.isoformat() if tot else None)
                _notify(con, body.incident)
            con.execute("select pg_notify('melding', json_build_object('sanctie', %s::text)::text)", (str(body.id),))
        return {"sancties": sancties_van(con, pid)}


class Intrekken(BaseModel):
    reden: str = Field(min_length=1, max_length=500)


def _sanctie(con, sid):
    s = con.execute("select * from sak.sanctie where id = %s for update", (sid,)).fetchone()
    if s is None:
        raise HTTPException(404, {"fout": "Deze sanctie bestaat niet."})
    return s


@router.post("/api/sak/sancties/{sid}/intrekken")
def intrekken(sid: uuid.UUID, body: Intrekken, request: Request, g: dict = Depends(sak_gebruiker)):
    import json
    with pool().connection() as con:
        s = _sanctie(con, sid)
        if s["ingetrokken"]:
            raise HTTPException(409, {"fout": "Deze sanctie is al ingetrokken."})
        con.execute("update sak.sanctie set ingetrokken = %s where id = %s", (json.dumps(
            {"tijd": datetime.now(timezone.utc).isoformat(), "door": g["naam"], "reden": body.reden.strip()}), sid))
        _audit(con, g["id"], "sanctie.ingetrokken", _ip(request), sanctie=str(sid), reden=body.reden.strip())
        if s["incident_id"]:
            _ilog(con, s["incident_id"], g, "sanctie.ingetrokken", persoon=str(s["persoon_id"]), soort=s["soort"])
        return {"sancties": sancties_van(con, s["persoon_id"])}


@router.post("/api/sak/sancties/{sid}/betaald")
def betaald(sid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    import json
    with pool().connection() as con:
        s = _sanctie(con, sid)
        if s["soort"] not in ("Boete", "Ontzegging en boete"):
            raise HTTPException(422, {"fout": "Dit is geen boete."})
        if not s["betaald"]:
            con.execute("update sak.sanctie set betaald = %s where id = %s", (json.dumps(
                {"tijd": datetime.now(timezone.utc).isoformat(), "door": g["naam"]}), sid))
            _audit(con, g["id"], "sanctie.betaald", _ip(request), sanctie=str(sid))
        return {"sancties": sancties_van(con, s["persoon_id"])}


@router.get("/api/sak/sancties")
def register(project: uuid.UUID, stand: str = "actief", g: dict = Depends(sak_gebruiker)):
    """Het sanctieregister van de opdrachtgever van dit evenement. stand: actief | alle."""
    d = vandaag()
    with pool().connection() as con:
        p = con.execute("select opdrachtgever_id from ssot.project where id = %s", (project,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        waar = "s.opdrachtgever_id = %(o)s and (s.project_id is null or s.project_id = %(p)s)"
        if stand == "actief":
            waar += f" and ({ACTIEF} or (s.ingetrokken is null and s.van > %(d)s))"
        rijen = con.execute(f"{SELECT} where {waar} order by s.tijd desc limit 500",
                            {"o": p["opdrachtgever_id"], "p": project, "d": d}).fetchall()
    return {"sancties": [{**_uit(s, d), "naam": f"{s['voornaam']} {s['achternaam']}".strip() or "Onbekend",
                          "vereniging": s["vereniging"], "lidnummer": s["lidnummer"],
                          "incident": f"INC-{s['jaar']}-{s['inummer']:04d}" if s["incident_id"] else None} for s in rijen]}


# ---------------------------------------------------------------- de deur

def _deur_project(g, project: uuid.UUID | None):
    if not any(p["rol"] for p in g["plekken"]):
        raise HTTPException(403, {"fout": "Je hebt nog geen rol. Wacht tot de centralist je een rol geeft."})
    # De deurlijst bevat foto's en sancties: alleen voor beveiliging en zorg (werkplekken.py).
    plekken = [p for p in g["plekken"] if werkplekken.mag(p, "deur")]
    if not plekken:
        raise HTTPException(403, {"fout": "De deurlijst is er alleen voor beveiliging."})
    if project is None:
        return plekken[0]["project_id"]
    if project not in [p["project_id"] for p in plekken]:
        raise HTTPException(403, {"fout": "Je werkt niet in dit evenement."})
    return project


def _deur(con, project, q: str | None) -> list[dict]:
    d = vandaag()
    o = con.execute("select opdrachtgever_id from ssot.project where id = %s", (project,)).fetchone()["opdrachtgever_id"]
    args = {"o": o, "p": project, "d": d}
    zoek = ""
    if q is not None:
        woorden = [w for w in q.split() if w][:4]
        for n, w in enumerate(woorden):
            zoek += f" and (p.voornaam || ' ' || p.achternaam || ' ' || p.lidnummer) ilike %(w{n})s"
            args[f"w{n}"] = f"%{w}%"
    rijen = con.execute(
        "select s.soort, s.van, s.tot, s.betaald, s.ingetrokken, p.id as pid, p.voornaam, p.achternaam,"
        " p.vereniging, p.lidnummer, p.foto_id from sak.sanctie s join sak.persoon p on p.id = s.persoon_id"
        f" where s.opdrachtgever_id = %(o)s and (s.project_id is null or s.project_id = %(p)s) and {ACTIEF}"
        f" and p.geanonimiseerd is null{zoek} order by p.achternaam, p.voornaam limit 200", args).fetchall()
    uit: dict = {}
    for r in rijen:
        x = uit.setdefault(r["pid"], {
            "id": str(r["pid"]), "naam": f"{r['voornaam']} {r['achternaam']}".strip() or "Onbekend (zie foto)",
            "vereniging": r["vereniging"], "lidnummer": r["lidnummer"],
            "foto": f"/api/mobiel/deur/foto/{r['pid']}" if r["foto_id"] else None,
            "nietBinnen": False, "sancties": []})
        ontzegd = r["soort"] == "Royement" or (r["soort"] in ("Ontzegging", "Ontzegging en boete") and r["tot"] >= d)
        x["nietBinnen"] = x["nietBinnen"] or ontzegd
        x["sancties"].append({"soort": r["soort"] if ontzegd else "Boete open",
                              "tot": r["tot"].isoformat() if (ontzegd and r["tot"]) else None})
    return sorted(uit.values(), key=lambda x: (not x["nietBinnen"], x["naam"]))


@router.get("/api/mobiel/deur")
def deur(request: Request, q: str = "", project: uuid.UUID | None = None, g: dict = Depends(personeel_gebruiker)):
    """Zoeken aan de deur, of zonder zoekterm: de zwarte lijst van vanavond."""
    project = _deur_project(g, project)
    with pool().connection() as con:
        lijst = _deur(con, project, q.strip() or None)
        _audit(con, g["id"], "deur.gezocht" if q.strip() else "deur.lijst", _ip(request),
               project=str(project), treffers=len(lijst))
    return {"personen": lijst, "vandaag": vandaag().isoformat()}


@router.get("/api/mobiel/deur/foto/{pid}")
def deur_foto(pid: uuid.UUID, project: uuid.UUID | None = None, g: dict = Depends(personeel_gebruiker)):
    project = _deur_project(g, project)
    with pool().connection() as con:
        if str(pid) not in {x["id"] for x in _deur(con, project, None)}:
            raise HTTPException(404, {"fout": "niet gevonden"})
        p = con.execute("select foto_id from sak.persoon where id = %s", (pid,)).fetchone()
        r = opslag.haal(con, p["foto_id"], alleen_publiek=False) if p and p["foto_id"] else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=600"})
