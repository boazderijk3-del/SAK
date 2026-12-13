"""Standaardtaken en herhalende taken (Boaz, 13-12-2026).

"Standaard taken klaarzetten en die uitzetten wanneer je wil. Herhalende taken
automatisch terug laten keren in de lijst onder nieuwe melding."

- Een standaardtaak is klaargezet werk per evenement ("Rondje sanitair",
  "Nooduitgangen vrij?"). Met "In de lijst" wordt het een melding van het type
  Taak (grijs), status Nieuw: de centralist zet hem uit zoals elke melding. Of
  meteen aan iemand: dan maakt dezelfde stap ook de opdracht.
- Met een herhaling (elke N minuten, eventueel alleen tussen twee tijden) zet
  de SERVER hem vanzelf opnieuw in de lijst, zolang "herhalen" aan staat.
  Staat de vorige nog open, dan komt er geen tweede bij: een stapel van tien
  keer dezelfde ronde is ruis, en de open melding laat al zien dat hij liep.
- Herkomst (regel 3): de melding draagt `standaardtaak_id`, het logboek zegt
  of het met de hand of vanzelf was.

Een teamleider ziet de standaardtaken van zijn evenement als snelkeuze bij
"+ Taak uitzetten" in de app.
"""
import asyncio
import json
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .db import pool
from .meldkamer import _detail, _log, sak_gebruiker
from .opdrachten import _teamleider_van, personeel_gebruiker
from .veld import binnen

router = APIRouter()

TIJD = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _uit(r: dict) -> dict:
    return {
        "id": str(r["id"]), "projectId": str(r["project_id"]), "titel": r["titel"], "locatie": r["locatie"],
        "tekst": r["tekst"], "prioriteit": r["prioriteit"], "elkeMin": r["elke_min"],
        "van": r["van"].strftime("%H:%M") if r["van"] else None, "tot": r["tot"].strftime("%H:%M") if r["tot"] else None,
        "herhalen": r["herhalen"], "volgende": r["volgende"].isoformat() if r["volgende"] and r["herhalen"] else None,
        # De laatste keer in de lijst, en of die nog open staat.
        "laatst": ({"id": str(r["laatst_id"]), "nummer": f"M-{r['laatst_nummer']:04d}", "tijd": r["laatst_tijd"].isoformat(),
                    "status": r["laatst_status"]} if r.get("laatst_id") else None),
    }


LIJST = """
  select t.*, l.id as laatst_id, l.nummer as laatst_nummer, l.tijd as laatst_tijd, l.status as laatst_status
  from sak.standaardtaak t
  left join lateral (select m.id, m.nummer, m.tijd, m.status from sak.melding m
                     where m.standaardtaak_id = t.id order by m.tijd desc limit 1) l on true
"""


def lijst(con, project) -> list[dict]:
    return [_uit(r) for r in con.execute(
        LIJST + " where t.project_id = %s and t.actief order by lower(t.titel)", (project,)).fetchall()]


class Taak(BaseModel):
    titel: str = Field(min_length=1, max_length=200)
    locatie: str = Field(default="", max_length=200)
    tekst: str = Field(default="", max_length=2000)
    prioriteit: str = "P3"
    elkeMin: int | None = Field(default=None, ge=5, le=1440)
    van: str | None = None
    tot: str | None = None


class NieuweTaak(Taak):
    id: uuid.UUID
    project: uuid.UUID


def _controleer(body: Taak) -> None:
    if not body.titel.strip():
        raise HTTPException(422, {"fout": "Schrijf op wat de taak is."})
    if body.prioriteit not in ("P1", "P2", "P3"):
        raise HTTPException(422, {"fout": "Kies P1, P2 of P3."})
    if (body.van or None) is None and (body.tot or None) is None:
        return
    if not (body.van and body.tot and TIJD.match(body.van) and TIJD.match(body.tot)):
        raise HTTPException(422, {"fout": "Vul van en tot allebei in als UU:MM, of laat ze allebei leeg."})
    if body.van == body.tot:
        raise HTTPException(422, {"fout": "Van en tot zijn gelijk. Laat ze leeg voor de hele dag."})


