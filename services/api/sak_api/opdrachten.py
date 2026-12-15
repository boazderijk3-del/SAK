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

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .auth import huidige_gebruiker
from . import omroep, werkplekken
from .db import pool
from . import meldkamer
from .meldkamer import MELDKAMER as MELDKAMER_ROLLEN, _detail, _log, sak_gebruiker, sak_rol
from .veld import HOOFD, LEIDING, LEIDING_SQL

router = APIRouter()

VOLGORDE = ["Uitgezet", "Ontvangen", "Onderweg", "Ter plaatse", "Afgerond"]
# Rollen in een project (Boaz, 2026-12-08). Zie migraties/008_beheer.sql.
ROLLEN = werkplekken.ROLLEN
# Een opdracht die zo staat is klaar voor het personeel: niet meer tonen als werk.
DICHT = ("Afgerond", "Ingetrokken")


# ---------------------------------------------------------------- gedeeld

def _push(wie, titel: str, tekst: str, oid) -> None:
    """Pushmelding naar de telefoons (push.py); nooit blokkerend."""
    from . import push
    push.stuur(wie, titel, tekst, tag=f"opdracht-{oid}", soort="opdracht")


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
        "verzoek": r.get("verzoek"),
    }


def opdrachten_bij(con, melding_id) -> list[dict]:
    rijen = con.execute("select * from sak.opdracht where melding_id = %s order by uitgezet_op", (melding_id,)).fetchall()
    ids = {x for r in rijen for x in [*r["toegewezen"], r["uitgezet_door"], r["doorgezet_naar"]] if x}
    namen = _naam_lijst(con, ids)
    return [_opdracht_uit(r, namen) for r in rijen]


def _zet_status(con, oid: uuid.UUID, nieuw: str, g: dict, via: str) -> dict:
    """Vooruit in VOLGORDE (overslaan mag, terug niet). De eerste stap voorbij
    Uitgezet legt vast wie bevestigde, en hoe. Terug kan alleen de centralist,
    met `_zet_terug`."""
    r = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
    if r["status"] == "Ingetrokken":
        raise HTTPException(409, {"fout": "Deze opdracht is ingetrokken door de centralist."})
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


# Wie zijn shift heeft afgesloten, krijgt in die opdracht geen taken en geen
# berichten aan iedereen meer (shift.py). Wie nooit een shift had (functie niet
# gebruikt), blijft gewoon beschikbaar. `p` = sak.personeel.
OP_SHIFT = ("coalesce((select s.einde is null and not s.vergeten from sak.shift s where s.project_id = p.project_id"
            " and s.gebruiker_id = p.gebruiker_id order by s.begin desc limit 1), true)")


def _team(con, project, groep=None) -> list[dict]:
    """Wie een opdracht kan krijgen. Met `groep`: alleen die groep (voor de teamleider)."""
    # Alleen wie een rol heeft: een aanmelding zonder rol kan nog geen opdracht krijgen.
    rijen = con.execute(
        "select p.gebruiker_id, g.naam, p.rol, coalesce(pos.naam, p.post) as post, p.groep_id, gr.naam as groep, p.roepnaam"
        " from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
        " left join sak.positie pos on pos.id = p.positie_id"
        " left join sak.groep gr on gr.id = p.groep_id and gr.actief"
        " where p.project_id = %s and p.actief and p.rol is not null and g.ingetrokken is null"
        f"   and {OP_SHIFT}"
        "   and (%s::uuid is null or p.groep_id = %s)"
        f" order by p.rol in {LEIDING_SQL} desc, p.rol = 'Hoofd beveiliging' desc, g.naam", (project, groep, groep)).fetchall()
    open_ = con.execute(
        "select id, titel, status, toegewezen, doorgezet_op from sak.opdracht"
        " where project_id = %s and status not in ('Afgerond', 'Ingetrokken') order by uitgezet_op", (project,)).fetchall()
    uit = []
    for r in rijen:
        mijn = [o for o in open_ if r["gebruiker_id"] in o["toegewezen"]]
        if not mijn:
            status, taak = "Vrij", None
        else:
            o = mijn[0]
            status = "Niet bevestigd" if (o["status"] == "Uitgezet" and o["doorgezet_op"]) else o["status"]
            taak = o["titel"]
        wp = werkplekken.van_rol(r["rol"])
        uit.append({"id": str(r["gebruiker_id"]), "naam": r["naam"], "rol": r["rol"], "post": r["post"],
                    "roepnaam": r["roepnaam"], "werkplek": wp["id"] if wp else None,
                    "groepId": str(r["groep_id"]) if r["groep"] else None, "groep": r["groep"],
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
            "select p.gebruiker_id from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
            " where p.project_id = %s and p.actief and p.rol is not null and g.ingetrokken is null"
            " and p.gebruiker_id = any(%s)", (m["project_id"], wie)).fetchall()}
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
            _push(wie, "Nieuwe opdracht", titel, body.id)
            from .whatsapp_taken import na_opdracht
            na_opdracht(con, body.id, m["project_id"], mid, titel, wie, g["id"])
        return _detail(con, mid)


