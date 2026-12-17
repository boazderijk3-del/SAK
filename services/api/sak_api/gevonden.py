"""Gevonden voorwerpen, lost & found (Boaz, 08-12-2026).

Een telefoon, sleutels of een jas gevonden: foto erbij, waar gevonden, en
een nummer (G-0001) om het op terug te vinden. Bij ophalen schrijf je op aan
wie het is meegegeven. Personeel kan vanaf de telefoon iets registreren;
de meldkamer ziet en beheert de lijst.
"""
import json
import re
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import opslag
from .auth import _audit, _ip
from .db import pool
from .incidenten import _bewaar
from .meldkamer import sak_gebruiker
from .opdrachten import personeel_gebruiker
from . import werkplekken

router = APIRouter()

SOORTEN = ["Telefoon", "Sleutels", "Portemonnee", "ID / Pasjes", "Sieraden", "Elektronica",
           "Tas", "Kleding", "Overig"]


def _uit(r) -> dict:
    return {"id": str(r["id"]), "nummer": f"G-{r['nummer']:04d}", "tijd": r["tijd"].isoformat(),
            "soort": r["soort"], "omschrijving": r["omschrijving"], "vindplaats": r["vindplaats"],
            "fotoIds": [str(f) for f in r["foto_ids"]], "door": r["door_naam"],
            "projectId": str(r["project_id"]), "opgehaald": r["opgehaald"]}


VELDEN = "select v.*, g.naam as door_naam from sak.gevonden v left join auth.gebruiker g on g.id = v.gevonden_door"


@router.get("/api/sak/gevonden")
def lijst(project: uuid.UUID, q: str = "", stand: str = "alle", g: dict = Depends(sak_gebruiker)):
    """Zoek op nummer, soort, omschrijving of vindplaats. stand: open | opgehaald | alle."""
    woorden = [w for w in re.split(r"\s+", q.strip()) if w][:5]
    waar = ["v.project_id = %s"]
    args: list = [project]
    for w in woorden:
        waar.append("('G-' || lpad(v.nummer::text, 4, '0') || ' ' || v.soort || ' ' || v.omschrijving || ' ' || v.vindplaats) ilike %s")
        args.append(f"%{w}%")
    if stand == "open":
        waar.append("v.opgehaald is null")
    elif stand == "opgehaald":
        waar.append("v.opgehaald is not null")
    with pool().connection() as con:
        rijen = con.execute(f"{VELDEN} where {' and '.join(waar)} order by v.tijd desc limit 300", args).fetchall()
        tel = con.execute("select count(*) filter (where opgehaald is null) as open, count(*) filter"
                          " (where opgehaald is not null) as opgehaald from sak.gevonden where project_id = %s",
                          (project,)).fetchone()
    return {"gevonden": [_uit(r) for r in rijen], "soorten": SOORTEN,
            "aantal": {"open": tel["open"], "opgehaald": tel["opgehaald"]}}


class NieuwVoorwerp(BaseModel):
    id: uuid.UUID
    project: uuid.UUID | None = None
    soort: str
    omschrijving: str = Field(default="", max_length=1000)
    vindplaats: str = Field(default="", max_length=200)
    fotos: list[str] = Field(default_factory=list, max_length=4)


def _nieuw(con, body: NieuwVoorwerp, project, g) -> dict:
    if body.soort not in SOORTEN:
        raise HTTPException(422, {"fout": "Kies wat voor voorwerp het is."})
    if not (body.omschrijving.strip() or body.fotos):
        raise HTTPException(422, {"fout": "Maak een foto of schrijf op wat het is."})
    al = con.execute(f"{VELDEN} where v.id = %s", (body.id,)).fetchone()
    if al:
        if con.execute("select project_id from sak.gevonden where id = %s", (body.id,)).fetchone()["project_id"] != project:
            raise HTTPException(409, {"fout": "Dit voorwerp hoort bij een ander evenement."})
        return _uit(al)
    p = con.execute("select opdrachtgever_id from ssot.project where id = %s", (project,)).fetchone()
    if p is None:
        raise HTTPException(404, {"fout": "Dit project bestaat niet."})
    fids = _bewaar(con, body.fotos)
    con.execute("insert into sak.gevonden (id, opdrachtgever_id, project_id, soort, omschrijving, vindplaats,"
                " foto_ids, gevonden_door) values (%s, %s, %s, %s, %s, %s, %s, %s)",
                (body.id, p["opdrachtgever_id"], project, body.soort, body.omschrijving.strip(),
                 body.vindplaats.strip(), fids, g["id"]))
    _audit(con, g["id"], "gevonden.nieuw", "", gevonden=str(body.id))
    con.execute("select pg_notify('melding', json_build_object('gevonden', %s::text)::text)", (str(body.id),))
    return _uit(con.execute(f"{VELDEN} where v.id = %s", (body.id,)).fetchone())


@router.post("/api/sak/gevonden")
def nieuw(body: NieuwVoorwerp, g: dict = Depends(sak_gebruiker)):
    if not body.project:
        raise HTTPException(422, {"fout": "Kies een project."})
    from .veld import binnen
    binnen(g, body.project)
    with pool().connection() as con:
        return _nieuw(con, body, body.project, g)


LEGITIMATIE = ["ID-kaart", "Rijbewijs", "Paspoort", "Studentenpas / ledenpas", "Anders", "Geen"]


class Opgehaald(BaseModel):
    naam: str = Field(min_length=1, max_length=100)
    notitie: str = Field(default="", max_length=500)
    # Boaz 09-12-2026: altijd kunnen achterhalen aan wie het is meegegeven.
    # Geen documentnummer: alleen wat voor legitimatie, en hoe bewezen is dat het van hem/haar is.
    telefoon: str = Field(default="", max_length=30)
    legitimatie: str = ""
    bewijs: str = Field(default="", max_length=300)


