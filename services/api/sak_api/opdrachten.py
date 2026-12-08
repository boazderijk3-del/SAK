"""Opdrachten: de meldkamer zet uit, personeel bevestigt (08-personeel-en-communicatie.md).

De portofoon blijft het hoofdkanaal. Dit legt vast wie wat kreeg, wanneer, en
wanneer het bevestigd is. Na `termijn_s` zonder Ontvangen zet de SERVER de
opdracht door naar de teamleider van het project (`doorzetten()`), niet het toestel.

Twee soorten gebruikers:
- meldkamer: elke SAK-rol behalve "personeel" (zie meldkamer.sak_gebruiker);
- personeel: een account met een actieve regel in sak.personeel. Ziet nooit
  contactgegevens van een melder (08-…: de API dwingt het af, niet het scherm).
"""
import asyncio
import json
import uuid

import psycopg
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .auth import huidige_gebruiker
from .db import database_url, pool
from . import meldkamer
from .meldkamer import _detail, _log, sak_gebruiker

router = APIRouter()

VOLGORDE = ["Uitgezet", "Ontvangen", "Onderweg", "Ter plaatse", "Afgerond"]
ROLLEN = ["Beveiliger", "Portier", "EHBO'er", "Interventie", "Teamleider"]


# ---------------------------------------------------------------- gedeeld

def _naam_lijst(con, ids) -> dict[str, str]:
    if not ids:
        return {}
    return {str(r["id"]): r["naam"] for r in
            con.execute("select id, naam from auth.gebruiker where id = any(%s)", (list(ids),)).fetchall()}


def _opdracht_uit(r: dict, namen: dict[str, str]) -> dict:
    return {
        "id": str(r["id"]), "meldingId": str(r["melding_id"]), "projectId": str(r["project_id"]),
        "titel": r["titel"], "status": r["status"], "tijden": r["tijden"],
        "toegewezen": [{"id": str(t), "naam": namen.get(str(t), "onbekend")} for t in r["toegewezen"]],
        "ontvangen": r["ontvangen"],
        "uitgezetDoor": namen.get(str(r["uitgezet_door"]), "Meldkamer"),
        "uitgezetOp": r["uitgezet_op"].isoformat(), "termijnS": r["termijn_s"],
        "doorgezetOp": r["doorgezet_op"].isoformat() if r["doorgezet_op"] else None,
        "doorgezetNaar": ({"id": str(r["doorgezet_naar"]), "naam": namen.get(str(r["doorgezet_naar"]), "onbekend")}
                          if r["doorgezet_naar"] else None),
    }


def opdrachten_bij(con, melding_id) -> list[dict]:
    rijen = con.execute("select * from sak.opdracht where melding_id = %s order by uitgezet_op", (melding_id,)).fetchall()
    ids = {x for r in rijen for x in [*r["toegewezen"], r["uitgezet_door"], r["doorgezet_naar"]] if x}
    namen = _naam_lijst(con, ids)
    return [_opdracht_uit(r, namen) for r in rijen]


def _zet_status(con, oid: uuid.UUID, nieuw: str, g: dict, via: str) -> dict:
    """Vooruit in VOLGORDE (overslaan mag, terug niet). De eerste stap voorbij
    Uitgezet legt vast wie bevestigde, en hoe."""
    r = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
    if nieuw not in VOLGORDE[1:]:
        raise HTTPException(422, {"fout": "Onbekende status."})
    if VOLGORDE.index(nieuw) <= VOLGORDE.index(r["status"]):
        raise HTTPException(409, {"fout": f"Deze opdracht is al {r['status'].lower()}."})
    con.execute(
        "update sak.opdracht set status = %s,"
        " tijden = tijden || jsonb_build_object(%s::text, now()),"
        " ontvangen = coalesce(ontvangen, jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'via', %s::text))"
        " where id = %s", (nieuw, nieuw, str(g["id"]), g["naam"], via, oid))
    _log(con, r["melding_id"], g, "opdracht.status", opdracht=str(oid), titel=r["titel"], status=nieuw, via=via)
    return r


# ---------------------------------------------------------------- meldkamer

