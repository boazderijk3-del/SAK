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

Draad (Boaz, 08-12-2026): een reactie hangt aan het eerste bericht
(antwoord_op), met eventueel foto's en filmpjes, zodat alles wat bij elkaar
hoort bij elkaar blijft. Reageert personeel, dan gaat het naar de meldkamer;
reageert de meldkamer, dan naar wie het eerste bericht kreeg (of, op een
bericht van personeel, naar die persoon).
"""
import re
import uuid
from typing import Literal

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import opslag, werkplekken
from .auth import huidige_gebruiker
from .db import pool
from .getikt import getikt, wachtte
from .meldkamer import sak_gebruiker, sak_rol
from .opdrachten import OP_SHIFT, personeel_gebruiker

router = APIRouter()

VELDEN = """
  b.id, b.tijd, b.getikt, b.van, b.van_meldkamer, b.aan, b.aan_id, b.aan_werkplek, b.tekst, b.prioriteit, b.antwoord_op,
  (select coalesce(json_agg(json_build_object('id', md.id, 'mime', md.mime) order by array_position(b.media_ids, md.id)), '[]')
     from sak.media md where md.id = any(b.media_ids)) as media,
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
    if r["aan"] == "werkplek":
        aan = werkplekken.naam(r["aan_werkplek"]) if werkplekken.bestaat(r["aan_werkplek"]) else r["aan_werkplek"]
    return {"id": str(r["id"]), "tijd": r["tijd"].isoformat(),
            "getikt": r["getikt"].isoformat() if r.get("getikt") else None, "van": r["van_naam"], "vanId": str(r["van"]),
            "vanMeldkamer": r["van_meldkamer"], "aan": r["aan"], "aanId": str(r["aan_id"]) if r["aan_id"] else None,
            "aanNaam": aan, "aanWerkplek": r["aan_werkplek"], "tekst": r["tekst"], "prioriteit": r["prioriteit"],
            "gesplitst": r["samen_gesplitst"] is not None if r["aan"] == "samen" else None,
            "antwoordOp": str(r["antwoord_op"]) if r["antwoord_op"] else None, "media": r["media"]}


def verstuur(con, bid, project, g, aan, aan_id, tekst, prioriteit, antwoord_op=None, media=(), aan_werkplek=None) -> None:
    nieuw = con.execute(
        "insert into sak.bericht (id, project_id, van, van_meldkamer, aan, aan_id, aan_werkplek, tekst, prioriteit,"
        " antwoord_op, media_ids, getikt)"
        " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing returning id",
        (bid, project, g["id"], aan != "meldkamer", aan, aan_id, aan_werkplek, tekst, prioriteit, antwoord_op, list(media),
         getikt() if wachtte() else None)).fetchone()
    if nieuw and aan == "meldkamer":
        # De mobiele meldkamer hoort het ook met het scherm uit (Boaz 17-12-2026).
        from . import push
        push.meldkamer(project, f"Bericht van {g['naam']}", tekst or ("Foto of film" if media else ""),
                       tag=f"bericht-{bid}", soort="bericht", ttl=3600, tab="berichten")
    if nieuw and aan != "meldkamer":
        from . import push
        wie = ontvangers(con, project, aan, aan_id, aan_werkplek)
        push.stuur([w for w in wie if str(w) != str(g["id"])], f"Bericht van {g['naam']}",
                   tekst or ("Foto of film" if media else ""), tag=f"bericht-{bid}", soort="bericht", ttl=3600)


def ontvangers(con, project, aan, aan_id, aan_werkplek=None) -> list:
    """Wie een bericht op zijn telefoon hoort te krijgen."""
    if aan == "persoon":
        return [aan_id]
    if aan == "groep":
        sql, args = "p.groep_id = %s", (aan_id,)
    elif aan == "samen":
        sql, args = "p.groep_id in (select unnest(groep_ids) from sak.samenvoeging where id = %s)", (aan_id,)
    elif aan == "werkplek":
        sql, args = "p.rol = any(%s)", (werkplekken.rollen_van(aan_werkplek),)
    elif aan == "iedereen":
        # Extern (politie, handhaving) krijgt alleen wat aan hen gericht is (werkplekken.py).
        sql, args = "p.rol = any(%s)", (werkplekken.rollen_met("iedereen"),)
    else:
        return []
    return [r["gebruiker_id"] for r in con.execute(
        f"select p.gebruiker_id from sak.personeel p where p.project_id = %s and p.actief and {OP_SHIFT} and {sql}",
        (project, *args)).fetchall()]


