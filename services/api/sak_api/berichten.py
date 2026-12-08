"""Berichten tussen meldkamer en personeel, als een P2000-lijst (Boaz, 08-12-2026).

De meldkamer stuurt aan iedereen in het evenement, aan een groep of aan één
persoon, eventueel met een prioriteit. Personeel schrijft alleen terug naar de
meldkamer. De portofoon blijft het hoofdkanaal; dit is wat je wilt kunnen
nalezen.

Groepen die samen aan één opdracht werken, voegt de meldkamer samen
(sak.samenvoeging): een bericht gaat dan naar al die groepen. Na het splitsen
gaat het weer per groep; wat er samen gezegd is, blijft na te lezen.

Wie ziet wat: de meldkamer alles van het evenement; personeel alleen wat aan
iedereen, aan zijn groep (of een samenvoeging met zijn groep) of aan hem ging,
plus wat hij zelf stuurde. De API dwingt dat af.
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
  v.naam as van_naam, coalesce(gr.naam, ontv.naam) as aan_naam,
  sv.naam as samen_naam, sv.gesplitst as samen_gesplitst,
  (select string_agg(g2.naam, ' + ' order by g2.naam) from sak.groep g2 where g2.id = any(sv.groep_ids)) as samen_groepen
  from sak.bericht b join auth.gebruiker v on v.id = b.van
  left join sak.groep gr on b.aan = 'groep' and gr.id = b.aan_id
  left join auth.gebruiker ontv on b.aan = 'persoon' and ontv.id = b.aan_id
  left join sak.samenvoeging sv on b.aan = 'samen' and sv.id = b.aan_id
"""


def _samen_naam(groepen: str | None, naam: str | None) -> str:
    return (groepen or "groepen") + (f" ({naam})" if naam else "")


def _uit(r) -> dict:
    if r["aan"] == "samen":
        aan = _samen_naam(r["samen_groepen"], r["samen_naam"])
    else:
        aan = {"iedereen": "Iedereen", "meldkamer": "Meldkamer"}.get(r["aan"]) or r["aan_naam"] or "onbekend"
    return {"id": str(r["id"]), "tijd": r["tijd"].isoformat(), "van": r["van_naam"], "vanId": str(r["van"]),
            "vanMeldkamer": r["van_meldkamer"], "aan": r["aan"], "aanId": str(r["aan_id"]) if r["aan_id"] else None,
            "aanNaam": aan, "tekst": r["tekst"], "prioriteit": r["prioriteit"],
            "gesplitst": r["samen_gesplitst"] is not None if r["aan"] == "samen" else None}


def verstuur(con, bid, project, g, aan, aan_id, tekst, prioriteit) -> None:
    con.execute("insert into sak.bericht (id, project_id, van, van_meldkamer, aan, aan_id, tekst, prioriteit)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing",
                (bid, project, g["id"], aan != "meldkamer", aan, aan_id, tekst, prioriteit))


# ---------------------------------------------------------------- meldkamer

def _samenvoegingen(con, project) -> list[dict]:
    rijen = con.execute(
        "select sv.id, sv.naam, sv.groep_ids, sv.gemaakt,"
        " (select array_agg(g2.naam order by g2.naam) from sak.groep g2 where g2.id = any(sv.groep_ids)) as namen"
        " from sak.samenvoeging sv where sv.project_id = %s and sv.gesplitst is null order by sv.gemaakt", (project,)).fetchall()
    return [{"id": str(r["id"]), "naam": r["naam"], "groepIds": [str(x) for x in r["groep_ids"]],
             "groepen": r["namen"] or [], "titel": _samen_naam(" + ".join(r["namen"] or []), r["naam"]),
             "gemaakt": r["gemaakt"].isoformat()} for r in rijen]


