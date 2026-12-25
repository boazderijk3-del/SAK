"""Klant-meekijkers en het klantrapport (Boaz, 08-12-2026).

De opdrachtgever (een vereniging, een discotheek) kijkt mee: alleen lezen, alleen
de eigen opdrachten. Het klantrapport is het beveiligingsrapport ZONDER notities
en persoonsgegevens, met een apart deel over terugkerende knelpunten (geblokkeerde
vluchtwegen, steeds dezelfde plek met letsel) die de klant zelf moet oplossen.

Wat de klant NIET ziet: namen van melders, bezoekers of personeel, telefoonnummers,
notities, foto's, de chat, materiaal, sancties en dossiers. De tekst van een
melding alleen bij een onveilige situatie (dat is wat hij moet oplossen), en dan
geschoond van e-mailadressen en telefoonnummers.

Alles is geteld uit wat vastligt (CLAUDE.md, regel 5): geen score, geen oordeel.
Elke inzage staat in audit.log.
"""
import json
import secrets
import uuid
from collections import defaultdict
from datetime import datetime
from statistics import median

import pyotp
import segno
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .afloop import naam
from .anonimiseren import schoon
from .auth import _audit, _ip, huidige_gebruiker, ph
from .dashboard import _project, dashboard as _dashboard
from . import soorten
from . import vingerafdruk
from .db import pool
from .meldkamer import sak_gebruiker, sak_rol
from .opdrachtgevers import beheerder

router = APIRouter()

ONVEILIG = "Onveilige situatie"
# Interne zaken van het beveiligingsteam: geen voorval voor de klant.
INTERN = ("hulp-sanitair", "hulp-rood", "hulp-oranje", "hulp-groen")


def klant_gebruiker(sak_sessie: str | None = Cookie(default=None)) -> dict:
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    if sak_rol(g) != "klant":
        raise HTTPException(403, {"fout": "Dit deel is voor de opdrachtgever."})
    with pool().connection() as con:
        g["opdrachtgevers"] = [r["opdrachtgever_id"] for r in con.execute(
            "select opdrachtgever_id from sak.klant_toegang where gebruiker_id = %s and ingetrokken is null",
            (g["id"],)).fetchall()]
    if not g["opdrachtgevers"]:
        raise HTTPException(403, {"fout": "Je toegang is ingetrokken. Neem contact op met de beveiliging."})
    return g


def _mag(con, g, pid) -> dict:
    p = _project(con, pid)
    if p["opdrachtgever_id"] not in g["opdrachtgevers"]:
        raise HTTPException(404, {"fout": "Dit project bestaat niet."})
    return p


# ---------------------------------------------------------------- meekijken

@router.get("/api/klant/projecten")
def projecten(g: dict = Depends(klant_gebruiker)):
    with pool().connection() as con:
        rijen = con.execute(
            "select o.id as oid, o.naam as onaam, p.id, p.naam, p.status, p.info from ssot.project p"
            " join ssot.opdrachtgever o on o.id = p.opdrachtgever_id where o.id = any(%s)"
            " order by o.naam, p.status, p.naam", (g["opdrachtgevers"],)).fetchall()
    return {"naam": g["naam"], "projecten": [
        {"id": str(r["id"]), "naam": r["naam"], "opdrachtgever": r["onaam"], "status": r["status"], "info": r["info"] or {}}
        for r in rijen]}


@router.get("/api/klant/dashboard/{pid}")
def dashboard(pid: uuid.UUID, request: Request, g: dict = Depends(klant_gebruiker)):
    """Het dashboard van de meldkamer, zonder tekst, melder of wie wat deed."""
    with pool().connection() as con:
        _mag(con, g, pid)
    d = _dashboard(pid, {**g, "sakRol": "klant"})
    d["laatste"] = [{k: m[k] for k in ("id", "nummer", "tijd", "type", "prioriteit", "locatie", "status", "categorie")}
                    for m in d["laatste"]]
    if d["telling"]:
        d["telling"] = {**d["telling"], "door": None}
    d.pop("plekken", None)
    with pool().connection() as con:
        _audit(con, g["id"], "klant.dashboard", _ip(request), project=str(pid))
    return d


# ---------------------------------------------------------------- het klantrapport

