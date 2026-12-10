"""Begin en einde van een shift, per medewerker (Boaz, 09-12-2026).

"Er moet een einde shift knop komen zodat je begin en eindtijden hebt die je
gelijk in het beveiligers rapport hebt staan. De tijden moeten niet naar de
klant."

- Begin: vanzelf bij inchecken (projectaccount, QR of dienstcode), of met
  "Begin shift" op de telefoon (vaste medewerkers loggen niet per opdracht in).
  De centralist kan ook een shift starten, voor wie zijn telefoon kwijt is.
- Einde: "Einde shift" op de telefoon, of de centralist. Wie nog een open taak
  heeft, kan niet zelf stoppen: rond hem af of laat de meldkamer hem overnemen.
- Na het einde krijgt iemand geen taken en geen berichten aan "iedereen" meer
  in die opdracht (opdrachten.OP_SHIFT).
- Vergeten af te sluiten en de volgende keer weer ingecheckt: de oude shift
  krijgt GEEN verzonnen eindtijd (CLAUDE.md, regel 5) maar "vergeten", tot de
  centralist hem verbetert. Elke verbetering met reden, oud en nieuw.

Wie ziet het: de medewerker zijn eigen shift, de meldkamer alles, het
beveiligersrapport alles. Het klantrapport en het klantdashboard lezen deze
tabel nergens (test_shift_niet_bij_de_klant).
"""
import json
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .opdrachten import _projecten, personeel_gebruiker
from .meldkamer import sak_gebruiker as beheer_gebruiker   # beheerder en centralist

router = APIRouter()

# Langer dan dit open: bij de volgende start "vergeten" in plaats van doorlopen.
VERGETEN_NA = timedelta(hours=16)


def _iso(t):
    return t.isoformat() if t else None


def _uit(r) -> dict:
    return {"id": str(r["id"]), "projectId": str(r["project_id"]), "gebruikerId": str(r["gebruiker_id"]),
            "naam": r.get("naam"), "begin": _iso(r["begin"]), "beginVia": r["begin_via"],
            "einde": _iso(r["einde"]), "eindeVia": r["einde_via"], "eindeDoor": r.get("einde_naam"),
            "vergeten": r["vergeten"], "correcties": r["correcties"],
            "minuten": round((r["einde"] - r["begin"]).total_seconds() / 60) if r["einde"] else None}


VELDEN = ("select s.*, g.naam, e.naam as einde_naam from sak.shift s join auth.gebruiker g on g.id = s.gebruiker_id"
          " left join auth.gebruiker e on e.id = s.einde_door")


def begin_shift(con, pid, gid, via: str, sid: uuid.UUID | None = None, getikt: datetime | None = None) -> None:
    """Start een shift, tenzij er al een loopt. Idempotent (zelfde id = niets)."""
    if sid and con.execute("select 1 from sak.shift where id = %s", (sid,)).fetchone():
        return
    con.execute("update sak.shift set vergeten = true where project_id = %s and gebruiker_id = %s"
                " and einde is null and not vergeten and begin < now() - %s", (pid, gid, VERGETEN_NA))
    con.execute("insert into sak.shift (id, project_id, gebruiker_id, begin_via, begin) values (%s, %s, %s, %s, %s)"
                " on conflict (project_id, gebruiker_id) where einde is null and not vergeten do nothing",
                (sid or uuid.uuid4(), pid, gid, via, _getikt(con, getikt)))


def open_shift(con, pid, gid):
    return con.execute("select * from sak.shift where project_id = %s and gebruiker_id = %s"
                       " and einde is null and not vergeten", (pid, gid)).fetchone()


def _getikt(con, getikt: datetime | None):
    """Zonder bereik gaat een druk later de deur uit (wachtrij). Dan telt het
    moment van drukken, niet van aankomen; maar nooit in de toekomst en niet
    ouder dan 12 uur (een klok die verkeerd staat)."""
    nu = con.execute("select now() as t").fetchone()["t"]
    if getikt is None or getikt.tzinfo is None or getikt > nu or getikt < nu - timedelta(hours=12):
        return nu
    return getikt


