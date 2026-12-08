"""Berichten tussen meldkamer en personeel, als een P2000-lijst (Boaz, 08-12-2026).

De meldkamer stuurt aan iedereen in het evenement, aan een groep of aan één
persoon, eventueel met een prioriteit. Personeel schrijft alleen terug naar de
meldkamer. De portofoon blijft het hoofdkanaal; dit is wat je wilt kunnen
nalezen.

Wie ziet wat: de meldkamer alles van het evenement; personeel alleen wat aan
iedereen, aan zijn groep of aan hem ging, plus wat hij zelf stuurde. De API
dwingt dat af.
"""
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .db import pool
from .meldkamer import sak_gebruiker
from .opdrachten import personeel_gebruiker

router = APIRouter()

VELDEN = """
  b.id, b.tijd, b.van, b.van_meldkamer, b.aan, b.aan_id, b.tekst, b.prioriteit,
  v.naam as van_naam, coalesce(gr.naam, ontv.naam) as aan_naam
  from sak.bericht b join auth.gebruiker v on v.id = b.van
  left join sak.groep gr on b.aan = 'groep' and gr.id = b.aan_id
  left join auth.gebruiker ontv on b.aan = 'persoon' and ontv.id = b.aan_id
"""


def _uit(r) -> dict:
    aan = {"iedereen": "Iedereen", "meldkamer": "Meldkamer"}.get(r["aan"]) or r["aan_naam"] or "onbekend"
    return {"id": str(r["id"]), "tijd": r["tijd"].isoformat(), "van": r["van_naam"], "vanId": str(r["van"]),
            "vanMeldkamer": r["van_meldkamer"], "aan": r["aan"], "aanId": str(r["aan_id"]) if r["aan_id"] else None,
            "aanNaam": aan, "tekst": r["tekst"], "prioriteit": r["prioriteit"]}


def verstuur(con, bid, project, g, aan, aan_id, tekst, prioriteit) -> None:
    con.execute("insert into sak.bericht (id, project_id, van, van_meldkamer, aan, aan_id, tekst, prioriteit)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing",
                (bid, project, g["id"], aan != "meldkamer", aan, aan_id, tekst, prioriteit))


# ---------------------------------------------------------------- meldkamer

@router.get("/api/sak/berichten")
def berichten(project: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        rijen = con.execute(f"select {VELDEN} where b.project_id = %s order by b.tijd desc limit 300", (project,)).fetchall()
        return {"berichten": [_uit(r) for r in rijen]}


class NieuwBericht(BaseModel):
    id: uuid.UUID
    project: uuid.UUID
    aan: Literal["iedereen", "groep", "persoon"]
    aanId: uuid.UUID | None = None
    tekst: str = Field(min_length=1, max_length=1000)
    prioriteit: Literal["P1", "P2", "P3"] | None = None


@router.post("/api/sak/berichten")
def bericht_meldkamer(body: NieuwBericht, g: dict = Depends(sak_gebruiker)):
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst een bericht."})
    with pool().connection() as con:
        if con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        aan_id = None
        if body.aan == "groep":
            ok = body.aanId and con.execute("select 1 from sak.groep where id = %s and project_id = %s and actief",
                                            (body.aanId, body.project)).fetchone()
            if not ok:
                raise HTTPException(422, {"fout": "Deze groep bestaat niet in dit evenement."})
            aan_id = body.aanId
        elif body.aan == "persoon":
            ok = body.aanId and con.execute(
                "select 1 from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
                " where p.gebruiker_id = %s and p.project_id = %s and p.actief and g.ingetrokken is null",
                (body.aanId, body.project)).fetchone()
            if not ok:
                raise HTTPException(422, {"fout": "Deze persoon werkt niet (meer) in dit evenement."})
            aan_id = body.aanId
        verstuur(con, body.id, body.project, g, body.aan, aan_id, tekst, body.prioriteit)
    return berichten(body.project, g)


# ---------------------------------------------------------------- personeel

def _zichtbaar(con, g) -> list[dict]:
    projecten = [p["project_id"] for p in g["plekken"]]
    groepen = [p["groep_id"] for p in g["plekken"] if p["groep_id"]]
    rijen = con.execute(
        f"select {VELDEN} where b.project_id = any(%s) and (b.aan = 'iedereen'"
        "   or (b.aan = 'groep' and b.aan_id = any(%s)) or (b.aan = 'persoon' and b.aan_id = %s) or b.van = %s)"
        " order by b.tijd desc limit 200", (projecten, groepen, g["id"], g["id"])).fetchall()
    return [_uit(r) for r in rijen]


@router.get("/api/mobiel/berichten")
def mijn_berichten(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        return {"berichten": _zichtbaar(con, g)}


class Terug(BaseModel):
    id: uuid.UUID
    tekst: str = Field(min_length=1, max_length=1000)


@router.post("/api/mobiel/berichten")
def bericht_personeel(body: Terug, g: dict = Depends(personeel_gebruiker)):
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst een bericht."})
    plek = next((p for p in g["plekken"] if p["rol"]), None)
    if plek is None:
        raise HTTPException(403, {"fout": "Je hebt nog geen rol. Wacht tot de centralist je een rol geeft."})
    with pool().connection() as con:
        verstuur(con, body.id, plek["project_id"], g, "meldkamer", None, tekst, None)
        return {"berichten": _zichtbaar(con, g)}
