"""Tellingen doorgeven vanaf de telefoon van het deurteam (Boaz, 09-12-2026).

"Bij de jongens aan de deur een manier om de tellingen door te geven, zodat het
dashboard gewoon geüpdatet wordt." En: "op één account zowel in als uit kunnen
doen, als het kunnen splitsen."

Elke teller (een telefoon, of een klikker die iemand overtypt) heeft een naam,
standaard de eigen post: "Hoofdingang". Telt een telefoon alleen in of alleen
uit, dan heet de teller "Hoofdingang (in)" of "Hoofdingang (uit)" en blijft het
andere getal 0. Binnen = de som van de laatste stand van elke teller
(dashboard._telling). Een teller telt alleen op; lager wordt geweigerd.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .dashboard import Telling, _tel, _telling
from .db import pool
from .opdrachten import personeel_gebruiker

router = APIRouter()


def _mijn_project(g, project: uuid.UUID | None):
    projecten = [p["project_id"] for p in g["plekken"]]
    if project is None:
        return projecten[0]
    if project not in projecten:
        raise HTTPException(404, {"fout": "Je werkt niet in dit project."})
    return project


@router.get("/api/mobiel/telling")
def stand(project: uuid.UUID | None = None, g: dict = Depends(personeel_gebruiker)):
    pid = _mijn_project(g, project)
    with pool().connection() as con:
        return {"project": str(pid), "telling": _telling(con, pid)}


class MobielTelling(BaseModel):
    project: uuid.UUID | None = None
    teller: str = Field(min_length=1, max_length=100)
    totaalIn: int = Field(ge=0, le=100000)
    totaalUit: int = Field(ge=0, le=100000)


@router.post("/api/mobiel/telling")
def doorgeven(body: MobielTelling, g: dict = Depends(personeel_gebruiker)):
    pid = _mijn_project(g, body.project)
    teller = body.teller.strip()
    if not teller:
        raise HTTPException(422, {"fout": "Geef de teller een naam, bijvoorbeeld de ingang."})
    with pool().connection() as con:
        t = _tel(con, Telling(project=pid, totaalIn=body.totaalIn, totaalUit=body.totaalUit, ingang=teller), g)
    return {"project": str(pid), "telling": t}