def _media(con, ids, g) -> list:
    """Alleen eigen uploads, en elk bestand aan hoogstens één bericht."""
    ids = list(dict.fromkeys(ids))
    if not ids:
        return []
    eigen = {r["id"] for r in con.execute("select id from sak.media where id = any(%s) and door = %s", (ids, g["id"])).fetchall()}
    gebruikt = con.execute("select 1 from sak.bericht where media_ids && %s::uuid[]", (ids,)).fetchone()
    if len(eigen) != len(ids) or gebruikt:
        raise HTTPException(422, {"fout": "Een bijlage hoort niet bij dit bericht. Voeg hem opnieuw toe."})
    return ids


def _draad(con, bid, project):
    """Het eerste bericht van de draad waar `bid` in staat."""
    r = con.execute("select id, antwoord_op, project_id, van, van_meldkamer, aan, aan_id, aan_werkplek from sak.bericht where id = %s", (bid,)).fetchone()
    if r is None or r["project_id"] != project:
        raise HTTPException(404, {"fout": "Dit bericht bestaat niet (meer)."})
    if r["antwoord_op"]:
        r = con.execute("select id, antwoord_op, project_id, van, van_meldkamer, aan, aan_id, aan_werkplek from sak.bericht where id = %s",
                        (r["antwoord_op"],)).fetchone()
    return r


@router.post("/api/berichten/media")
async def upload(request: Request, sak_sessie: str | None = Cookie(default=None)):
    """Een foto of filmpje voor een bericht. Ruwe bytes; het type komt uit de inhoud."""
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    # Een meekijker (klant) leest alleen; uploaden is voor wie berichten stuurt.
    if sak_rol(g) not in ("beheerder", "centralist", "personeel"):
        raise HTTPException(403, {"fout": "Je rol kan geen bestanden versturen."})
    data = await request.body()
    if len(data) > opslag.MAX_VIDEO:
        raise HTTPException(413, {"fout": "Dit bestand is te groot: een filmpje mag tot 20 MB, een foto tot 3 MB."})
    with pool().connection() as con:
        try:
            mid = opslag.bewaar(con, data, video=True, door=g["id"])
        except ValueError as e:
            raise HTTPException(422, {"fout": "Alleen foto's (jpeg, png, webp, tot 3 MB) en filmpjes (mp4, mov, webm, tot 20 MB)."
                                      if "geen" in str(e) else f"Te groot: {e}."})
        mime = con.execute("select mime from sak.media where id = %s", (mid,)).fetchone()["mime"]
    return {"id": str(mid), "mime": mime}


def _media_antwoord(con, mid, request: Request) -> Response:
    r = opslag.haal(con, mid, alleen_publiek=False)
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    mime, data = r
    kop = {"Cache-Control": "private, max-age=3600", "Accept-Ranges": "bytes"}
    # Safari speelt een filmpje alleen af met byte-ranges.
    m = re.match(r"bytes=(\d*)-(\d*)$", request.headers.get("range", ""))
    if m and (m.group(1) or m.group(2)):
        n = len(data)
        if m.group(1):
            a = int(m.group(1)); b = min(int(m.group(2)) if m.group(2) else n - 1, n - 1)
        else:
            a = max(0, n - int(m.group(2))); b = n - 1
        if a > b or a >= n:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{n}"})
        return Response(data[a:b + 1], status_code=206, media_type=mime,
                        headers={**kop, "Content-Range": f"bytes {a}-{b}/{n}"})
    return Response(data, media_type=mime, headers=kop)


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
        return {"berichten": [_uit(r) for r in rijen], "samenvoegingen": _samenvoegingen(con, project),
                "werkplekken": werkplekken.voor_api()}