def _minuten(start, eind):
    return round((eind - start).total_seconds() / 60) if start and eind else None


def _eind(r):
    for k in ("opgelost", "afgewezen"):
        if r[k] and r[k].get("tijd"):
            return datetime.fromisoformat(r[k]["tijd"])
    return None


def klantrapport(con, pid) -> dict:
    p = _project(con, pid)
    rijen = con.execute(
        "select m.id, m.nummer, m.tijd, m.type, m.prioriteit, m.locatie, m.tekst, m.status, m.bron, m.soort,"
        " m.categorie, m.kanaal, m.opgelost, m.afgewezen, m.afloop,"
        " (select l.details from sak.melding_log l where l.melding_id = m.id and l.actie = 'overgedragen'"
        "   order by l.tijd desc limit 1) as overdracht,"
        " (select l.tijd from sak.melding_log l where l.melding_id = m.id and l.actie = 'overgedragen'"
        "   order by l.tijd desc limit 1) as overdracht_tijd"
        " from sak.melding m where m.project_id = %s and m.soort <> all(%s) and m.type <> 'Taak'"
        # Samengevoegd (dubbel gemeld) telt niet mee (audit punt 3).
        " and m.hoort_bij is null order by m.tijd", (pid, list(INTERN))).fetchall()
    meldingen = []
    for r in rijen:
        eind = _eind(r)
        medisch = r["type"] == "Onwel" or r["categorie"] == "ehbo" or r["soort"] == "hulp-ehbo"
        meldingen.append({
            "nummer": f"M-{r['nummer']:04d}", "tijd": r["tijd"].isoformat(), "type": r["type"],
            "categorie": soorten.naam(p["categorieen"], r["categorie"]), "prioriteit": r["prioriteit"], "locatie": r["locatie"] or "",
            "status": r["status"], "medisch": medisch, "viaWebsite": r["bron"] == "publiek",
            "kanaal": soorten.KANALEN.get(r["kanaal"] or "", "Niet vastgelegd"),
            "afhandelMinuten": _minuten(r["tijd"], eind),
            # Hoe het afliep, als vaste keuze: geen namen, geen tekst.
            "afloop": naam(r["afloop"]),
            # Alleen bij een onveilige situatie: dat is wat de klant moet oplossen.
            "omschrijving": schoon(r["tekst"]) if r["type"] == ONVEILIG else None,
            "overgedragen": {"aan": (r["overdracht"] or {}).get("aan"), "tijd": r["overdracht_tijd"].isoformat()}
            if r["overdracht_tijd"] else None,
        })

    per_type, per_status, per_cat, per_afloop, per_kanaal = defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int)
    for m in meldingen:
        if m["afloop"]:
            per_afloop[m["afloop"]] += 1
        per_type[m["type"]] += 1
        per_status[m["status"]] += 1
        per_cat[m["categorie"] or "Nog geen soort"] += 1
        per_kanaal[m["kanaal"]] += 1
    duur = [m["afhandelMinuten"] for m in meldingen if m["afhandelMinuten"] is not None]

    # Terugkerend in DIT evenement: dezelfde plek, hetzelfde soort voorval, twee keer of vaker.
    hier = defaultdict(list)
    for m in meldingen:
        if m["locatie"].strip():
            hier[(m["locatie"].strip().lower(), m["type"])].append(m)
    in_evenement = sorted(
        [{"locatie": v[0]["locatie"].strip(), "type": t, "aantal": len(v), "meldingen": [x["nummer"] for x in v],
          "medisch": sum(x["medisch"] for x in v)}
         for (_, t), v in hier.items() if len(v) >= 2], key=lambda x: (-x["aantal"], x["locatie"]))

    # Terugkerend over evenementen heen: dezelfde plek en soort bij twee of meer opdrachten van deze klant.
    over = con.execute(
        "select lower(trim(m.locatie)) as plek, min(trim(m.locatie)) as locatie, m.type,"
        " count(*) as aantal, count(distinct m.project_id) as evenementen,"
        " array_agg(distinct pr.naam order by pr.naam) as namen"
        " from sak.melding m join ssot.project pr on pr.id = m.project_id"
        " where m.opdrachtgever_id = %s and trim(m.locatie) <> '' and m.soort <> all(%s) and m.type <> 'Taak' and m.hoort_bij is null"
        " group by 1, 3 having count(distinct m.project_id) >= 2 order by count(*) desc, 2 limit 30",
        (p["opdrachtgever_id"], list(INTERN))).fetchall()

    onveilig = [m for m in meldingen if m["type"] == ONVEILIG]
    from .dashboard import verloop
    tellingen = verloop(con.execute("select totaal_in, totaal_uit, ingang, tijd from sak.telling where project_id = %s"
                                    " order by tijd, id", (pid,)).fetchall())
    piek = max(tellingen, key=lambda t: t["binnen"], default=None)
    incidenten = con.execute(
        "select coalesce(nullif(sub, ''), 'Nog niet ingedeeld') as sub, count(*) as n from sak.incident"
        " where project_id = %s group by 1 order by 2 desc, 1", (pid,)).fetchall()
    bev = con.execute("select waarden->>'beveiliging' as b from sak.thema where opdrachtgever_id = %s",
                      (p["opdrachtgever_id"],)).fetchone()
    nu = con.execute("select now() as t").fetchone()["t"]
    return {
        "project": {"id": str(p["id"]), "naam": p["naam"], "opdrachtgever": p["onaam"], "info": p["info"] or {},
                    "beveiliging": (bev or {}).get("b")},
        "gemaakt": nu.isoformat(),
        "samenvatting": {
            "meldingen": len(meldingen), "medisch": sum(m["medisch"] for m in meldingen),
            "viaWebsite": sum(m["viaWebsite"] for m in meldingen), "onveilig": len(onveilig),
            "onveiligOvergedragen": sum(1 for m in onveilig if m["overgedragen"]),
            "perType": dict(sorted(per_type.items(), key=lambda x: -x[1])),
            "perCategorie": dict(sorted(per_cat.items(), key=lambda x: -x[1])),
            "perKanaal": dict(sorted(per_kanaal.items(), key=lambda x: -x[1])),
            "perStatus": dict(per_status),
            "perAfloop": dict(sorted(per_afloop.items(), key=lambda x: -x[1])),
            "mediaanAfhandelMinuten": round(median(duur)) if duur else None,
            "incidenten": [{"soort": r["sub"], "aantal": r["n"]} for r in incidenten],
            "piekBinnen": {"aantal": piek["binnen"], "tijd": piek["tijd"].isoformat()} if piek else None,
        },
        "onveilig": onveilig,
        "terugkerend": {
            "inEvenement": in_evenement,
            "overEvenementen": [{"locatie": r["locatie"], "type": r["type"], "aantal": r["aantal"],
                                 "evenementen": r["evenementen"], "namen": r["namen"]} for r in over],
        },
        "meldingen": meldingen,
    }


