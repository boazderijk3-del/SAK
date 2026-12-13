"""Teamleider en hoofd beveiliging in de app, en wat de telefoon over zichzelf meldt
(Boaz, 13-12-2026).

- "Teamleiders hebben een lijst nodig met afgehandelde meldingen en moeten de
  mogelijkheid krijgen notities te plaatsen i.v.m. latere bevraging."
  Een notitie is een regel in het logboek van de melding (append-only, op naam,
  met tijd), dus hij staat ook in de meldkamer en in het beveiligersrapport.
  Niet in het klantrapport: dat neemt geen notities mee.
  Wat de teamleider ziet is wat personeel van een melding ziet: geen melder,
  geen contactgegevens (08-…).
- Het puntje in Beheer: meldingen aan (push) en locatie aan. De telefoon meldt
  dat zelf bij het openen en als het verandert.
- Per evenement: mogen teamleiders de meldkamer zijn (veld.py)?
"""
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .db import pool
from .meldkamer import _afloop_naam, _log
from .opdrachten import _leden, _teamleider_van, personeel_gebruiker
from .personeelsbeheer import beheer_gebruiker

router = APIRouter()

AFGEHANDELD = ("Opgelost", "Afgewezen")


def _leiding(g) -> list:
    p = _teamleider_van(g)
    if not p:
        raise HTTPException(403, {"fout": "Alleen een teamleider of de hoofd beveiliging ziet dit."})
    return p


@router.get("/api/mobiel/afgehandeld")
def afgehandeld(g: dict = Depends(personeel_gebruiker)):
    projecten = _leiding(g)
    with pool().connection() as con:
        leden = _leden(con, g)
        rijen = con.execute("""
            select m.id, m.nummer, m.tijd, m.type, m.prioriteit, m.locatie, m.tekst, m.status, m.opgelost, m.afgewezen,
                   m.afloop, m.project_id, m.soort,
                   (select c->>'naam' from sak.instelling i, jsonb_array_elements(i.categorieen) c
                     where i.opdrachtgever_id = m.opdrachtgever_id and c->>'sleutel' = m.categorie limit 1) as categorie_naam
            from sak.melding m
            where m.project_id = any(%s) and m.status = any(%s)
            order by coalesce((m.opgelost->>'tijd')::timestamptz, (m.afgewezen->>'tijd')::timestamptz, m.tijd) desc
            limit 200""", (projecten, list(AFGEHANDELD))).fetchall()
        ids = [r["id"] for r in rijen]
        opdrachten = con.execute(
            "select o.melding_id, o.titel, o.status, o.toegewezen,"
            " (select array_agg(x.naam order by x.naam) from auth.gebruiker x where x.id = any(o.toegewezen)) as namen"
            " from sak.opdracht o where o.melding_id = any(%s) order by o.uitgezet_op", (ids,)).fetchall()
        notities = con.execute(
            "select l.melding_id, l.tijd, l.details, x.naam from sak.melding_log l left join auth.gebruiker x on x.id = l.door"
            " where l.melding_id = any(%s) and l.actie = 'notitie' order by l.tijd, l.id", (ids,)).fetchall()
    per_o: dict = {}
    for o in opdrachten:
        per_o.setdefault(o["melding_id"], []).append(o)
    per_n: dict = {}
    for n in notities:
        per_n.setdefault(n["melding_id"], []).append(n)
    uit = []
    for r in rijen:
        dicht = r["opgelost"] or r["afgewezen"] or {}
        ops = per_o.get(r["id"], [])
        uit.append({
            "id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "tijd": r["tijd"].isoformat(),
            "type": r["type"], "prioriteit": r["prioriteit"], "categorie": r["categorie_naam"],
            "locatie": r["locatie"], "tekst": r["tekst"], "status": r["status"],
            "afgehandeld": {"door": dicht.get("naam"), "tijd": dicht.get("tijd"), "notitie": (r["opgelost"] or {}).get("notitie", "")},
            "afloop": _afloop_naam(r["afloop"]),
            "opdrachten": [{"titel": o["titel"], "status": o["status"], "wie": o["namen"] or []} for o in ops],
            # Was zijn eigen team erbij? Dan staat hij bovenaan in "Mijn team".
            "mijnTeam": any(set(o["toegewezen"]) & leden for o in ops),
            "notities": [{"tijd": n["tijd"].isoformat(), "door": n["naam"], "tekst": n["details"].get("tekst", ""),
                          "via": n["details"].get("via", "")} for n in per_n.get(r["id"], [])],
        })
    return {"meldingen": uit}


class Notitie(BaseModel):
    tekst: str = Field(min_length=1, max_length=2000)


@router.post("/api/mobiel/meldingen/{mid}/notities")
def notitie(mid: uuid.UUID, body: Notitie, g: dict = Depends(personeel_gebruiker)):
    """Ook op een afgesloten melding: juist dan (latere bevraging). Alleen toevoegen."""
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst iets op."})
    projecten = _leiding(g)
    with pool().connection() as con:
        m = con.execute("select project_id from sak.melding where id = %s for update", (mid,)).fetchone()
        if m is None or m["project_id"] not in projecten:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        rol = next(p["rol"] for p in g["plekken"] if p["project_id"] == m["project_id"] and p["rol"])
        _log(con, mid, g, "notitie", tekst=tekst, via=f"{rol} (app)")
        con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(mid),))
    return afgehandeld(g)


# ---------------------------------------------------------------- de telefoon over zichzelf

class Toestel(BaseModel):
    locatie: Literal["aan", "uit", "geweigerd", "onbekend"]
    meldingen: Literal["aan", "uit", "geweigerd", "onbekend"]


@router.post("/api/mobiel/toestel")
def toestel(body: Toestel, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        con.execute("insert into sak.toestel_stand (gebruiker_id, locatie, meldingen) values (%s, %s, %s)"
                    " on conflict (gebruiker_id) do update set locatie = excluded.locatie,"
                    " meldingen = excluded.meldingen, bijgewerkt = now()", (g["id"], body.locatie, body.meldingen))
    return {"ok": True}


# ---------------------------------------------------------------- beheer: teamleider als meldkamer

class Veld(BaseModel):
    teamleiders: bool


def _veld(con, pid) -> dict:
    r = con.execute("select v.teamleiders, v.gewijzigd, x.naam from sak.veldmeldkamer v"
                    " left join auth.gebruiker x on x.id = v.door where v.project_id = %s", (pid,)).fetchone()
    return {"teamleiders": bool(r and r["teamleiders"]),
            "gewijzigd": r["gewijzigd"].isoformat() if r else None, "door": r["naam"] if r else None}


@router.get("/api/sak/beheer/{pid}/veldmeldkamer")
def veld_stand(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        return _veld(con, pid)


@router.put("/api/sak/beheer/{pid}/veldmeldkamer")
def veld_zetten(pid: uuid.UUID, body: Veld, g: dict = Depends(beheer_gebruiker)):
    from .auth import _audit
    with pool().connection() as con:
        if con.execute("select 1 from ssot.project where id = %s", (pid,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        con.execute("insert into sak.veldmeldkamer (project_id, teamleiders, door) values (%s, %s, %s)"
                    " on conflict (project_id) do update set teamleiders = excluded.teamleiders,"
                    " door = excluded.door, gewijzigd = now()", (pid, body.teamleiders, g["id"]))
        _audit(con, g["id"], "beheer.veldmeldkamer", "", project=str(pid), teamleiders=body.teamleiders)
        return _veld(con, pid)