@router.get("/api/sak/berichten/{bid}/media/{mid}")
def media_meldkamer(bid: uuid.UUID, mid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        if not con.execute("select 1 from sak.bericht where id = %s and %s = any(media_ids)", (bid, mid)).fetchone():
            raise HTTPException(404, {"fout": "niet gevonden"})
        return _media_antwoord(con, mid, request)


class NieuwBericht(BaseModel):
    id: uuid.UUID
    project: uuid.UUID
    aan: Literal["iedereen", "groep", "persoon", "samen", "werkplek"] | None = None
    aanId: uuid.UUID | None = None
    werkplek: str | None = Field(default=None, max_length=40)
    tekst: str = Field(default="", max_length=1000)
    prioriteit: Literal["P1", "P2", "P3"] | None = None
    antwoordOp: uuid.UUID | None = None
    media: list[uuid.UUID] = Field(default_factory=list, max_length=6)


@router.post("/api/sak/berichten")
def bericht_meldkamer(body: NieuwBericht, g: dict = Depends(sak_gebruiker)):
    tekst = body.tekst.strip()
    if not tekst and not body.media:
        raise HTTPException(422, {"fout": "Schrijf eerst een bericht."})
    from .veld import binnen
    binnen(g, body.project)
    with pool().connection() as con:
        if con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        al = con.execute("select 1 from sak.bericht where id = %s", (body.id,)).fetchone()
        media = [] if al else _media(con, body.media, g)
        if al:
            pass
        elif body.antwoordOp:
            # Een reactie gaat naar wie het eerste bericht kreeg; op een bericht van personeel naar die persoon.
            root = _draad(con, body.antwoordOp, body.project)
            if root["aan"] == "meldkamer":
                aan, aan_id, wp = "persoon", root["van"], None
            else:
                aan, aan_id, wp = root["aan"], root["aan_id"], root["aan_werkplek"]
            verstuur(con, body.id, body.project, g, aan, aan_id, tekst, body.prioriteit, root["id"], media, wp)
        else:
            _nieuw_meldkamer(con, body, g, tekst, media)
    # Pas na de commit van hierboven: anders ziet de lijst het nieuwe bericht niet.
    return berichten(body.project, g)


def _nieuw_meldkamer(con, body, g, tekst, media):
    if body.aan is None:
        raise HTTPException(422, {"fout": "Kies aan wie het bericht gaat."})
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
    wp = None
    if body.aan == "werkplek":
        if not body.werkplek or not werkplekken.bestaat(body.werkplek):
            raise HTTPException(422, {"fout": "Kies aan welke werkplek het bericht gaat."})
        wp = body.werkplek
    verstuur(con, body.id, body.project, g, body.aan, aan_id, tekst, body.prioriteit, None, media, wp)


# ---------------------------------------------------------------- personeel

ZICHTBAAR = ("b.project_id = any(%(p)s) and ((b.aan = 'iedereen' and b.project_id = any(%(pi)s))"
             "   or (b.aan = 'werkplek' and b.project_id::text || '/' || b.aan_werkplek = any(%(w)s))"
             "   or (b.aan = 'groep' and b.aan_id = any(%(g)s)) or (b.aan = 'persoon' and b.aan_id = %(ik)s) or b.van = %(ik)s"
             "   or (b.aan = 'samen' and sv.groep_ids && %(g)s::uuid[]))")


def _args(g) -> dict:
    return {"p": [p["project_id"] for p in g["plekken"]], "g": [p["groep_id"] for p in g["plekken"] if p["groep_id"]], "ik": g["id"],
            "pi": [p["project_id"] for p in g["plekken"] if werkplekken.mag(p, "iedereen")],
            "w": [f"{p['project_id']}/{werkplekken.van_rol(p['rol'])['id']}" for p in g["plekken"] if werkplekken.van_rol(p["rol"])]}


def _zichtbaar(con, g) -> list[dict]:
    rijen = con.execute(f"select {VELDEN} where {ZICHTBAAR} order by b.tijd desc limit 200", _args(g)).fetchall()
    return [_uit(r) for r in rijen]


def _mag_zien(con, g, bid) -> dict | None:
    return con.execute(f"select {VELDEN} where b.id = %(b)s and {ZICHTBAAR}", {**_args(g), "b": bid}).fetchone()


@router.get("/api/mobiel/berichten/{bid}/media/{mid}")
def media_personeel(bid: uuid.UUID, mid: uuid.UUID, request: Request, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        r = _mag_zien(con, g, bid)
        if r is None or str(mid) not in [m["id"] for m in r["media"]]:
            raise HTTPException(404, {"fout": "niet gevonden"})
        return _media_antwoord(con, mid, request)


@router.get("/api/mobiel/berichten")
def mijn_berichten(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        return {"berichten": _zichtbaar(con, g)}


class Terug(BaseModel):
    id: uuid.UUID
    tekst: str = Field(default="", max_length=1000)
    antwoordOp: uuid.UUID | None = None
    media: list[uuid.UUID] = Field(default_factory=list, max_length=6)


@router.post("/api/mobiel/berichten")
def bericht_personeel(body: Terug, g: dict = Depends(personeel_gebruiker)):
    tekst = body.tekst.strip()
    if not tekst and not body.media:
        raise HTTPException(422, {"fout": "Schrijf eerst een bericht."})
    plek = next((p for p in g["plekken"] if p["rol"]), None)
    if plek is None:
        raise HTTPException(403, {"fout": "Je hebt nog geen rol. Wacht tot de centralist je een rol geeft."})
    with pool().connection() as con:
        if con.execute("select 1 from sak.bericht where id = %s", (body.id,)).fetchone():
            return {"berichten": _zichtbaar(con, g)}
        media = _media(con, body.media, g)
        project, root = plek["project_id"], None
        if body.antwoordOp:
            if _mag_zien(con, g, body.antwoordOp) is None:
                raise HTTPException(404, {"fout": "Dit bericht bestaat niet (meer)."})
            r = con.execute("select project_id from sak.bericht where id = %s", (body.antwoordOp,)).fetchone()
            project = r["project_id"]
            root = _draad(con, body.antwoordOp, project)["id"]
        verstuur(con, body.id, project, g, "meldkamer", None, tekst, None, root, media)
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
    from .veld import binnen
    binnen(g, body.project)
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
