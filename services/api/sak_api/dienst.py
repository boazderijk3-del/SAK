"""Diensten openen en sluiten (Boaz, 09-12-2026).

"Op vaste locaties een shift openen en sluiten, zodat alle rapporten van de
gedraaide diensten netjes worden opgeslagen per project of per avond/shift."

Een dienst hoort bij een opdracht (project), bijvoorbeeld de disco elke avond
of één dag van een festival. Bij sluiten wordt het rapport van precies die
dienst vastgelegd zoals het toen was; later kijken geeft dat vastgelegde
rapport, ook als er daarna nog iets veranderde.
"""
import json
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg.errors import UniqueViolation
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .personeelsbeheer import beheer_gebruiker
from .rapport import bouw

router = APIRouter()


def _uit(d) -> dict:
    return {"id": str(d["id"]), "naam": d["naam"], "geopend": d["geopend"].isoformat(), "geopendDoor": d["open_naam"],
            "gesloten": d["gesloten"].isoformat() if d["gesloten"] else None, "geslotenDoor": d["dicht_naam"],
            "meldingen": d.get("meldingen")}


VELDEN = ("select d.*, a.naam as open_naam, b.naam as dicht_naam,"
          " (select count(*) from sak.melding m where m.project_id = d.project_id and m.tijd >= d.geopend"
          "   and (d.gesloten is null or m.tijd <= d.gesloten) and m.soort <> 'hulp-sanitair' and m.hoort_bij is null) as meldingen"
          " from sak.dienst d join auth.gebruiker a on a.id = d.geopend_door left join auth.gebruiker b on b.id = d.gesloten_door")


@router.get("/api/sak/beheer/{pid}/diensten")
def diensten(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        rijen = con.execute(f"{VELDEN} where d.project_id = %s order by d.geopend desc limit 100", (pid,)).fetchall()
    lijst = [_uit(r) for r in rijen]
    return {"open": next((d for d in lijst if d["gesloten"] is None), None), "diensten": lijst}


class Openen(BaseModel):
    id: uuid.UUID
    naam: str = Field(default="", max_length=100)


@router.post("/api/sak/beheer/{pid}/diensten")
def openen(pid: uuid.UUID, body: Openen, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        if not con.execute("select 1 from ssot.project where id = %s", (pid,)).fetchone():
            raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
        if not con.execute("select 1 from sak.dienst where id = %s", (body.id,)).fetchone():
            try:
                with con.transaction():
                    con.execute("insert into sak.dienst (id, project_id, naam, geopend_door) values (%s, %s, %s, %s)",
                                (body.id, pid, body.naam.strip(), g["id"]))
            except UniqueViolation:
                raise HTTPException(409, {"fout": "Er staat al een dienst open voor deze opdracht. Sluit die eerst."})
            _audit(con, g["id"], "dienst.geopend", _ip(request), project=str(pid), dienst=str(body.id))
    return diensten(pid, g)


@router.post("/api/sak/diensten/{did}/sluiten")
def sluiten(did: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        d = con.execute("select * from sak.dienst where id = %s for update", (did,)).fetchone()
        if d is None:
            raise HTTPException(404, {"fout": "Deze dienst bestaat niet."})
        if d["gesloten"] is None:
            nu = con.execute("select now() as t").fetchone()["t"]
            info = {"id": str(did), "naam": d["naam"], "geopend": d["geopend"].isoformat(), "gesloten": nu.isoformat(),
                    "geslotenDoor": g["naam"]}
            r = bouw(con, d["project_id"], g, van=d["geopend"], tot=nu, dienst=info)
            con.execute("update sak.dienst set gesloten = %s, gesloten_door = %s, rapport = %s where id = %s",
                        (nu, g["id"], json.dumps(r), did))
            _audit(con, g["id"], "dienst.gesloten", _ip(request), project=str(d["project_id"]), dienst=str(did))
        pid = d["project_id"]
    return diensten(pid, g)


@router.get("/api/sak/diensten/{did}/rapport")
def dienst_rapport(did: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Gesloten: het vastgelegde rapport. Nog open: het rapport tot nu."""
    with pool().connection() as con:
        d = con.execute("select d.*, a.naam as open_naam from sak.dienst d join auth.gebruiker a on a.id = d.geopend_door"
                        " where d.id = %s", (did,)).fetchone()
        if d is None:
            raise HTTPException(404, {"fout": "Deze dienst bestaat niet."})
        if d["rapport"] is not None:
            r = d["rapport"]
        else:
            r = bouw(con, d["project_id"], g, van=d["geopend"],
                     dienst={"id": str(did), "naam": d["naam"], "geopend": d["geopend"].isoformat(), "gesloten": None})
        _audit(con, g["id"], "rapport.bekeken", _ip(request), project=str(d["project_id"]), dienst=str(did))
    return r