class Status(BaseModel):
    status: str


@router.post("/api/sak/opdrachten/{oid}/status")
def status_meldkamer(oid: uuid.UUID, body: Status, g: dict = Depends(sak_gebruiker)):
    """De centralist zet een status, bv. Ontvangen als het via de portofoon is
    bevestigd. Ook TERUG: de centralist is de waarheid en overrulet alles."""
    with pool().connection() as con:
        r = con.execute("select status from sak.opdracht where id = %s", (oid,)).fetchone()
        if r and body.status in VOLGORDE and r["status"] in VOLGORDE \
                and VOLGORDE.index(body.status) < VOLGORDE.index(r["status"]):
            r = _zet_terug(con, oid, body.status, g)
        else:
            r = _zet_status(con, oid, body.status, g, "meldkamer")
            con.execute("update sak.opdracht set verzoek = null where id = %s", (oid,))
        return _detail(con, r["melding_id"])


def _zet_terug(con, oid, nieuw: str, g: dict) -> dict:
    r = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
    later = VOLGORDE[VOLGORDE.index(nieuw) + 1:]
    # Terug naar Uitgezet is opnieuw uitzetten: de termijn begint opnieuw en
    # niemand heeft hem nog ontvangen.
    opnieuw = nieuw == "Uitgezet"
    con.execute(
        "update sak.opdracht set status = %s, tijden = tijden - %s::text[], verzoek = null,"
        " ontvangen = case when %s then null else ontvangen end,"
        " uitgezet_op = case when %s then now() else uitgezet_op end,"
        " doorgezet_op = case when %s then null else doorgezet_op end,"
        " doorgezet_naar = case when %s then null else doorgezet_naar end"
        " where id = %s", (nieuw, later, opnieuw, opnieuw, opnieuw, opnieuw, oid))
    _log(con, r["melding_id"], g, "opdracht.teruggezet", opdracht=str(oid), titel=r["titel"],
         van=r["status"], naar=nieuw, verzoek=(r["verzoek"] or {}).get("naam"))
    return r


class Toewijzen(BaseModel):
    toegewezen: list[uuid.UUID] = Field(min_length=1, max_length=20)


@router.post("/api/sak/opdrachten/{oid}/toewijzen")
def herverdelen(oid: uuid.UUID, body: Toewijzen, g: dict = Depends(sak_gebruiker)):
    """De centralist geeft een opdracht aan anderen. Hij begint dan opnieuw als Uitgezet."""
    with pool().connection() as con:
        r = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
        if r["status"] in DICHT:
            raise HTTPException(409, {"fout": f"Deze opdracht is al {r['status'].lower()}."})
        wie = list(dict.fromkeys(body.toegewezen))
        geldig = {x["gebruiker_id"] for x in con.execute(
            "select p.gebruiker_id from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
            " where p.project_id = %s and p.actief and p.rol is not null and g.ingetrokken is null"
            " and p.gebruiker_id = any(%s)", (r["project_id"], wie)).fetchall()}
        if len(geldig) != len(wie):
            raise HTTPException(422, {"fout": "Iemand die je koos werkt niet (meer) in dit project."})
        con.execute("update sak.opdracht set toegewezen = %s, status = 'Uitgezet', ontvangen = null, verzoek = null,"
                    " tijden = jsonb_build_object('Uitgezet', now()), uitgezet_op = now(),"
                    " doorgezet_op = null, doorgezet_naar = null where id = %s", (wie, oid))
        namen = _naam_lijst(con, [*wie, *r["toegewezen"]])
        _log(con, r["melding_id"], g, "opdracht.herverdeeld", opdracht=str(oid), titel=r["titel"],
             van=[namen.get(str(w), "onbekend") for w in r["toegewezen"]], aan=[namen[str(w)] for w in wie])
        _push(wie, "Opdracht voor jou", r["titel"], oid)
        return _detail(con, r["melding_id"])


