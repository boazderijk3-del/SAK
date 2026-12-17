"""Roepnamen (callsigns) voor de portofoon (Boaz, 15-12-2026).

De beveiliger ziet zijn eigen roepnaam bovenaan de app; Beheer (beheerder,
centralist, en in het veld de hoofd beveiliging) wijst hem toe. Een roepnaam
hoort bij één persoon in één evenement en komt daar maar één keer voor.

Het voorstel komt uit `roepnamen.json` (de ontologie, als data): per rol een
patroon zoals "Unit {n}" of "EHBO {n}". Staat een beveiliger op een vaste post,
dan is de naam van de post zijn roepnaam ("Deur 1"). Een voorstel is alleen
een voorstel: Beheer kan elke roepnaam overschrijven.

Elke wijziging gaat audit.log in (beheer.roepnaam, met oud en nieuw): zo is
later na te gaan wie "Unit 3" was om 23:14. Bij intrekken valt de roepnaam vrij.
"""
import json
import re
import uuid
from functools import cache
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .meldkamer import sak_gebruiker
from .personeelsbeheer import _niet_meldkamer, _personeel

router = APIRouter()

MAX = 24
_TEKENS = re.compile(r"^[0-9A-Za-zÀ-ÿ][0-9A-Za-zÀ-ÿ .\-]*$")


@cache
def ontologie() -> dict:
    return json.loads((Path(__file__).parent / "roepnamen.json").read_text(encoding="utf-8"))


def gereserveerd() -> set[str]:
    return {naam.lower() for naam, _ in ontologie()["vast"]}


def normaal(roepnaam: str) -> str:
    return " ".join(roepnaam.split())


def voorstel(rol: str | None, post: str | None, bezet: set[str]) -> str | None:
    """Het eerste vrije voorstel voor deze rol (en post). `bezet` in kleine letters."""
    spec = ontologie()["rollen"].get(rol or "")
    if not spec:
        return None
    bezet = bezet | gereserveerd()

    def vrij(x: str) -> bool:
        return len(x) <= MAX and x.lower() not in bezet

    if spec.get("post") and post:
        basis = normaal(post)[:MAX]
        if vrij(basis):
            return basis
        return next(x for n in range(2, 1000) if vrij(x := f"{basis[:MAX - 4]}-{n}"))
    patroon = spec["patroon"]
    if "{n}" not in patroon:
        if vrij(patroon):
            return patroon
        patroon += " {n}"
        begin = 2
    else:
        begin = 1
    return next(x for n in range(begin, 1000) if vrij(x := patroon.replace("{n}", str(n))))


def _bezet(con, pid) -> dict[str, dict]:
    return {r["roepnaam"].lower(): r for r in con.execute(
        "select p.roepnaam, p.gebruiker_id, g.naam from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
        " where p.project_id = %s and p.roepnaam is not null", (pid,)).fetchall()}


class Roepnaam(BaseModel):
    roepnaam: str | None = Field(default=None, max_length=100)


@router.get("/api/sak/beheer/{pid}/roepnamen")
def overzicht(pid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """De ontologie zelf (voor de uitleg in Beheer)."""
    o = ontologie()
    return {"vast": [{"naam": n, "uitleg": u} for n, u in o["vast"]],
            "rollen": [{"rol": r, "patroon": s["patroon"], "post": bool(s.get("post"))} for r, s in o["rollen"].items()]}


@router.put("/api/sak/beheer/{pid}/personeel/{gid}/roepnaam")
def toewijzen(pid: uuid.UUID, gid: uuid.UUID, body: Roepnaam, request: Request, g: dict = Depends(sak_gebruiker)):
    """Eén roepnaam zetten of (met null of leeg) weghalen."""
    nieuw = normaal(body.roepnaam or "") or None
    if nieuw is not None:
        if len(nieuw) > MAX:
            raise HTTPException(422, {"fout": f"Een roepnaam is hooguit {MAX} tekens: kort en duidelijk over de portofoon."})
        if not _TEKENS.match(nieuw):
            raise HTTPException(422, {"fout": "Alleen letters, cijfers, spaties, punt en streepje."})
        if nieuw.lower() in gereserveerd():
            raise HTTPException(422, {"fout": f"\"{nieuw}\" is gereserveerd voor het hele kanaal, niet voor één persoon."})
    with pool().connection() as con:
        _niet_meldkamer(con, g, gid)
        r = con.execute("select p.roepnaam, p.actief or (g.klaargezet is not null and g.ingetrokken is null) as actief"
                        " from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
                        " where p.project_id = %s and p.gebruiker_id = %s for update of p",
                        (pid, gid)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in dit project."})
        if nieuw is not None and not r["actief"]:
            raise HTTPException(409, {"fout": "Deze persoon is ingetrokken. Herstel hem eerst."})
        if nieuw is not None:
            van = _bezet(con, pid).get(nieuw.lower())
            if van and van["gebruiker_id"] != gid:
                raise HTTPException(409, {"fout": f"{van['roepnaam']} is al van {van['naam']}. Haal hem daar eerst weg."})
        if (r["roepnaam"] or None) != nieuw:
            con.execute("update sak.personeel set roepnaam = %s where project_id = %s and gebruiker_id = %s", (nieuw, pid, gid))
            _audit(con, g["id"], "beheer.roepnaam", _ip(request), project=str(pid), wie=str(gid), oud=r["roepnaam"], nieuw=nieuw)
        return {"personeel": _personeel(con, pid)}


@router.post("/api/sak/beheer/{pid}/roepnamen/voorstellen")
def voorstellen(pid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """Iedereen met een rol en nog zonder roepnaam krijgt het voorstel uit de
    ontologie. Wie al een roepnaam heeft, houdt hem. Leiding eerst, daarna op
    volgorde van aanmelden: zo krijgt wie er het langst is het laagste nummer."""
    meldkamer = g.get("sakRol") in ("beheerder", "centralist")
    with pool().connection() as con:
        rijen = con.execute(
            "select p.gebruiker_id, p.rol, pos.naam as post, pos.soort, g.rollen->>'sak' as sakrol"
            " from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
            " left join sak.positie pos on pos.id = p.positie_id and pos.actief"
            " where p.project_id = %s and (p.actief or g.klaargezet is not null) and g.ingetrokken is null"
            " and p.rol is not null and p.roepnaam is null"
            " order by p.rol in ('Hoofd beveiliging', 'Teamleider') desc, p.aangemeld, g.naam for update of p", (pid,)).fetchall()
        bezet = set(_bezet(con, pid))
        gezet = {}
        for r in rijen:
            if not meldkamer and (r["sakrol"] or "").lower() in ("beheerder", "centralist", "meldkamer"):
                continue
            x = voorstel(r["rol"], r["post"] if r["soort"] == "Post" else None, bezet)
            if x is None:
                continue
            con.execute("update sak.personeel set roepnaam = %s where project_id = %s and gebruiker_id = %s",
                        (x, pid, r["gebruiker_id"]))
            bezet.add(x.lower())
            gezet[str(r["gebruiker_id"])] = x
        if gezet:
            _audit(con, g["id"], "beheer.roepnamen_voorgesteld", _ip(request), project=str(pid), gezet=gezet)
        return {"gezet": len(gezet), "personeel": _personeel(con, pid)}