@router.get("/api/sak/berichten")
def berichten(project: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        rijen = con.execute(f"select {VELDEN} where b.project_id = %s order by b.tijd desc limit 300", (project,)).fetchall()
        return {"berichten": [_uit(r) for r in rijen], "samenvoegingen": _samenvoegingen(con, project)}


class NieuwBericht(BaseModel):
    id: uuid.UUID
    project: uuid.UUID
    aan: Literal["iedereen", "groep", "persoon", "samen"]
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
        elif body.aan == "samen":
            sv = body.aanId and con.execute("select gesplitst from sak.samenvoeging where id = %s and project_id = %s",
                                            (body.aanId, body.project)).fetchone()
            if not sv:
                raise HTTPException(422, {"fout": "Deze samenvoeging bestaat niet in dit evenement."})
            if sv["gesplitst"]:
                raise HTTPException(409, {"fout": "Deze groepen zijn weer gesplitst. Stuur het per groep."})
            aan_id = body.aanId
        verstuur(con, body.id, body.project, g, body.aan, aan_id, tekst, body.prioriteit)
    return berichten(body.project, g)


# ---------------------------------------------------------------- personeel

def _zichtbaar(con, g) -> list[dict]:
    projecten = [p["project_id"] for p in g["plekken"]]
    groepen = [p["groep_id"] for p in g["plekken"] if p["groep_id"]]
    rijen = con.execute(
        f"select {VELDEN} where b.project_id = any(%s) and (b.aan = 'iedereen'"
        "   or (b.aan = 'groep' and b.aan_id = any(%s)) or (b.aan = 'persoon' and b.aan_id = %s) or b.van = %s"
        "   or (b.aan = 'samen' and sv.groep_ids && %s::uuid[]))"
        " order by b.tijd desc limit 200", (projecten, groepen, g["id"], g["id"], groepen)).fetchall()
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


# ---------------------------------------------------------------- samenvoegen

class Samenvoegen(BaseModel):
    project: uuid.UUID
    groepen: list[uuid.UUID] = Field(min_length=2, max_length=20)
    naam: str = Field(default="", max_length=100)     # waarvoor, bv. "Vechtpartij foyer"


@router.post("/api/sak/samenvoegingen")
def samenvoegen(body: Samenvoegen, g: dict = Depends(sak_gebruiker)):
    groepen = list(dict.fromkeys(body.groepen))
    if len(groepen) < 2:
        raise HTTPException(422, {"fout": "Kies minstens twee groepen."})
    naam = body.naam.strip()
    with pool().connection() as con:
        # Eén tegelijk per evenement: twee centralisten die tegelijk samenvoegen.
        con.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"samen:{body.project}",))
        n = con.execute("select count(*) as n from sak.groep where id = any(%s) and project_id = %s and actief",
                        (groepen, body.project)).fetchone()["n"]
        if n != len(groepen):
            raise HTTPException(422, {"fout": "Een van deze groepen bestaat niet (meer) in dit evenement."})
        bezet = con.execute(
            "select g2.naam from sak.samenvoeging sv join sak.groep g2 on g2.id = any(sv.groep_ids)"
            " where sv.project_id = %s and sv.gesplitst is null and g2.id = any(%s) order by g2.naam",
            (body.project, groepen)).fetchall()
        if bezet:
            raise HTTPException(409, {"fout": f"{', '.join(r['naam'] for r in bezet)} is al samengevoegd. Splits die eerst."})
        sid = uuid.uuid4()
        con.execute("insert into sak.samenvoeging (id, project_id, naam, groep_ids, gemaakt_door) values (%s, %s, %s, %s, %s)",
                    (sid, body.project, naam, groepen, g["id"]))
        verstuur(con, uuid.uuid4(), body.project, g, "samen", sid,
                 "Groepen samengevoegd" + (f" voor: {naam}" if naam else "") + ". Berichten gaan nu naar jullie allemaal.", None)
    return berichten(body.project, g)


@router.post("/api/sak/samenvoegingen/{sid}/splitsen")
def splitsen(sid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        sv = con.execute("select project_id, gesplitst from sak.samenvoeging where id = %s for update", (sid,)).fetchone()
        if sv is None:
            raise HTTPException(404, {"fout": "Deze samenvoeging bestaat niet."})
        if sv["gesplitst"] is None:
            # Eerst het laatste bericht aan de samengevoegde groepen, dan pas splitsen.
            verstuur(con, uuid.uuid4(), sv["project_id"], g, "samen", sid,
                     "Weer gesplitst. Berichten gaan weer per groep.", None)
            con.execute("update sak.samenvoeging set gesplitst = now(), gesplitst_door = %s where id = %s", (g["id"], sid))
    return berichten(sv["project_id"], g)