def _beeindig(con, s, g, via: str, ip: str = "", getikt: datetime | None = None) -> None:
    t = _getikt(con, getikt)
    con.execute("update sak.shift set einde = greatest(%s, begin), einde_via = %s, einde_door = %s where id = %s",
                (t, via, g["id"], s["id"]))
    _audit(con, g["id"], "shift.einde", ip, project=str(s["project_id"]), wie=str(s["gebruiker_id"]),
           shift=str(s["id"]), via=via, getikt=t.isoformat())


def shifts_van(con, pid) -> list[dict]:
    return [_uit(r) for r in con.execute(f"{VELDEN} where s.project_id = %s order by s.begin", (pid,)).fetchall()]


# ---------------------------------------------------------------- telefoon

def _mijn_stand(con, g) -> dict:
    uit = []
    for p in g["plekken"]:
        s = open_shift(con, p["project_id"], g["id"])
        laatste = con.execute(f"{VELDEN} where s.project_id = %s and s.gebruiker_id = %s order by s.begin desc limit 1",
                              (p["project_id"], g["id"])).fetchone()
        taken = con.execute(
            "select count(*) as n from sak.opdracht o join sak.melding m on m.id = o.melding_id"
            " where o.project_id = %s and %s = any(o.toegewezen) and o.status not in ('Afgerond', 'Ingetrokken')"
            " and m.status in ('Nieuw', 'In behandeling')", (p["project_id"], g["id"])).fetchone()["n"]
        spullen = con.execute(
            "select m.soort, m.code from sak.uitgifte u join sak.materiaal m on m.id = u.materiaal_id"
            " where u.project_id = %s and u.gebruiker_id = %s and u.ingenomen_op is null order by m.soort, m.code",
            (p["project_id"], g["id"])).fetchall()
        uit.append({"projectId": str(p["project_id"]), "project": p["project"],
                    "open": _uit({**s, "naam": g["naam"]}) if s else None,
                    "laatste": _uit(laatste) if laatste else None,
                    "openTaken": taken, "spullen": [{"soort": x["soort"], "code": x["code"]} for x in spullen]})
    return {"shifts": uit, "serverTijd": con.execute("select now() as t").fetchone()["t"].isoformat()}