@router.get("/api/klant/rapport/{pid}")
def rapport_klant(pid: uuid.UUID, request: Request, g: dict = Depends(klant_gebruiker)):
    with pool().connection() as con:
        _mag(con, g, pid)
        r = vingerafdruk.stempel(klantrapport(con, pid), "klantrapport")
        _audit(con, g["id"], "klantrapport.bekeken", _ip(request), project=str(pid), sha256=r["vingerafdruk"]["sha256"])
    return r


@router.get("/api/sak/klantrapport/{pid}")
def rapport_meldkamer(pid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """Dezelfde versie als de klant ziet, om na te lezen voordat hij gaat."""
    with pool().connection() as con:
        r = vingerafdruk.stempel(klantrapport(con, pid), "klantrapport")
        _audit(con, g["id"], "klantrapport.bekeken", _ip(request), project=str(pid), sha256=r["vingerafdruk"]["sha256"])
    return r


# ---------------------------------------------------------------- meekijkers beheren

def _meekijkers(con, oid) -> list[dict]:
    return [{"id": str(r["id"]), "naam": r["naam"], "email": r["email"], "gegeven": r["gegeven"],
             "ingetrokken": r["ingetrokken"], "laatst": r["laatst"].isoformat() if r["laatst"] else None}
            for r in con.execute(
                "select g.id, g.naam, g.email, k.gegeven, k.ingetrokken,"
                " (select max(tijd) from audit.log a where a.gebruiker_id = g.id and a.actie = 'inloggen.gelukt') as laatst"
                " from sak.klant_toegang k join auth.gebruiker g on g.id = k.gebruiker_id"
                " where k.opdrachtgever_id = %s order by k.ingetrokken is not null, g.naam", (oid,)).fetchall()]


@router.get("/api/sak/opdrachtgevers/{oid}/meekijkers")
def lijst(oid: uuid.UUID, g: dict = Depends(beheerder)):
    with pool().connection() as con:
        return {"meekijkers": _meekijkers(con, oid)}


class Meekijker(BaseModel):
    naam: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=3, max_length=200)