@router.get("/api/sak/personeel")
def personeel_lijst(project: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """Wie in dit project werkt, met wat die nu doet (voor de keuze bij Uitzetten)."""
    with pool().connection() as con:
        return {"personeel": _team(con, project)}


def _team(con, project) -> list[dict]:
    rijen = con.execute(
        "select p.gebruiker_id, g.naam, p.rol, p.post from sak.personeel p"
        " join auth.gebruiker g on g.id = p.gebruiker_id"
        " where p.project_id = %s and p.actief order by p.rol = 'Teamleider' desc, g.naam", (project,)).fetchall()
    open_ = con.execute(
        "select id, titel, status, toegewezen, doorgezet_op from sak.opdracht"
        " where project_id = %s and status <> 'Afgerond' order by uitgezet_op", (project,)).fetchall()
    uit = []
    for r in rijen:
        mijn = [o for o in open_ if r["gebruiker_id"] in o["toegewezen"]]
        if not mijn:
            status, taak = "Vrij", None
        else:
            o = mijn[0]
            status = "Niet bevestigd" if (o["status"] == "Uitgezet" and o["doorgezet_op"]) else o["status"]
            taak = o["titel"]
        uit.append({"id": str(r["gebruiker_id"]), "naam": r["naam"], "rol": r["rol"], "post": r["post"],
                    "status": status, "opdracht": taak})
    return uit


class NieuweOpdracht(BaseModel):
    id: uuid.UUID
    titel: str = Field(min_length=1, max_length=200)
    toegewezen: list[uuid.UUID] = Field(min_length=1, max_length=20)


@router.post("/api/sak/meldingen/{mid}/opdrachten")
def uitzetten(mid: uuid.UUID, body: NieuweOpdracht, g: dict = Depends(sak_gebruiker)):
    titel = body.titel.strip()
    if not titel:
        raise HTTPException(422, {"fout": "Schrijf op wat de opdracht is."})
    with pool().connection() as con:
        m = con.execute("select project_id, status from sak.melding where id = %s for update", (mid,)).fetchone()
        if m is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        if m["status"] in ("Opgelost", "Afgewezen"):
            raise HTTPException(409, {"fout": f"Deze melding is al {m['status'].lower()}."})
        wie = list(dict.fromkeys(body.toegewezen))
        geldig = {r["gebruiker_id"] for r in con.execute(
            "select gebruiker_id from sak.personeel where project_id = %s and actief and gebruiker_id = any(%s)",
            (m["project_id"], wie)).fetchall()}
        if len(geldig) != len(wie):
            raise HTTPException(422, {"fout": "Iemand die je koos werkt niet (meer) in dit project."})
        nieuw = con.execute(
            "insert into sak.opdracht (id, melding_id, project_id, titel, toegewezen, tijden, uitgezet_door)"
            " values (%s, %s, %s, %s, %s, jsonb_build_object('Uitgezet', now()), %s)"
            " on conflict (id) do nothing returning id",
            (body.id, mid, m["project_id"], titel, wie, g["id"])).fetchone()
        if nieuw:   # opnieuw versturen met hetzelfde id geeft geen tweede opdracht
            namen = _naam_lijst(con, wie)
            if m["status"] == "Nieuw":
                # Uitzetten is aannemen: anders blijft hij "Nieuw" (goud) terwijl er al iemand heen gaat.
                con.execute("update sak.melding set status = 'In behandeling',"
                            " in_behandeling = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())"
                            " where id = %s", (str(g["id"]), g["naam"], mid))
                _log(con, mid, g, "in_behandeling")
            _log(con, mid, g, "opdracht.uitgezet", opdracht=str(body.id), titel=titel,
                 aan=[namen[str(w)] for w in wie])
        return _detail(con, mid)


class Status(BaseModel):
    status: str


@router.post("/api/sak/opdrachten/{oid}/status")
def status_meldkamer(oid: uuid.UUID, body: Status, g: dict = Depends(sak_gebruiker)):
    """De operator zet een status, bv. Ontvangen als het via de portofoon is bevestigd."""
    with pool().connection() as con:
        r = _zet_status(con, oid, body.status, g, "meldkamer")
        return _detail(con, r["melding_id"])


# ---------------------------------------------------------------- personeel

def personeel_gebruiker(sak_sessie: str | None = Cookie(default=None)) -> dict:
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    with pool().connection() as con:
        plekken = con.execute(
            "select p.project_id, p.rol, p.post, pr.naam as project from sak.personeel p"
            " join ssot.project pr on pr.id = p.project_id"
            " where p.gebruiker_id = %s and p.actief order by pr.naam", (g["id"],)).fetchall()
    if not plekken:
        raise HTTPException(403, {"fout": "Je staat in geen enkel project als personeel."})
    g["plekken"] = plekken
    return g


def _projecten(g) -> list:
    return [p["project_id"] for p in g["plekken"]]


def _teamleider_van(g) -> list:
    return [p["project_id"] for p in g["plekken"] if p["rol"] == "Teamleider"]


@router.get("/api/mobiel/ik")
def ik(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        uit = []
        for p in g["plekken"]:
            tl = con.execute("select g.naam from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
                             " where p.project_id = %s and p.rol = 'Teamleider' and p.actief"
                             " order by g.naam limit 1", (p["project_id"],)).fetchone()
            uit.append({"projectId": str(p["project_id"]), "project": p["project"], "rol": p["rol"],
                        "post": p["post"], "teamleider": tl["naam"] if tl else None})
    return {"id": str(g["id"]), "naam": g["naam"], "plekken": uit}


def _mobiel_opdracht(con, r, namen) -> dict:
    d = _opdracht_uit(r, namen)
    # Wat personeel van de melding ziet: geen contact, geen melder (08-…).
    m = con.execute("select nummer, type, prioriteit, locatie, tekst from sak.melding where id = %s",
                    (r["melding_id"],)).fetchone()
    d["melding"] = {"nummer": f"M-{m['nummer']:04d}", "type": m["type"], "prioriteit": m["prioriteit"],
                    "locatie": m["locatie"], "tekst": m["tekst"]}
    return d


# Is de melding afgesloten (opgelost of afgewezen), dan hoort een opdracht die
# nog openstaat niet meer op het scherm van het personeel: dat zou iemand
# laten lopen voor iets wat al klaar is. In de meldkamer blijft hij zichtbaar.
MELDING_OPEN = "m.status in ('Nieuw', 'In behandeling')"


@router.get("/api/mobiel/opdrachten")
def mijn_opdrachten(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        mijn = con.execute(
            "select o.* from sak.opdracht o join sak.melding m on m.id = o.melding_id"
            " where %s = any(o.toegewezen) and o.status <> 'Afgerond' and o.project_id = any(%s)"
            f" and {MELDING_OPEN} order by o.uitgezet_op", (g["id"], _projecten(g))).fetchall()
        tl_projecten = _teamleider_van(g)
        niet_bevestigd = con.execute(
            "select o.* from sak.opdracht o join sak.melding m on m.id = o.melding_id"
            " where o.status = 'Uitgezet' and o.doorgezet_op is not null and o.project_id = any(%s)"
            f" and {MELDING_OPEN} order by o.uitgezet_op", (tl_projecten,)).fetchall() if tl_projecten else []
        ids = {x for r in [*mijn, *niet_bevestigd] for x in [*r["toegewezen"], r["uitgezet_door"], r["doorgezet_naar"]] if x}
        namen = _naam_lijst(con, ids)
        team = [lid for p in tl_projecten for lid in _team(con, p)]
        return {
            "opdrachten": [_mobiel_opdracht(con, r, namen) for r in mijn],
            "nietBevestigd": [_mobiel_opdracht(con, r, namen) for r in niet_bevestigd],
            "team": team if tl_projecten else None,
            "serverTijd": con.execute("select now() as t").fetchone()["t"].isoformat(),
        }


def _eigen(con, oid, g) -> dict:
    r = con.execute("select toegewezen, project_id from sak.opdracht where id = %s", (oid,)).fetchone()
    if r is None or r["project_id"] not in _projecten(g):
        raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
    return r


@router.post("/api/mobiel/opdrachten/{oid}/status")
def status_personeel(oid: uuid.UUID, body: Status, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        r = _eigen(con, oid, g)
        if g["id"] not in r["toegewezen"]:
            raise HTTPException(403, {"fout": "Deze opdracht is niet aan jou gegeven."})
        _zet_status(con, oid, body.status, g, "app")
    return mijn_opdrachten(g)


@router.post("/api/mobiel/opdrachten/{oid}/bevestigd")
def bevestigd_via_portofoon(oid: uuid.UUID, g: dict = Depends(personeel_gebruiker)):
    """Teamleider: de opdracht is via de portofoon bevestigd."""
    with pool().connection() as con:
        r = _eigen(con, oid, g)
        if r["project_id"] not in _teamleider_van(g):
            raise HTTPException(403, {"fout": "Alleen de teamleider kan dit bevestigen."})
        _zet_status(con, oid, "Ontvangen", g, "portofoon (teamleider)")
    return mijn_opdrachten(g)


@router.post("/api/mobiel/opdrachten/{oid}/overnemen")
def overnemen(oid: uuid.UUID, g: dict = Depends(personeel_gebruiker)):
    """Teamleider: voegt zichzelf toe en zet hem op Ontvangen."""
    with pool().connection() as con:
        r = _eigen(con, oid, g)
        if r["project_id"] not in _teamleider_van(g):
            raise HTTPException(403, {"fout": "Alleen de teamleider kan overnemen."})
        con.execute("update sak.opdracht set toegewezen = array_append(toegewezen, %s)"
                    " where id = %s and not (%s = any(toegewezen))", (g["id"], oid, g["id"]))
        _zet_status(con, oid, "Ontvangen", g, "overgenomen door teamleider")
    return mijn_opdrachten(g)


@router.get("/api/mobiel/stroom")
async def stroom(request: Request, g: dict = Depends(personeel_gebruiker)):
    """Een seintje bij elke opdrachtwijziging; het toestel haalt zelf op wat het
    mag zien. De stroom draagt alleen ids, dus er lekt niets naar andere projecten."""

    async def gebeurtenissen():
        con = await psycopg.AsyncConnection.connect(database_url(), autocommit=True)
        try:
            await con.execute("listen opdracht")
            yield "event: hallo\ndata: {}\n\n"
            while not await request.is_disconnected():
                async for n in con.notifies(timeout=meldkamer.HARTSLAG):
                    yield f"event: opdracht\ndata: {n.payload}\n\n"
                yield "event: hartslag\ndata: {}\n\n"
        finally:
            await con.close()

    return StreamingResponse(gebeurtenissen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ---------------------------------------------------------------- doorzetten

def doorzetten() -> list[dict]:
    """Zet elke opdracht die te lang op Uitgezet staat door naar de teamleider.
    `skip locked`: twee instanties doen het niet allebei."""
    with pool().connection() as con:
        rijen = con.execute("""
            with te_laat as (
              select o.id from sak.opdracht o
              where o.status = 'Uitgezet' and o.doorgezet_op is null
                and o.uitgezet_op + make_interval(secs => o.termijn_s) <= now()
              for update skip locked)
            update sak.opdracht o set doorgezet_op = now(), doorgezet_naar = (
                select p.gebruiker_id from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id
                where p.project_id = o.project_id and p.rol = 'Teamleider' and p.actief
                  and not (p.gebruiker_id = any(o.toegewezen))
                order by g.naam limit 1)
            from te_laat where o.id = te_laat.id
            returning o.id, o.melding_id, o.titel, o.doorgezet_naar""").fetchall()
        for r in rijen:
            naam = None
            if r["doorgezet_naar"]:
                naam = con.execute("select naam from auth.gebruiker where id = %s", (r["doorgezet_naar"],)).fetchone()["naam"]
            con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, null, %s, %s)",
                        (r["melding_id"], "opdracht.doorgezet",
                         json.dumps({"opdracht": str(r["id"]), "titel": r["titel"], "teamleider": naam})))
    return rijen


async def doorzet_lus(stop: asyncio.Event, elke_s: float = 2.0):
    while not stop.is_set():
        try:
            await asyncio.to_thread(doorzetten)
        except Exception as e:   # een fout hier mag de dienst niet stoppen, wel zichtbaar zijn
            print("doorzetten mislukt:", repr(e), flush=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=elke_s)
        except asyncio.TimeoutError:
            pass
