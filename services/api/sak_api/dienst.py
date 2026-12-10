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
from . import vingerafdruk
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


def open_punten(con, pid) -> dict:
    """Wat nog open staat in deze opdracht (audit punt 5, Boaz 10-12-2026): "alles wat
    nog open staat langslopen en afsluiten vóór het dienstrapport wordt vastgelegd".
    Alles van de opdracht, ook van vóór deze dienst: wat blijft liggen, blijft liggen."""
    iso = lambda t: t.isoformat() if t else None
    meldingen = [{"id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "type": r["type"], "locatie": r["locatie"],
                  "status": r["status"], "tijd": iso(r["tijd"]), "soort": r["soort"], "opdrachten": r["opdrachten"]}
                 for r in con.execute(
                     "select m.id, m.nummer, m.type, m.locatie, m.status, m.tijd, m.soort,"
                     " (select count(*) from sak.opdracht o where o.melding_id = m.id"
                     "   and o.status not in ('Afgerond', 'Ingetrokken')) as opdrachten"
                     " from sak.melding m where m.project_id = %s and m.status in ('Nieuw', 'In behandeling')"
                     " order by m.tijd", (pid,)).fetchall()]
    shifts = [{"id": str(r["id"]), "naam": r["naam"], "begin": iso(r["begin"])} for r in con.execute(
        "select s.id, s.begin, g.naam from sak.shift s join auth.gebruiker g on g.id = s.gebruiker_id"
        " where s.project_id = %s and s.einde is null order by g.naam", (pid,)).fetchall()]
    materiaal = [{"soort": r["soort"], "code": r["code"], "aan": r["aan"], "sinds": iso(r["uitgegeven_op"])} for r in con.execute(
        "select m.soort, m.code, g.naam as aan, u.uitgegeven_op from sak.uitgifte u join sak.materiaal m on m.id = u.materiaal_id"
        " join auth.gebruiker g on g.id = u.gebruiker_id where u.project_id = %s and u.ingenomen_op is null"
        " order by g.naam, m.soort", (pid,)).fetchall()]
    uitvragen = [{"id": str(r["id"]), "aan": r["aan"], "vraag": r["vraag"], "tijd": iso(r["tijd"]), "over": r["over"]} for r in con.execute(
        "select u.id, g.naam as aan, u.vraag, u.tijd,"
        " coalesce('M-' || lpad(m.nummer::text, 4, '0'), 'incident') as over from sak.uitvraag u"
        " join auth.gebruiker g on g.id = u.aan left join sak.melding m on m.id = u.melding_id"
        " where u.project_id = %s and not exists (select 1 from sak.uitvraag_antwoord a where a.uitvraag_id = u.id)"
        " order by u.tijd", (pid,)).fetchall()]
    return {"meldingen": meldingen, "shifts": shifts, "materiaal": materiaal, "uitvragen": uitvragen,
            "aantal": len(meldingen) + len(shifts) + len(materiaal) + len(uitvragen)}


@router.get("/api/sak/diensten/{did}/open")
def open_bij_dienst(did: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        d = con.execute("select project_id from sak.dienst where id = %s", (did,)).fetchone()
        if d is None:
            raise HTTPException(404, {"fout": "Deze dienst bestaat niet."})
        return open_punten(con, d["project_id"])


class Sluiten(BaseModel):
    # Bewust open laten (bv. iemand is nog in de zaal): dan staat het in het rapport als
    # "open bij sluiten", met de reden. Niets wordt stil dichtgezet.
    openLaten: bool = False
    reden: str = Field(default="", max_length=500)


@router.post("/api/sak/diensten/{did}/sluiten")
def sluiten(did: uuid.UUID, request: Request, body: Sluiten | None = None, g: dict = Depends(beheer_gebruiker)):
    body = body or Sluiten()
    with pool().connection() as con:
        d = con.execute("select * from sak.dienst where id = %s for update", (did,)).fetchone()
        if d is None:
            raise HTTPException(404, {"fout": "Deze dienst bestaat niet."})
        if d["gesloten"] is None:
            open_ = open_punten(con, d["project_id"])
            if open_["aantal"] and not body.openLaten:
                raise HTTPException(409, {"fout": f"Er staan nog {open_['aantal']} punten open. Loop ze langs, of sluit met een reden.",
                                          "open": open_})
            if open_["aantal"] and not body.reden.strip():
                raise HTTPException(422, {"fout": "Waarom blijft dit open?"})
            nu = con.execute("select now() as t").fetchone()["t"]
            info = {"id": str(did), "naam": d["naam"], "geopend": d["geopend"].isoformat(), "gesloten": nu.isoformat(),
                    "geslotenDoor": g["naam"],
                    **({"openBijSluiten": {**open_, "reden": body.reden.strip()}} if open_["aantal"] else {})}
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
        r = vingerafdruk.stempel(r, "dienstrapport" if d["rapport"] is not None else "dienstrapport (live)")
        _audit(con, g["id"], "rapport.bekeken", _ip(request), project=str(d["project_id"]), dienst=str(did),
               sha256=r["vingerafdruk"]["sha256"])
    return r