@router.post("/api/sak/opdrachtgevers/{oid}/meekijkers")
def toevoegen(oid: uuid.UUID, body: Meekijker, request: Request, g: dict = Depends(beheerder)):
    """Een meekijker voor deze opdrachtgever. Een nieuw account krijgt een
    tijdelijk wachtwoord en een tweestaps-QR, die je één keer ziet."""
    email = body.email.strip()
    if "@" not in email:
        raise HTTPException(422, {"fout": "Dit is geen e-mailadres."})
    wie = {"id": str(g["id"]), "naam": g["naam"]}
    with pool().connection() as con:
        if con.execute("select 1 from ssot.opdrachtgever where id = %s", (oid,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Deze opdrachtgever bestaat niet."})
        bestaand = con.execute("select id, rollen from auth.gebruiker where lower(email) = lower(%s)", (email,)).fetchone()
        nieuw = None
        if bestaand:
            if sak_rol(bestaand) not in (None, "klant"):
                raise HTTPException(409, {"fout": "Dit e-mailadres hoort bij een medewerker. Een meekijker krijgt een eigen account."})
            gid = bestaand["id"]
            con.execute("update auth.gebruiker set rollen = jsonb_set(coalesce(rollen, '{}'), '{sak}', '\"klant\"') where id = %s", (gid,))
        else:
            gid = uuid.uuid4()
            wachtwoord = secrets.token_urlsafe(12)
            geheim = pyotp.random_base32()
            con.execute("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, totp_geheim, rollen)"
                        " values (%s, %s, %s, %s, %s, '{\"sak\": \"klant\"}')",
                        (gid, body.naam.strip(), email, ph.hash(wachtwoord), geheim))
            uri = pyotp.TOTP(geheim).provisioning_uri(name=email, issuer_name="SAK")
            nieuw = {"wachtwoord": wachtwoord, "otpauth": uri, "qr": segno.make(uri, error="m").svg_inline(scale=5, border=2)}
        con.execute("insert into sak.klant_toegang (gebruiker_id, opdrachtgever_id, gegeven)"
                    " values (%s, %s, %s::jsonb || jsonb_build_object('tijd', now()))"
                    " on conflict (gebruiker_id, opdrachtgever_id) do update set ingetrokken = null, gegeven = excluded.gegeven",
                    (gid, oid, json.dumps(wie)))
        _audit(con, g["id"], "klant.toegang", _ip(request), opdrachtgever=str(oid), wie=str(gid), nieuw=bool(nieuw))
        return {"id": str(gid), "nieuw": nieuw, "meekijkers": _meekijkers(con, oid)}


@router.post("/api/sak/opdrachtgevers/{oid}/meekijkers/{gid}/intrekken")
def intrekken(oid: uuid.UUID, gid: uuid.UUID, request: Request, g: dict = Depends(beheerder)):
    """Direct: ook een open sessie stopt."""
    with pool().connection() as con:
        r = con.execute("update sak.klant_toegang set ingetrokken = %s::jsonb || jsonb_build_object('tijd', now())"
                        " where gebruiker_id = %s and opdrachtgever_id = %s and ingetrokken is null returning 1",
                        (json.dumps({"id": str(g["id"]), "naam": g["naam"]}), gid, oid)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze meekijker heeft geen toegang (meer)."})
        con.execute("delete from auth.sessie where gebruiker_id = %s", (gid,))
        # Ook een onthouden apparaat: daarna weer wachtwoord + code (auth.py).
        con.execute("delete from auth.vertrouwd_apparaat where gebruiker_id = %s", (gid,))
        _audit(con, g["id"], "klant.ingetrokken", _ip(request), opdrachtgever=str(oid), wie=str(gid))
        return {"meekijkers": _meekijkers(con, oid)}