@router.get("/api/mobiel/shift")
def mijn_shift(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        return _mijn_stand(con, g)


class Begin(BaseModel):
    id: uuid.UUID
    project: uuid.UUID
    getikt: datetime | None = None


class Einde(BaseModel):
    getikt: datetime | None = None


@router.post("/api/mobiel/shift/begin")
def begin(body: Begin, request: Request, g: dict = Depends(personeel_gebruiker)):
    if body.project not in _projecten(g):
        raise HTTPException(404, {"fout": "Je werkt niet in deze opdracht."})
    with pool().connection() as con:
        begin_shift(con, body.project, g["id"], "app", body.id, body.getikt)
        _audit(con, g["id"], "shift.begin", _ip(request), project=str(body.project), via="app")
        return _mijn_stand(con, g)


@router.post("/api/mobiel/shift/{sid}/einde")
def einde(sid: uuid.UUID, request: Request, body: Einde | None = None, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        s = con.execute("select * from sak.shift where id = %s for update", (sid,)).fetchone()
        if s is None or s["gebruiker_id"] != g["id"]:
            raise HTTPException(404, {"fout": "Deze shift bestaat niet."})
        if s["einde"] is None and not s["vergeten"]:
            taken = con.execute(
                "select count(*) as n from sak.opdracht o join sak.melding m on m.id = o.melding_id"
                " where o.project_id = %s and %s = any(o.toegewezen) and o.status not in ('Afgerond', 'Ingetrokken')"
                " and m.status in ('Nieuw', 'In behandeling')", (s["project_id"], g["id"])).fetchone()["n"]
            if taken:
                raise HTTPException(409, {"fout": "Je hebt nog een open taak. Rond hem af, of vraag de meldkamer hem over te nemen."})
            _beeindig(con, s, g, "app", _ip(request), body.getikt if body else None)
        return _mijn_stand(con, g)


# ---------------------------------------------------------------- meldkamer

@router.get("/api/sak/beheer/{pid}/shifts")
def shifts(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        return {"shifts": shifts_van(con, pid)}


class BeginVoor(BaseModel):
    id: uuid.UUID
    gebruiker: uuid.UUID


@router.post("/api/sak/beheer/{pid}/shifts")
def begin_voor(pid: uuid.UUID, body: BeginVoor, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        if not con.execute("select 1 from sak.personeel where project_id = %s and gebruiker_id = %s",
                           (pid, body.gebruiker)).fetchone():
            raise HTTPException(404, {"fout": "Deze persoon werkt niet in deze opdracht."})
        begin_shift(con, pid, body.gebruiker, "meldkamer", body.id)
        _audit(con, g["id"], "shift.begin", _ip(request), project=str(pid), wie=str(body.gebruiker), via="meldkamer")
        return {"shifts": shifts_van(con, pid)}


@router.post("/api/sak/shifts/{sid}/einde")
def einde_voor(sid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """De meldkamer sluit een shift af (iemand ging weg zonder te drukken).
    Open taken blijven staan: de centralist ziet ze en zet ze zelf om."""
    with pool().connection() as con:
        s = con.execute("select * from sak.shift where id = %s for update", (sid,)).fetchone()
        if s is None:
            raise HTTPException(404, {"fout": "Deze shift bestaat niet."})
        if s["einde"] is None:
            if s["vergeten"]:
                raise HTTPException(409, {"fout": "Deze shift is vergeten af te sluiten. Vul bij Verbeteren de eindtijd in."})
            _beeindig(con, s, g, "meldkamer", _ip(request))
        return {"shifts": shifts_van(con, s["project_id"])}


class Correctie(BaseModel):
    begin: datetime | None = None
    einde: datetime | None = None
    reden: str = Field(min_length=1, max_length=300)


@router.post("/api/sak/shifts/{sid}/correctie")
def correctie(sid: uuid.UUID, body: Correctie, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Een tijd verbeteren, met reden. Het oude staat erbij, voor altijd."""
    reden = body.reden.strip()
    if not reden:
        raise HTTPException(422, {"fout": "Waarom verbeter je deze tijd?"})
    if body.begin is None and body.einde is None:
        raise HTTPException(422, {"fout": "Vul een begin- of eindtijd in."})
    for t in (body.begin, body.einde):
        if t is not None and t.tzinfo is None:
            raise HTTPException(422, {"fout": "Een tijd zonder tijdzone kan ik niet plaatsen."})
    with pool().connection() as con:
        s = con.execute("select * from sak.shift where id = %s for update", (sid,)).fetchone()
        if s is None:
            raise HTTPException(404, {"fout": "Deze shift bestaat niet."})
        nu = con.execute("select now() as t").fetchone()["t"]
        b = body.begin or s["begin"]
        e = body.einde or s["einde"]
        if max(b, e or b) > nu + timedelta(minutes=5):
            raise HTTPException(422, {"fout": "Die tijd ligt in de toekomst."})
        if e is not None and e < b:
            raise HTTPException(422, {"fout": "Het einde ligt vóór het begin."})
        if body.einde is not None and s["einde"] is None and not s["vergeten"]:
            raise HTTPException(409, {"fout": "Deze shift loopt nog. Sluit hem eerst af met Einde shift."})
        nieuw = []
        for veld, oud, waarde in (("begin", s["begin"], body.begin), ("einde", s["einde"], body.einde)):
            if waarde is not None and waarde != oud:
                nieuw.append({"tijd": nu.isoformat(), "door": str(g["id"]), "naam": g["naam"], "veld": veld,
                              "oud": _iso(oud), "nieuw": waarde.isoformat(), "reden": reden})
        if not nieuw:
            return {"shifts": shifts_van(con, s["project_id"])}
        vergeten = s["vergeten"] and e is None
        con.execute("update sak.shift set begin = %s, einde = %s, einde_via = coalesce(einde_via, case when %s::timestamptz"
                    " is not null then 'meldkamer' end), einde_door = coalesce(einde_door, case when %s::timestamptz is not null"
                    " then %s::uuid end), vergeten = %s, correcties = correcties || %s::jsonb where id = %s",
                    (b, e, e, e, g["id"], vergeten, json.dumps(nieuw), sid))
        _audit(con, g["id"], "shift.gecorrigeerd", _ip(request), project=str(s["project_id"]), shift=str(sid),
               wie=str(s["gebruiker_id"]), wijzigingen=nieuw)
        return {"shifts": shifts_van(con, s["project_id"])}


# ---------------------------------------------------------------- urenoverzicht (audit 19)

def uren_van(con, pid) -> list[dict]:
    """Per medewerker: aantal shifts en de gewerkte minuten van AFGESLOTEN shifts.

    Voor het beveiligingsbedrijf (Boaz 10-12-2026: tarief of vast bedrag is hun
    zaak), nooit voor de klant. Een shift die nog loopt of vergeten is, telt
    niet mee in het totaal maar staat er apart bij: geen verzonnen uren
    (CLAUDE.md, regel 5)."""
    rijen = con.execute(
        "select g.id, g.naam, max(p.rol) as rol, count(s.id) as shifts,"
        " count(s.id) filter (where s.einde is not null) as af,"
        " coalesce(sum(extract(epoch from s.einde - s.begin)) filter (where s.einde is not null), 0) as sec,"
        " count(s.id) filter (where s.einde is null and not s.vergeten) as lopend,"
        " count(s.id) filter (where s.einde is null and s.vergeten) as vergeten,"
        " min(s.begin) as eerste, max(s.einde) as laatste"
        " from sak.shift s join auth.gebruiker g on g.id = s.gebruiker_id"
        " left join sak.personeel p on p.gebruiker_id = g.id and p.project_id = s.project_id"
        " where s.project_id = %s group by g.id, g.naam order by g.naam", (pid,)).fetchall()
    return [{"gebruikerId": str(r["id"]), "naam": r["naam"], "rol": r["rol"], "shifts": r["shifts"],
             "afgesloten": r["af"], "minuten": round(float(r["sec"]) / 60), "lopend": r["lopend"],
             "vergeten": r["vergeten"], "eerste": _iso(r["eerste"]), "laatste": _iso(r["laatste"])} for r in rijen]


@router.get("/api/sak/beheer/{pid}/uren")
def uren(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        _audit(con, g["id"], "uren.bekeken", _ip(request), project=str(pid))
        return {"uren": uren_van(con, pid)}


@router.get("/api/sak/beheer/{pid}/uren.csv")
def uren_csv(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    import csv
    import io
    from fastapi import Response
    with pool().connection() as con:
        p = con.execute("select naam from ssot.project where id = %s", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Dit project bestaat niet."})
        rijen = uren_van(con, pid)
        _audit(con, g["id"], "uren.export", _ip(request), project=str(pid))
    uit = io.StringIO()
    w = csv.writer(uit, delimiter=";")
    w.writerow(["naam", "rol", "shifts", "afgesloten", "uren", "minuten", "loopt nog", "vergeten af te sluiten", "eerste begin", "laatste einde"])
    for r in rijen:
        w.writerow([r["naam"], r["rol"] or "", r["shifts"], r["afgesloten"], f"{r['minuten'] / 60:.2f}".replace(".", ","),
                    r["minuten"], r["lopend"], r["vergeten"], r["eerste"] or "", r["laatste"] or ""])
    naam = f"uren-{p['naam'].lower().replace(' ', '-')}.csv"
    return Response("﻿" + uit.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{naam}"'})