@router.post("/api/sak/opdrachten/{oid}/intrekken")
def intrekken(oid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
        if r["status"] in DICHT:
            raise HTTPException(409, {"fout": f"Deze opdracht is al {r['status'].lower()}."})
        con.execute("update sak.opdracht set status = 'Ingetrokken', verzoek = null,"
                    " tijden = tijden || jsonb_build_object('Ingetrokken', now()) where id = %s", (oid,))
        _log(con, r["melding_id"], g, "opdracht.ingetrokken", opdracht=str(oid), titel=r["titel"], was=r["status"])
        return _detail(con, r["melding_id"])


@router.post("/api/sak/opdrachten/{oid}/verzoek/afwijzen")
def verzoek_afwijzen(oid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
        if r is None or not r["verzoek"]:
            raise HTTPException(404, {"fout": "Er staat geen verzoek open."})
        con.execute("update sak.opdracht set verzoek = null where id = %s", (oid,))
        _log(con, r["melding_id"], g, "opdracht.verzoek_afgewezen", opdracht=str(oid), titel=r["titel"],
             van=r["verzoek"]["naam"], status=r["verzoek"]["status"])
        return _detail(con, r["melding_id"])


# ---------------------------------------------------------------- personeel

def personeel_gebruiker(sak_sessie: str | None = Cookie(default=None)) -> dict:
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    with pool().connection() as con:
        plekken = con.execute(
            "select p.project_id, p.rol, coalesce(pos.naam, p.post) as post, pr.naam as project, p.roepnaam,"
            " gr.id as groep_id, gr.naam as groep from sak.personeel p"
            " join ssot.project pr on pr.id = p.project_id left join sak.positie pos on pos.id = p.positie_id"
            " left join sak.groep gr on gr.id = p.groep_id and gr.actief"
            " where p.gebruiker_id = %s and p.actief order by pr.naam", (g["id"],)).fetchall()
    if not plekken:
        raise HTTPException(403, {"fout": "Je staat in geen enkel project als personeel."})
    g["plekken"] = plekken
    return g


def _projecten(g) -> list:
    return [p["project_id"] for p in g["plekken"]]


def _teamleider_van(g) -> list:
    """Projecten waar hij leiding is: teamleider, of hoofd beveiliging (over alle groepen)."""
    return [p["project_id"] for p in g["plekken"] if p["rol"] in LEIDING]


def groep_van_leiding(p) -> uuid.UUID | None:
    """Over welke groep deze plek gaat: de hoofd beveiliging over het hele evenement (None)."""
    return None if p["rol"] == HOOFD else p["groep_id"]


def _leden(con, g) -> set:
    """Over wie deze teamleider gaat: zijn groep, of (zonder groep) het hele project."""
    leden = set()
    for p in g["plekken"]:
        if p["rol"] in LEIDING:
            leden |= {uuid.UUID(x["id"]) for x in _team(con, p["project_id"], groep_van_leiding(p))}
    return leden


def _als_teamleider(con, g, oid) -> dict:
    """De opdracht hoort bij zijn groep (of is naar hem doorgezet). Anders 403."""
    r = con.execute("select * from sak.opdracht where id = %s", (oid,)).fetchone()
    if r is None or r["project_id"] not in _projecten(g):
        raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
    if r["project_id"] not in _teamleider_van(g):
        raise HTTPException(403, {"fout": "Alleen een teamleider kan dit."})
    if r["doorgezet_naar"] != g["id"] and not (set(r["toegewezen"]) & _leden(con, g)):
        raise HTTPException(403, {"fout": "Deze opdracht hoort niet bij jouw groep."})
    return r


@router.get("/api/mobiel/ik")
def ik(g: dict = Depends(personeel_gebruiker)):
    from . import veld
    veld_rollen = veld.projecten(g["id"])
    with pool().connection() as con:
        uit = []
        for p in g["plekken"]:
            # De teamleider van de eigen groep, anders de eerste van het project.
            tl = con.execute("select g.naam from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
                             f" where p.project_id = %s and p.rol in {LEIDING_SQL} and p.actief"
                             " order by p.groep_id is not distinct from %s desc, p.rol = 'Teamleider' desc, g.naam limit 1",
                             (p["project_id"], p["groep_id"])).fetchone()
            wp = werkplekken.van_rol(p["rol"])
            pad = con.execute("select o.slug as o, pr.slug as p from ssot.project pr join ssot.opdrachtgever o"
                              " on o.id = pr.opdrachtgever_id where pr.id = %s", (p["project_id"],)).fetchone()
            rol_hier = veld_rollen.get(p["project_id"])
            uit.append({"projectId": str(p["project_id"]), "project": p["project"], "rol": p["rol"],
                        "post": p["post"], "groep": p["groep"], "teamleider": tl["naam"] if tl else None,
                        "roepnaam": p["roepnaam"],
                        "werkplek": wp["id"] if wp else None, "rechten": werkplekken.rechten(p["rol"]),
                        # De publieke meldpagina van dit evenement (om aan gasten te laten zien).
                        "meldpagina": f"/{pad['o']}/{pad['p']}" if pad else None,
                        # Meer dan de app (veld.py): meldkamer zijn, of in-/uitchecken en spullen uitgeven.
                        "meldkamer": rol_hier in ("hoofd", "teamleider"),
                        "service": rol_hier in ("hoofd", "service"),
                        "beheer": rol_hier == "hoofd"})
    return {"id": str(g["id"]), "naam": g["naam"], "plekken": uit}


def _mobiel_opdracht(con, r, namen) -> dict:
    d = _opdracht_uit(r, namen)
    # Wat personeel van de melding ziet: geen contact, geen melder (08-…).
    m = con.execute("select nummer, type, prioriteit, locatie, tekst from sak.melding where id = %s",
                    (r["melding_id"],)).fetchone()
    d["melding"] = {"nummer": f"M-{m['nummer']:04d}", "type": m["type"], "prioriteit": m["prioriteit"],
                    "locatie": m["locatie"], "tekst": m["tekst"]}
    d["vanCentralist"] = _van_centralist(con, r)
    return d


def _van_centralist(con, r) -> bool:
    """Uitgezet door beheerder of centralist: dan blijft hij van hen (centralist is waarheid)."""
    rol = con.execute("select rollen->>'sak' as rol from auth.gebruiker where id = %s", (r["uitgezet_door"],)).fetchone()
    return sak_rol({"rollen": {"sak": rol["rol"]}} if rol else {}) in MELDKAMER_ROLLEN


# Is de melding afgesloten (opgelost of afgewezen), dan hoort een opdracht die
# nog openstaat niet meer op het scherm van het personeel: dat zou iemand
# laten lopen voor iets wat al klaar is. In de meldkamer blijft hij zichtbaar.
MELDING_OPEN = "m.status in ('Nieuw', 'In behandeling')"


@router.get("/api/mobiel/opdrachten")
def mijn_opdrachten(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        mijn = con.execute(
            "select o.* from sak.opdracht o join sak.melding m on m.id = o.melding_id"
            " where %s = any(o.toegewezen) and o.status not in ('Afgerond', 'Ingetrokken') and o.project_id = any(%s)"
            f" and {MELDING_OPEN} order by o.uitgezet_op", (g["id"], _projecten(g))).fetchall()
        tl_projecten = _teamleider_van(g)
        leden = list(_leden(con, g)) if tl_projecten else []
        niet_bevestigd = con.execute(
            "select o.* from sak.opdracht o join sak.melding m on m.id = o.melding_id"
            " where o.status = 'Uitgezet' and o.doorgezet_op is not null and o.project_id = any(%s)"
            "   and (o.doorgezet_naar = %s or o.toegewezen && %s::uuid[])"
            f" and {MELDING_OPEN} order by o.uitgezet_op", (tl_projecten, g["id"], leden)).fetchall() if tl_projecten else []
        # Voor de teamleider: wat zijn team nu doet, plus wat het laatste half
        # uur is afgerond. Daar kan hij om terugzetten vragen; doen kan alleen
        # de centralist.
        lopend = con.execute(
            "select o.* from sak.opdracht o join sak.melding m on m.id = o.melding_id"
            " where o.project_id = any(%s) and o.status <> 'Ingetrokken' and o.toegewezen && %s::uuid[]"
            "   and (o.status <> 'Afgerond' or (o.tijden->>'Afgerond')::timestamptz > now() - interval '30 minutes')"
            f"  and {MELDING_OPEN} order by o.uitgezet_op desc", (tl_projecten, leden)).fetchall() if tl_projecten else []
        ids = {x for r in [*mijn, *niet_bevestigd, *lopend] for x in [*r["toegewezen"], r["uitgezet_door"], r["doorgezet_naar"]] if x}
        namen = _naam_lijst(con, ids)
        team = [lid for p in g["plekken"] if p["rol"] in LEIDING for lid in _team(con, p["project_id"], groep_van_leiding(p))]
        return {
            "opdrachten": [_mobiel_opdracht(con, r, namen) for r in mijn],
            "nietBevestigd": [_mobiel_opdracht(con, r, namen) for r in niet_bevestigd],
            "teamOpdrachten": [_mobiel_opdracht(con, r, namen) for r in lopend] if tl_projecten else None,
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
        _als_teamleider(con, g, oid)
        _zet_status(con, oid, "Ontvangen", g, "portofoon (teamleider)")
    return mijn_opdrachten(g)


@router.post("/api/mobiel/opdrachten/{oid}/overnemen")
def overnemen(oid: uuid.UUID, g: dict = Depends(personeel_gebruiker)):
    """Teamleider: voegt zichzelf toe en zet hem op Ontvangen."""
    with pool().connection() as con:
        _als_teamleider(con, g, oid)
        con.execute("update sak.opdracht set toegewezen = array_append(toegewezen, %s)"
                    " where id = %s and not (%s = any(toegewezen))", (g["id"], oid, g["id"]))
        _zet_status(con, oid, "Ontvangen", g, "overgenomen door teamleider")
    return mijn_opdrachten(g)


class Verzoek(BaseModel):
    status: str
    reden: str = Field(default="", max_length=500)


@router.post("/api/mobiel/opdrachten/{oid}/terugzetverzoek")
def terugzetverzoek(oid: uuid.UUID, body: Verzoek, g: dict = Depends(personeel_gebruiker)):
    """Teamleider: vraag de centralist om een opdracht terug te zetten. Zelf
    terugzetten kan hij niet (Boaz, 2026-12-08: alleen de centralist)."""
    with pool().connection() as con:
        _eigen(con, oid, g)
        if not _teamleider_van(g):
            raise HTTPException(403, {"fout": "Alleen een teamleider kan om terugzetten vragen."})
        _als_teamleider(con, g, oid)
        o = con.execute("select * from sak.opdracht where id = %s for update", (oid,)).fetchone()
        if o["status"] not in VOLGORDE or body.status not in VOLGORDE \
                or VOLGORDE.index(body.status) >= VOLGORDE.index(o["status"]):
            raise HTTPException(422, {"fout": "Kies een status die vóór de huidige ligt."})
        verzoek = {"id": str(g["id"]), "naam": g["naam"], "status": body.status, "reden": body.reden.strip()}
        con.execute("update sak.opdracht set verzoek = %s::jsonb || jsonb_build_object('tijd', now()) where id = %s",
                    (json.dumps(verzoek), oid))
        _log(con, o["melding_id"], g, "opdracht.terugzetverzoek", opdracht=str(oid), titel=o["titel"],
             van=o["status"], naar=body.status, reden=verzoek["reden"])
    return mijn_opdrachten(g)


class Taak(BaseModel):
    id: uuid.UUID            # van de opdracht; het toestel maakt hem (opnieuw versturen = dezelfde)
    meldingId: uuid.UUID
    titel: str = Field(min_length=1, max_length=200)
    locatie: str = Field(default="", max_length=200)
    toegewezen: list[uuid.UUID] = Field(min_length=1, max_length=20)
    # Gekozen uit de standaardtaken (herkomst, regel 3).
    standaardtaakId: uuid.UUID | None = None


def _binnen_groep(con, g, project, wie: list) -> None:
    leden = {uuid.UUID(x["id"]) for p in g["plekken"] if p["rol"] in LEIDING and p["project_id"] == project
             for x in _team(con, project, groep_van_leiding(p))}
    if not set(wie) <= leden:
        raise HTTPException(422, {"fout": "Je kunt alleen uitzetten naar mensen in je eigen groep."})


@router.post("/api/mobiel/taken")
def taak_uitzetten(body: Taak, g: dict = Depends(personeel_gebruiker)):
    """Teamleider: een taak voor zijn groep (Boaz, 2026-12-08). Wordt een melding
    van een medewerker, soort Taak (grijs in de meldkamer), meteen in behandeling
    bij hem; de meldkamer ziet hem dus ook."""
    titel = body.titel.strip()
    if not titel:
        raise HTTPException(422, {"fout": "Schrijf op wat de taak is."})
    projecten = _teamleider_van(g)
    if not projecten:
        raise HTTPException(403, {"fout": "Alleen een teamleider kan taken uitzetten."})
    project = projecten[0]
    wie = list(dict.fromkeys(body.toegewezen))
    with pool().connection() as con:
        _binnen_groep(con, g, project, wie)
        og = con.execute("select opdrachtgever_id from ssot.project where id = %s", (project,)).fetchone()["opdrachtgever_id"]
        nieuw = con.execute(
            "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
            " type, prioriteit, locatie, tekst, status, in_behandeling, kanaal, standaardtaak_id)"
            " values (%s, %s, %s, now(), 'medewerker', 'taak', 'club', %s, 'Taak', 'P3', %s, %s, 'In behandeling',"
            "         jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now()), 'app',"
            "         (select id from sak.standaardtaak where id = %s and project_id = %s))"
            " on conflict (id) do nothing returning id",
            (body.meldingId, og, project, g["id"], body.locatie.strip(), titel, str(g["id"]), g["naam"],
             body.standaardtaakId, project)).fetchone()
        if nieuw:
            _log(con, body.meldingId, g, "binnengekomen", taak=True)
            _log(con, body.meldingId, g, "in_behandeling")
        o = con.execute(
            "insert into sak.opdracht (id, melding_id, project_id, titel, toegewezen, tijden, uitgezet_door)"
            " values (%s, %s, %s, %s, %s, jsonb_build_object('Uitgezet', now()), %s)"
            " on conflict (id) do nothing returning id",
            (body.id, body.meldingId, project, titel, wie, g["id"])).fetchone()
        if o:
            namen = _naam_lijst(con, wie)
            _log(con, body.meldingId, g, "opdracht.uitgezet", opdracht=str(body.id), titel=titel,
                 aan=[namen[str(w)] for w in wie])
            _push(wie, f"Taak van {g['naam']}", titel, body.id)
            from .whatsapp_taken import na_opdracht
            na_opdracht(con, body.id, project, body.meldingId, titel, wie, g["id"])
    return mijn_opdrachten(g)


@router.post("/api/mobiel/opdrachten/{oid}/herverdelen")
def herverdelen_teamleider(oid: uuid.UUID, body: Toewijzen, g: dict = Depends(personeel_gebruiker)):
    """Teamleider: binnen zijn groep herverdelen. Niet wat de centralist uitzette:
    de centralist is de waarheid en overrulet alles."""
    with pool().connection() as con:
        r = _als_teamleider(con, g, oid)
        if _van_centralist(con, r):
            raise HTTPException(403, {"fout": "Deze opdracht komt van de centralist. Vraag de centralist om te herverdelen."})
        if r["status"] in DICHT:
            raise HTTPException(409, {"fout": f"Deze opdracht is al {r['status'].lower()}."})
        wie = list(dict.fromkeys(body.toegewezen))
        _binnen_groep(con, g, r["project_id"], wie)
        con.execute("update sak.opdracht set toegewezen = %s, status = 'Uitgezet', ontvangen = null, verzoek = null,"
                    " tijden = jsonb_build_object('Uitgezet', now()), uitgezet_op = now(),"
                    " doorgezet_op = null, doorgezet_naar = null where id = %s", (wie, oid))
        namen = _naam_lijst(con, [*wie, *r["toegewezen"]])
        _log(con, r["melding_id"], g, "opdracht.herverdeeld", opdracht=str(oid), titel=r["titel"],
             van=[namen.get(str(w), "onbekend") for w in r["toegewezen"]], aan=[namen[str(w)] for w in wie])
        _push(wie, "Opdracht voor jou", r["titel"], oid)
    return mijn_opdrachten(g)


def voor_telefoon(ik: str, plekken: list, kanaal: str, payload: str) -> bool:
    """Is dit seintje voor deze telefoon? Bij twijfel: ja. Een seintje te veel
    kost één ophaalactie; een seintje te weinig is een gemiste opdracht."""
    try:
        d = json.loads(payload)
    except ValueError:
        return True
    if not isinstance(d, dict):
        return True
    projecten = {str(p["project_id"]) for p in plekken}
    groepen = {str(p["groep_id"]) for p in plekken if p.get("groep_id")}
    tl = {str(p["project_id"]) for p in plekken if p.get("rol") in LEIDING}
    project = d.get("project")
    if project is not None and project not in projecten:
        return False
    if kanaal == "bericht":
        if "aan" not in d:
            return True
        aan = d["aan"]
        # werkplek: het seintje draagt de werkplek niet; bij twijfel ja.
        return (aan in ("iedereen", "samen", "werkplek") or d.get("van") == ik
                or (aan == "persoon" and d.get("aan_id") == ik)
                or (aan == "groep" and d.get("aan_id") in groepen))
    if "hulp" in d:
        # Extern (werkplekken.py, `alarmen`) ziet elke noodknop; dit seintje zegt niet welke knop: bij twijfel ja.
        alarm = {str(p["project_id"]) for p in plekken if p.get("rol") and werkplekken.mag(p, "alarmen")}
        return "door" not in d or d["door"] == ik or project in tl or project in alarm
    if "materiaal" in d:
        return "aan" not in d or d["aan"] is None or d["aan"] == ik
    if "toegewezen" in d and "project" in d:
        betrokken = [*(d.get("toegewezen") or []), *(d.get("was") or []), d.get("doorgezet_naar")]
        return ik in betrokken or project in tl
    return True


@router.get("/api/mobiel/stroom")
async def stroom(request: Request, g: dict = Depends(personeel_gebruiker),
                 sak_sessie: str | None = Cookie(default=None)):
    """Een seintje bij elke opdrachtwijziging; het toestel haalt zelf op wat het
    mag zien. De stroom draagt alleen ids, dus er lekt niets naar andere projecten."""

    ik = {"plekken": g["plekken"]}

    async def ingetrokken():
        # Ingetrokken? Dan stopt de stroom bij de volgende hartslag,
        # niet pas als het toestel zelf ophangt.
        # Rol, groep of project kan in de dienst veranderen: elke hartslag opnieuw.
        try:
            ik["plekken"] = (await asyncio.to_thread(personeel_gebruiker, sak_sessie))["plekken"]
        except HTTPException as e:
            if e.status_code == 401:
                return "event: uitgelogd\ndata: {}\n\n"
            ik["plekken"] = []
        return None

    gebeurtenissen = lambda: omroep.stroom(request, ("opdracht", "bericht"), meldkamer.HARTSLAG, ingetrokken,
                                           lambda k, p: voor_telefoon(str(g["id"]), ik["plekken"], k, p))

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
                where p.project_id = o.project_id and p.rol in ('Teamleider', 'Hoofd beveiliging') and p.actief and g.ingetrokken is null
                  and not (p.gebruiker_id = any(o.toegewezen))
                -- Eerst de teamleider van de groep van wie hem kreeg (09_groepen).
                order by p.groep_id is not null and p.groep_id in (
                    select q.groep_id from sak.personeel q
                    where q.project_id = o.project_id and q.gebruiker_id = any(o.toegewezen)) desc,
                  -- De hoofd beveiliging pas als er geen teamleider is.
                  p.rol = 'Teamleider' desc, g.naam limit 1)
            from te_laat where o.id = te_laat.id
            returning o.id, o.melding_id, o.titel, o.doorgezet_naar""").fetchall()
        for r in rijen:
            naam = None
            if r["doorgezet_naar"]:
                naam = con.execute("select naam from auth.gebruiker where id = %s", (r["doorgezet_naar"],)).fetchone()["naam"]
            con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, null, %s, %s)",
                        (r["melding_id"], "opdracht.doorgezet",
                         json.dumps({"opdracht": str(r["id"]), "titel": r["titel"], "teamleider": naam})))
            if r["doorgezet_naar"]:
                _push([r["doorgezet_naar"]], "Niet bevestigd: naar jou doorgezet", r["titel"], r["id"])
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