def _opgehaald(vid, body: Opgehaald, request: Request, g: dict, projecten=None) -> dict:
    naam = body.naam.strip()
    if len(naam) < 2:
        raise HTTPException(422, {"fout": "Schrijf op aan wie je het meegeeft."})
    if body.legitimatie not in LEGITIMATIE:
        raise HTTPException(422, {"fout": "Kies welke legitimatie je hebt gezien (of Geen)."})
    with pool().connection() as con:
        r = con.execute("select * from sak.gevonden where id = %s for update", (vid,)).fetchone()
        if r is None or (projecten is not None and r["project_id"] not in projecten):
            raise HTTPException(404, {"fout": "Dit voorwerp staat niet in de lijst."})
        if r["opgehaald"]:
            raise HTTPException(409, {"fout": f"Dit voorwerp is al meegegeven aan {r['opgehaald'].get('naam', 'iemand')}."})
        o = {"tijd": datetime.now(timezone.utc).isoformat(), "door": g["naam"], "doorId": str(g["id"]), "naam": naam,
             "telefoon": body.telefoon.strip(), "legitimatie": body.legitimatie, "bewijs": body.bewijs.strip(),
             "notitie": body.notitie.strip()}
        con.execute("update sak.gevonden set opgehaald = %s where id = %s", (json.dumps(o), vid))
        _audit(con, g["id"], "gevonden.opgehaald", _ip(request), gevonden=str(vid))
        con.execute("select pg_notify('melding', json_build_object('gevonden', %s::text)::text)", (str(vid),))
        return _uit(con.execute(f"{VELDEN} where v.id = %s", (vid,)).fetchone())


@router.post("/api/sak/gevonden/{vid}/opgehaald")
def opgehaald(vid: uuid.UUID, body: Opgehaald, request: Request, g: dict = Depends(sak_gebruiker)):
    return _opgehaald(vid, body, request, g)


@router.get("/api/sak/gevonden/{vid}/fotos/{fid}")
def foto(vid: uuid.UUID, fid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        hoort = con.execute("select 1 from sak.gevonden where id = %s and %s = any(foto_ids)", (vid, fid)).fetchone()
        r = opslag.haal(con, fid, alleen_publiek=False) if hoort else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})


@router.post("/api/mobiel/gevonden")
def mobiel_nieuw(body: NieuwVoorwerp, g: dict = Depends(personeel_gebruiker)):
    # Ook schoonmaak en de andere facilitaire teams (Boaz 13-12-2026): zij vinden het meest.
    projecten = [p["project_id"] for p in g["plekken"] if werkplekken.mag(p, "gevonden_toevoegen")]
    if not projecten:
        raise HTTPException(403, {"fout": "Je kunt geen gevonden voorwerpen registreren. Geef het af bij de meldkamer."})
    project = body.project or projecten[0]
    if project not in projecten:
        raise HTTPException(403, {"fout": "Je werkt niet in dit project."})
    with pool().connection() as con:
        return _nieuw(con, body, project, g)


# Personeel ziet de lijst ook (Boaz 09-12-2026), en kan vastleggen aan wie iets
# is meegegeven. Alleen van de eigen projecten, en alleen beveiliging en zorg:
# in de lijst staat aan wie iets is meegegeven, met telefoon en legitimatie.
# Schoonmaak en de andere teams voegen alleen toe (Boaz 13-12-2026).

def _mijn_projecten(g) -> list:
    projecten = [p["project_id"] for p in g["plekken"] if werkplekken.mag(p, "gevonden")]
    if not projecten:
        raise HTTPException(403, {"fout": "De lijst met gevonden voorwerpen is er alleen voor beveiliging en de meldkamer."})
    return projecten


@router.get("/api/mobiel/gevonden")
def mobiel_lijst(q: str = "", stand: str = "open", g: dict = Depends(personeel_gebruiker)):
    waar, args = ["v.project_id = any(%s)"], [_mijn_projecten(g)]
    for w in [w for w in re.split(r"\s+", q.strip()) if w][:5]:
        waar.append("('G-' || lpad(v.nummer::text, 4, '0') || ' ' || v.soort || ' ' || v.omschrijving || ' ' || v.vindplaats) ilike %s")
        args.append(f"%{w}%")
    if stand == "open":
        waar.append("v.opgehaald is null")
    elif stand == "opgehaald":
        waar.append("v.opgehaald is not null")
    with pool().connection() as con:
        rijen = con.execute(f"{VELDEN} where {' and '.join(waar)} order by v.tijd desc limit 200", args).fetchall()
    return {"voorwerpen": [_uit(r) for r in rijen], "soorten": SOORTEN, "legitimatie": LEGITIMATIE}


@router.get("/api/mobiel/gevonden/{vid}/fotos/{fid}")
def mobiel_foto(vid: uuid.UUID, fid: uuid.UUID, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        hoort = con.execute("select 1 from sak.gevonden where id = %s and %s = any(foto_ids) and project_id = any(%s)",
                            (vid, fid, _mijn_projecten(g))).fetchone()
        r = opslag.haal(con, fid, alleen_publiek=False) if hoort else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})


@router.post("/api/mobiel/gevonden/{vid}/opgehaald")
def mobiel_opgehaald(vid: uuid.UUID, body: Opgehaald, request: Request, g: dict = Depends(personeel_gebruiker)):
    return _opgehaald(vid, body, request, g, projecten=_mijn_projecten(g))