def _project(con, tid) -> dict:
    r = con.execute("select * from sak.standaardtaak where id = %s and actief for update", (tid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Deze standaardtaak bestaat niet (meer)."})
    return r


@router.get("/api/sak/standaardtaken")
def standaardtaken(project: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return {"taken": lijst(con, project)}


@router.post("/api/sak/standaardtaken")
def nieuw(body: NieuweTaak, g: dict = Depends(sak_gebruiker)):
    _controleer(body)
    binnen(g, body.project)
    with pool().connection() as con:
        if con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        con.execute(
            "insert into sak.standaardtaak (id, project_id, titel, locatie, tekst, prioriteit, elke_min, van, tot, gemaakt_door)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing",
            (body.id, body.project, body.titel.strip(), body.locatie.strip(), body.tekst.strip(), body.prioriteit,
             body.elkeMin, body.van or None, body.tot or None, g["id"]))
        return {"taken": lijst(con, body.project)}


@router.put("/api/sak/standaardtaken/{tid}")
def wijzig(tid: uuid.UUID, body: Taak, g: dict = Depends(sak_gebruiker)):
    _controleer(body)
    with pool().connection() as con:
        t = _project(con, tid)
        # Zonder herhaling kan hij niet blijven herhalen.
        herhalen = t["herhalen"] and body.elkeMin is not None
        con.execute(
            "update sak.standaardtaak set titel = %s, locatie = %s, tekst = %s, prioriteit = %s, elke_min = %s,"
            " van = %s, tot = %s, herhalen = %s, volgende = case when %s then volgende else null end where id = %s",
            (body.titel.strip(), body.locatie.strip(), body.tekst.strip(), body.prioriteit, body.elkeMin,
             body.van or None, body.tot or None, herhalen, herhalen, tid))
        return {"taken": lijst(con, t["project_id"])}


@router.delete("/api/sak/standaardtaken/{tid}")
def weg(tid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """Weghalen = niet meer tonen. De rij blijft: meldingen die eruit kwamen wijzen ernaar."""
    with pool().connection() as con:
        t = _project(con, tid)
        con.execute("update sak.standaardtaak set actief = false, herhalen = false, volgende = null where id = %s", (tid,))
        return {"taken": lijst(con, t["project_id"])}


class Herhalen(BaseModel):
    aan: bool


@router.post("/api/sak/standaardtaken/{tid}/herhalen")
def herhalen(tid: uuid.UUID, body: Herhalen, g: dict = Depends(sak_gebruiker)):
    """Aan: de eerste komt meteen in de lijst (binnen een paar seconden), daarna elke N minuten."""
    with pool().connection() as con:
        t = _project(con, tid)
        if body.aan and t["elke_min"] is None:
            raise HTTPException(422, {"fout": "Stel eerst in hoe vaak hij terugkomt."})
        con.execute("update sak.standaardtaak set herhalen = %s, volgende = case when %s then now() else null end"
                    " where id = %s", (body.aan, body.aan, tid))
        from .auth import _audit
        _audit(con, g["id"], "standaardtaak.herhalen", "", taak=str(tid), titel=t["titel"], aan=body.aan)
        return {"taken": lijst(con, t["project_id"])}


def _in_lijst(con, t: dict, mid: uuid.UUID, door: dict | None) -> bool:
    """Maak de melding. False als dit id al bestond (opnieuw versturen)."""
    og = con.execute("select opdrachtgever_id from ssot.project where id = %s", (t["project_id"],)).fetchone()["opdrachtgever_id"]
    nieuw = con.execute(
        "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
        " type, prioriteit, locatie, tekst, standaardtaak_id)"
        " values (%s, %s, %s, now(), 'medewerker', 'taak', 'club', %s, 'Taak', %s, %s, %s, %s)"
        " on conflict (id) do nothing returning id",
        (mid, og, t["project_id"], door["id"] if door else None, t["prioriteit"], t["locatie"],
         t["titel"] + (f"\n{t['tekst']}" if t["tekst"] else ""), t["id"])).fetchone()
    if not nieuw:
        return False
    details = {"standaardtaak": str(t["id"]), "titel": t["titel"], "vanzelf": door is None}
    if door:
        _log(con, mid, door, "binnengekomen", taak=True, **details)
    else:
        con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, null, 'binnengekomen', %s)",
                    (mid, json.dumps({"taak": True, **details})))
    return True


class Zetten(BaseModel):
    meldingId: uuid.UUID                    # van het toestel: twee keer tikken is één melding
    opdrachtId: uuid.UUID | None = None
    toegewezen: list[uuid.UUID] = Field(default_factory=list, max_length=20)


@router.post("/api/sak/standaardtaken/{tid}/zetten")
def zetten(tid: uuid.UUID, body: Zetten, g: dict = Depends(sak_gebruiker)):
    """In de lijst zetten, en desgewenst meteen uitzetten."""
    with pool().connection() as con:
        t = _project(con, tid)
        _in_lijst(con, t, body.meldingId, g)
    if body.toegewezen:
        from .opdrachten import NieuweOpdracht, uitzetten
        # Dezelfde weg als de meldkamer: controle wie er werkt, aannemen, push.
        return uitzetten(body.meldingId, NieuweOpdracht(id=body.opdrachtId or uuid.uuid4(), titel=t["titel"],
                                                        toegewezen=body.toegewezen), g)
    with pool().connection() as con:
        return _detail(con, body.meldingId)


# ---------------------------------------------------------------- herhalen (server)

def herhaal() -> int:
    """Zet elke herhalende taak die aan de beurt is in de lijst. `skip locked`:
    twee instanties doen het niet allebei. Geeft het aantal nieuwe meldingen."""
    n = 0
    with pool().connection() as con:
        rijen = con.execute("""
            select t.*,
                   (now() at time zone 'Europe/Amsterdam')::time as nu_tijd,
                   exists (select 1 from sak.melding m where m.standaardtaak_id = t.id
                           and m.status in ('Nieuw', 'In behandeling')) as nog_open
            from sak.standaardtaak t
            where t.actief and t.herhalen and t.volgende <= now()
            for update of t skip locked""").fetchall()
        for t in rijen:
            if t["van"] is not None:
                nu, van, tot = t["nu_tijd"], t["van"], t["tot"]
                binnen_tijd = (van <= nu < tot) if van < tot else (nu >= van or nu < tot)   # over middernacht
                if not binnen_tijd:
                    # Buiten de tijden: over een minuut weer kijken (de eerste keer valt dan op "van").
                    con.execute("update sak.standaardtaak set volgende = now() + interval '1 minute' where id = %s", (t["id"],))
                    continue
            if not t["nog_open"]:
                _in_lijst(con, t, uuid.uuid4(), None)
                n += 1
            con.execute("update sak.standaardtaak set volgende = greatest(volgende + make_interval(mins => elke_min),"
                        " now() + interval '1 minute') where id = %s", (t["id"],))
    return n


async def lus(stop: asyncio.Event, elke_s: float = 5.0):
    while not stop.is_set():
        try:
            await asyncio.to_thread(herhaal)
        except Exception as e:   # een fout hier mag de dienst niet stoppen, wel zichtbaar zijn
            print("herhalen mislukt:", repr(e), flush=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=elke_s)
        except asyncio.TimeoutError:
            pass


# ---------------------------------------------------------------- teamleider (app)

@router.get("/api/mobiel/standaardtaken")
def voor_teamleider(g: dict = Depends(personeel_gebruiker)):
    """Snelkeuze bij "+ Taak uitzetten": titel en plek, verder niets."""
    projecten = _teamleider_van(g)
    if not projecten:
        return {"taken": []}
    with pool().connection() as con:
        rijen = con.execute("select id, titel, locatie from sak.standaardtaak where project_id = any(%s) and actief"
                            " order by lower(titel)", (projecten,)).fetchall()
    return {"taken": [{"id": str(r["id"]), "titel": r["titel"], "locatie": r["locatie"]} for r in rijen]}
