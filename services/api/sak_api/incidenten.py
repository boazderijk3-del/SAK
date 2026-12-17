"""Incidenten, personen, verhalen en dossiers (03-datamodel.md; Boaz, 08-12-2026).

Escalatie: een melding kan een incident worden; wie bij meer dan één incident
betrokken is, heeft een dossier. Een dossier is afgeleid (het aantal
incidenten van een persoon), geen eigen tabel. Alleen een gemarkeerd dossier
houdt zijn gegevens na de bewaartermijn (zie anonimiseren.py).

Wie wat ziet (de API dwingt het af, niet alleen het scherm):
- beheerder en centralist: alles;
- teamleider: incidenten in zijn eigen project(en), maar zonder letsel
  (Boaz, 10-12-2026, audit 16): geen zorgvragers en hun verhalen, geen
  ambulance/vervoerd/ziekenhuis in het rapport, en bij een medisch incident
  geen foto's van het incident zelf;
- EHBO: alleen medische incidenten, en daarin alleen de zorgvragers en hun
  verhalen. Geen daders, geen getuigen, geen logboek.
Elke inzage en elke export staat in het logboek van het incident.

Een verhaal wordt niet aangepast: een correctie is een aanvulling met een
eigen tijd (sak.verhaal is append-only).
"""
import base64
import binascii
import hashlib
import json
import re
import uuid
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import opslag
from .auth import _audit, _ip
from . import vingerafdruk
from .db import pool
from .ruimte import projecten_filter
from .veld import binnen
from .meldkamer import _log as _melding_log, sak_gebruiker
from .opdrachten import _leden, personeel_gebruiker

router = APIRouter()

ROLLEN = ["dader", "slachtoffer", "getuige", "zorgvrager", "melder", "betrokkene"]
ROLNAAM = {"dader": "Dader / verdachte", "slachtoffer": "Slachtoffer", "getuige": "Getuige",
           "zorgvrager": "Zorgvrager", "melder": "Melder", "betrokkene": "Betrokkene"}

# Incidentrapport (03-datamodel.md, Incident.rapport). Ja/nee-velden zijn
# true/false of afwezig (= nog niet ingevuld, niet "nee").
RAPPORT_TEKST = {"opsteller", "aanleiding", "maatregelen", "afloop", "nazorg", "overig",
                 "politieReg", "politieEenheid", "ziekenhuis", "geweldToelichting"}
RAPPORT_JANEE = {"politie", "ambulance", "vervoerd", "camerabeelden", "geweld"}
MEDISCH_RAPPORT = ("ambulance", "vervoerd", "ziekenhuis")
RAPPORT_NODIG = [("opsteller", "Opgesteld door"), ("aanleiding", "Aanleiding"),
                 ("maatregelen", "Genomen maatregelen"), ("afloop", "Afloop")]

INZAGE_VENSTER = "5 minutes"   # één inzageregel per persoon per incident per vijf minuten


@lru_cache
def ontologie() -> dict:
    return json.loads((Path(__file__).parent / "ontologie.json").read_text(encoding="utf-8"))


def _sub(hoofd: str, sub: str) -> dict | None:
    for h in ontologie()["hoofd"]:
        if h["naam"] == hoofd:
            for s in h["sub"]:
                if s["naam"] == sub:
                    return s
    return None


def _check_indeling(hoofd: str, sub: str, reden: str) -> None:
    if not hoofd:
        if sub or reden:
            raise HTTPException(422, {"fout": "Kies eerst een hoofdcategorie."})
        return
    if not any(h["naam"] == hoofd for h in ontologie()["hoofd"]):
        raise HTTPException(422, {"fout": f"Onbekende hoofdcategorie: {hoofd}."})
    if not sub:
        if reden:
            raise HTTPException(422, {"fout": "Kies eerst een subcategorie."})
        return
    s = _sub(hoofd, sub)
    if s is None:
        raise HTTPException(422, {"fout": f"Onbekende subcategorie: {sub}."})
    if reden and reden not in [r[0] for r in s["redenen"]]:
        raise HTTPException(422, {"fout": f"Onbekende reden: {reden}."})


@router.get("/api/sak/ontologie")
def ontologie_ophalen(g: dict = Depends(sak_gebruiker)):
    return {**ontologie(), "rollen": [{"id": r, "naam": ROLNAAM[r]} for r in ROLLEN]}


# ---------------------------------------------------------------- lezen

def _nummer(r) -> str:
    return f"INC-{r['jaar']}-{r['nummer']:04d}"


def _iso(t):
    return t.isoformat() if t else None


def _naam(p) -> str:
    n = f"{p['voornaam']} {p['achternaam']}".strip()
    return n or "Onbekend"


def _persoon_uit(p, aantal: int | None = None) -> dict:
    d = {"id": str(p["id"]), "naam": _naam(p), "voornaam": p["voornaam"], "achternaam": p["achternaam"],
         "geboortedatum": _iso(p["geboortedatum"]), "vereniging": p["vereniging"], "lidnummer": p["lidnummer"],
         "signalement": p["signalement"], "foto": str(p["foto_id"]) if p["foto_id"] else None,
         "fotoMeta": p["foto_meta"], "gemarkeerd": p["gemarkeerd"], "geanonimiseerd": _iso(p["geanonimiseerd"])}
    if aantal is not None:
        d["incidenten"] = aantal
        d["dossier"] = aantal >= 2
    return d


def _aantallen(con, ids) -> dict:
    if not ids:
        return {}
    return {r["persoon_id"]: r["n"] for r in con.execute(
        "select persoon_id, count(*) as n from sak.incident_persoon where persoon_id = any(%s) group by persoon_id",
        (list(ids),)).fetchall()}


def _rij(r) -> dict:
    return {"id": str(r["id"]), "nummer": _nummer(r), "tijd": r["tijd"].isoformat(), "titel": r["titel"],
            "hoofd": r["hoofd"], "sub": r["sub"], "reden": r["reden"], "status": r["status"],
            "medisch": r["medisch"], "projectId": str(r["project_id"]),
            "geanonimiseerd": _iso(r["geanonimiseerd"])}


def _incident_rij(con, iid) -> dict:
    r = con.execute("select * from sak.incident where id = %s", (iid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Dit incident bestaat niet."})
    return r


def _detail(con, iid, zicht: str) -> dict:
    """zicht: 'volledig' (meldkamer), 'teamleider' (zonder letsel) of 'ehbo'."""
    r = _incident_rij(con, iid)
    d = _rij(r)
    ehbo = zicht == "ehbo"
    tl = zicht == "teamleider"
    d["zicht"] = zicht
    d["toedracht"] = "" if ehbo else r["toedracht"]
    rap = r["rapport"] or {}
    d["rapport"] = ({k: rap[k] for k in MEDISCH_RAPPORT if k in rap} if ehbo
                    else {k: v for k, v in rap.items() if k not in MEDISCH_RAPPORT} if tl else rap)
    d["rapportNodig"] = [] if ehbo else [naam for k, naam in RAPPORT_NODIG if not str(rap.get(k) or "").strip()]
    d["fotoIds"] = [] if ehbo or (tl and r["medisch"]) else [str(f) for f in r["foto_ids"]]
    d["meldingen"] = [] if ehbo else [
        {"id": str(m["id"]), "nummer": f"M-{m['nummer']:04d}", "tijd": m["tijd"].isoformat(), "type": m["type"],
         "prioriteit": m["prioriteit"], "locatie": m["locatie"], "status": m["status"]}
        for m in con.execute("select m.id, m.nummer, m.tijd, m.type, m.prioriteit, m.locatie, m.status"
                             " from sak.incident_melding im join sak.melding m on m.id = im.melding_id"
                             " where im.incident_id = %s order by m.tijd", (iid,)).fetchall()]
    personen = con.execute(
        "select p.*, ip.rollen from sak.incident_persoon ip join sak.persoon p on p.id = ip.persoon_id"
        " where ip.incident_id = %s order by ip.tijd", (iid,)).fetchall()
    if ehbo:
        personen = [p for p in personen if "zorgvrager" in p["rollen"]]
    elif tl:   # wie alleen zorgvrager is, ziet de teamleider niet; bij de rest valt die rol weg
        personen = [{**p, "rollen": [x for x in p["rollen"] if x != "zorgvrager"]} for p in personen
                    if set(p["rollen"]) - {"zorgvrager"}]
    n = _aantallen(con, [p["id"] for p in personen])
    d["personen"] = []
    for p in personen:
        pd = _persoon_uit(p, n.get(p["id"], 1))
        pd["rollen"] = ["zorgvrager"] if ehbo else list(p["rollen"])
        if ehbo:   # EHBO: naam en geboortedatum, genoeg om de juiste persoon te helpen
            pd = {k: pd[k] for k in ("id", "naam", "voornaam", "achternaam", "geboortedatum", "rollen", "geanonimiseerd")}
        else:
            from .sancties import sancties_van
            pd["sancties"] = sancties_van(con, p["id"])
        d["personen"].append(pd)
    verhalen = con.execute(
        "select v.*, g.naam as door_naam from sak.verhaal v left join auth.gebruiker g on g.id = v.door"
        " where v.incident_id = %s order by v.tijd, v.id", (iid,)).fetchall()
    if ehbo:
        verhalen = [v for v in verhalen if v["rol"] == "zorgvrager"]
    elif tl:
        verhalen = [v for v in verhalen if v["rol"] != "zorgvrager"]
    d["verhalen"] = [{"id": str(v["id"]), "persoonId": str(v["persoon_id"]) if v["persoon_id"] else None,
                      "rol": v["rol"], "tekst": v["tekst"], "fotoIds": [str(f) for f in v["foto_ids"]],
                      "aanvullingOp": str(v["aanvulling_op"]) if v["aanvulling_op"] else None,
                      "tijd": v["tijd"].isoformat(), "door": v["door_naam"],
                      "geanonimiseerd": _iso(v["geanonimiseerd"])} for v in verhalen]
    d["uitvragen"] = [] if ehbo else uitvragen_bij(con, incident=iid)
    d["log"] = [] if ehbo else [
        {"tijd": l["tijd"].isoformat(), "actie": l["actie"], "door": l["naam"], "details": l["details"]}
        for l in con.execute("select l.tijd, l.actie, l.details, g.naam from sak.incident_log l"
                             " left join auth.gebruiker g on g.id = l.door where l.incident_id = %s"
                             " order by l.tijd, l.id", (iid,)).fetchall()]
    return d


def uitvragen_bij(con, incident=None, melding=None, aan=None) -> list[dict]:
    waar, args = [], []
    if incident:
        waar.append("u.incident_id = %s"); args.append(incident)
    if melding:
        waar.append("u.melding_id = %s"); args.append(melding)
    if aan:
        waar.append("u.aan = %s"); args.append(aan)
    rijen = con.execute(
        "select u.*, a.gezien, a.gedaan, a.afhandeling, a.foto_ids, a.tijd as antwoord_tijd,"
        " ga.naam as aan_naam, gd.naam as door_naam, i.jaar, i.nummer as inummer, m.nummer as mnummer,"
        " m.type as mtype, m.locatie as mlocatie, i.titel as ititel"
        " from sak.uitvraag u left join sak.uitvraag_antwoord a on a.uitvraag_id = u.id"
        " join auth.gebruiker ga on ga.id = u.aan join auth.gebruiker gd on gd.id = u.door"
        " left join sak.incident i on i.id = u.incident_id left join sak.melding m on m.id = u.melding_id"
        " where " + " and ".join(waar) + " order by u.tijd", args).fetchall()
    return [{
        "id": str(u["id"]), "tijd": u["tijd"].isoformat(), "aan": u["aan_naam"], "aanId": str(u["aan"]),
        "door": u["door_naam"], "vraag": u["vraag"],
        "incidentId": str(u["incident_id"]) if u["incident_id"] else None,
        "meldingId": str(u["melding_id"]) if u["melding_id"] else None,
        "over": (f"INC-{u['jaar']}-{u['inummer']:04d} · {u['ititel']}" if u["incident_id"]
                 else f"M-{u['mnummer']:04d} · {u['mtype']}" + (f" · {u['mlocatie']}" if u["mlocatie"] else "")),
        "antwoord": None if u["antwoord_tijd"] is None else {
            "tijd": u["antwoord_tijd"].isoformat(), "gezien": u["gezien"], "gedaan": u["gedaan"],
            "afhandeling": u["afhandeling"], "fotoIds": [str(f) for f in u["foto_ids"]]},
    } for u in rijen]


def _ilog(con, iid, g, actie, **details):
    con.execute("insert into sak.incident_log (incident_id, door, actie, details) values (%s, %s, %s, %s)",
                (iid, g["id"], actie, json.dumps(details, default=str)))


def _notify(con, iid):
    con.execute("select pg_notify('melding', json_build_object('incident', %s::text)::text)", (str(iid),))


def _inzage(con, iid, g, ip, via):
    al = con.execute(f"select 1 from sak.incident_log where incident_id = %s and door = %s and actie = 'ingezien'"
                     f" and tijd > now() - interval '{INZAGE_VENSTER}'", (iid, g["id"])).fetchone()
    if not al:
        _ilog(con, iid, g, "ingezien", via=via)
        _audit(con, g["id"], "incident.ingezien", ip, incident=str(iid), via=via)


@router.get("/api/sak/incidenten")
def incidenten(project: uuid.UUID | None = None, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        rijen = con.execute(
            "select i.*, (select count(*) from sak.incident_persoon ip where ip.incident_id = i.id) as personen,"
            " (select count(*) from sak.uitvraag u where u.incident_id = i.id and not exists"
            "   (select 1 from sak.uitvraag_antwoord a where a.uitvraag_id = u.id)) as open_uitvragen"
            " from sak.incident i where (%s::uuid is null or i.project_id = %s)"
            "   and (%s::uuid[] is null or i.project_id = any(%s)) order by i.tijd desc limit 500",
            (project, project, projecten_filter(g), projecten_filter(g))).fetchall()
    return {"incidenten": [{**_rij(r), "personen": r["personen"], "openUitvragen": r["open_uitvragen"]} for r in rijen]}


@router.get("/api/sak/incidenten/{iid}")
def incident(iid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        d = _detail(con, iid, "volledig")
        _inzage(con, iid, g, _ip(request), "meldkamer")
        return d


# ---------------------------------------------------------------- schrijven

def _foto_bytes(fotos: list[str]) -> list[bytes]:
    uit = []
    for f in fotos:
        try:
            uit.append(base64.b64decode(f.split(",", 1)[-1], validate=True))
        except (binascii.Error, ValueError):
            raise HTTPException(422, {"fout": "Een foto kon niet worden gelezen."})
    return uit


def _bewaar(con, fotos: list[str]) -> list[uuid.UUID]:
    try:
        return [opslag.bewaar(con, b, origineel=opslag.origineel_uit(f)) for f, b in zip(fotos, _foto_bytes(fotos))]
    except ValueError:
        raise HTTPException(422, {"fout": "Een foto kon niet worden gelezen (jpeg, png of webp, tot 3 MB)."})


def _medisch(con, iid) -> None:
    """Medisch = de subcategorie is medisch, er is een zorgvrager, of een gekoppelde melding is medisch."""
    r = _incident_rij(con, iid)
    s = _sub(r["hoofd"], r["sub"])
    m = bool(s and s.get("medisch")) or bool(con.execute(
        "select 1 from sak.incident_persoon where incident_id = %s and 'zorgvrager' = any(rollen)"
        " union all select 1 from sak.incident_melding im join sak.melding m on m.id = im.melding_id"
        " where im.incident_id = %s and (m.type = 'Onwel' or m.categorie = 'ehbo' or m.soort = 'hulp-ehbo')",
        (iid, iid)).fetchone())
    if m != r["medisch"]:
        con.execute("update sak.incident set medisch = %s where id = %s", (m, iid))


class NieuwIncident(BaseModel):
    id: uuid.UUID
    melding: uuid.UUID | None = None
    project: uuid.UUID | None = None
    titel: str = Field(min_length=1, max_length=200)
    hoofd: str = ""
    sub: str = ""
    reden: str = ""
    toedracht: str = Field(default="", max_length=8000)


@router.post("/api/sak/incidenten")
def nieuw_incident(body: NieuwIncident, g: dict = Depends(sak_gebruiker)):
    _check_indeling(body.hoofd, body.sub, body.reden)
    with pool().connection() as con:
        if al := con.execute("select project_id from sak.incident where id = %s", (body.id,)).fetchone():
            binnen(g, al["project_id"])
            return _detail(con, body.id, "volledig")
        if body.melding:
            m = con.execute("select id, project_id, opdrachtgever_id, nummer from sak.melding where id = %s",
                            (body.melding,)).fetchone()
            if m is None:
                raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
            al = con.execute("select i.* from sak.incident_melding im join sak.incident i on i.id = im.incident_id"
                             " where im.melding_id = %s", (body.melding,)).fetchone()
            if al:
                raise HTTPException(409, {"fout": f"Deze melding hoort al bij {_nummer(al)}.", "incident": str(al["id"])})
            pid, oid = m["project_id"], m["opdrachtgever_id"]
        elif body.project:
            p = con.execute("select id, opdrachtgever_id from ssot.project where id = %s", (body.project,)).fetchone()
            if p is None:
                raise HTTPException(404, {"fout": "Dit project bestaat niet."})
            pid, oid = p["id"], p["opdrachtgever_id"]
        else:
            raise HTTPException(422, {"fout": "Kies een melding of een project."})
        binnen(g, pid)
        con.execute("select pg_advisory_xact_lock(hashtext('sak.incident.nummer'))")
        jaar = con.execute("select extract(year from now() at time zone 'Europe/Amsterdam')::int as j").fetchone()["j"]
        nr = con.execute("select coalesce(max(nummer), 0) + 1 as n from sak.incident where jaar = %s", (jaar,)).fetchone()["n"]
        con.execute(
            "insert into sak.incident (id, jaar, nummer, opdrachtgever_id, project_id, titel, hoofd, sub, reden,"
            " toedracht, gemaakt_door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (body.id, jaar, nr, oid, pid, body.titel.strip(), body.hoofd, body.sub, body.reden,
             body.toedracht.strip(), g["id"]))
        nummer = f"INC-{jaar}-{nr:04d}"
        _ilog(con, body.id, g, "aangemaakt", nummer=nummer, melding=str(body.melding) if body.melding else None)
        if body.melding:
            con.execute("insert into sak.incident_melding (incident_id, melding_id, door) values (%s, %s, %s)",
                        (body.id, body.melding, g["id"]))
            _melding_log(con, body.melding, g, "incident", incident=str(body.id), nummer=nummer)
        _medisch(con, body.id)
        _notify(con, body.id)
        return _detail(con, body.id, "volledig")


class IncidentWijzig(BaseModel):
    titel: str | None = Field(default=None, min_length=1, max_length=200)
    hoofd: str | None = None
    sub: str | None = None
    reden: str | None = None
    toedracht: str | None = Field(default=None, max_length=8000)
    status: str | None = None
    rapport: dict | None = None


@router.patch("/api/sak/incidenten/{iid}")
def wijzig_incident(iid: uuid.UUID, body: IncidentWijzig, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = _incident_rij(con, iid)
        if r["geanonimiseerd"]:
            raise HTTPException(409, {"fout": "Dit incident is geanonimiseerd en kan niet meer worden aangepast."})
        nieuw = {k: v for k, v in body.model_dump().items() if v is not None and k != "rapport"}
        if {"hoofd", "sub", "reden"} & nieuw.keys():
            h, s, rd = nieuw.get("hoofd", r["hoofd"]), nieuw.get("sub", r["sub"]), nieuw.get("reden", r["reden"])
            if "hoofd" in nieuw and nieuw["hoofd"] != r["hoofd"]:
                s = nieuw.get("sub", ""); rd = nieuw.get("reden", "")
            elif "sub" in nieuw and nieuw["sub"] != r["sub"]:
                rd = nieuw.get("reden", "")
            _check_indeling(h, s, rd)
            nieuw.update(hoofd=h, sub=s, reden=rd)
        if "status" in nieuw and nieuw["status"] not in ("Lopend", "Afgesloten"):
            raise HTTPException(422, {"fout": "Status is Lopend of Afgesloten."})
        rapport = dict(r["rapport"] or {})
        rap_gewijzigd = []
        if body.rapport is not None:
            for k, v in body.rapport.items():
                if k in RAPPORT_TEKST:
                    if not isinstance(v, str) or len(v) > 4000:
                        raise HTTPException(422, {"fout": f"Rapportveld {k} moet tekst zijn (tot 4000 tekens)."})
                    v = v.strip()
                elif k in RAPPORT_JANEE:
                    if v is not None and not isinstance(v, bool):
                        raise HTTPException(422, {"fout": f"Rapportveld {k} is ja of nee."})
                else:
                    raise HTTPException(422, {"fout": f"Onbekend rapportveld: {k}."})
                if rapport.get(k) != v:
                    rap_gewijzigd.append(k)
                    if v is None:
                        rapport.pop(k, None)
                    else:
                        rapport[k] = v
        if nieuw.get("status") == "Afgesloten" and r["status"] != "Afgesloten":
            mist = [naam for k, naam in RAPPORT_NODIG if not str(rapport.get(k) or "").strip()]
            if mist:
                raise HTTPException(409, {"fout": "Vul eerst het incidentrapport aan: " + ", ".join(mist).lower() + "."})
        velden = [k for k, v in nieuw.items() if r[k] != v]
        if velden:
            con.execute(f"update sak.incident set {', '.join(f'{k} = %s' for k in velden)} where id = %s",
                        [nieuw[k] for k in velden] + [iid])
            _ilog(con, iid, g, "gewijzigd", velden={k: nieuw[k] for k in velden if k != "toedracht"},
                  toedracht="toedracht" in velden)
        if rap_gewijzigd:
            con.execute("update sak.incident set rapport = %s where id = %s", (json.dumps(rapport), iid))
            _ilog(con, iid, g, "rapport", velden=rap_gewijzigd)
        if velden or rap_gewijzigd:
            _medisch(con, iid)
            _notify(con, iid)
        return _detail(con, iid, "volledig")


class Koppel(BaseModel):
    melding: uuid.UUID


@router.post("/api/sak/incidenten/{iid}/meldingen")
def koppel_melding(iid: uuid.UUID, body: Koppel, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = _incident_rij(con, iid)
        m = con.execute("select project_id from sak.melding where id = %s", (body.melding,)).fetchone()
        if m is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        if m["project_id"] != r["project_id"]:
            raise HTTPException(422, {"fout": "Deze melding hoort bij een ander project."})
        al = con.execute("select incident_id from sak.incident_melding where melding_id = %s", (body.melding,)).fetchone()
        if al and al["incident_id"] != iid:
            raise HTTPException(409, {"fout": "Deze melding hoort al bij een ander incident."})
        if not al:
            con.execute("insert into sak.incident_melding (incident_id, melding_id, door) values (%s, %s, %s)",
                        (iid, body.melding, g["id"]))
            _ilog(con, iid, g, "melding.gekoppeld", melding=str(body.melding))
            _melding_log(con, body.melding, g, "incident", incident=str(iid), nummer=_nummer(r))
            _medisch(con, iid)
            _notify(con, iid)
        return _detail(con, iid, "volledig")


# ---------------------------------------------------------------- personen

class PersoonVelden(BaseModel):
    voornaam: str | None = Field(default=None, max_length=100)
    achternaam: str | None = Field(default=None, max_length=100)
    geboortedatum: date | None = None
    vereniging: str | None = Field(default=None, max_length=100)
    lidnummer: str | None = Field(default=None, max_length=50)
    signalement: str | None = Field(default=None, max_length=2000)


class PersoonToevoegen(BaseModel):
    persoon: uuid.UUID | None = None          # bestaande persoon uit het register
    nieuw: PersoonVelden | None = None
    nieuwId: uuid.UUID | None = None
    rollen: list[str] = Field(min_length=1)


def _check_rollen(rollen):
    if not rollen or any(r not in ROLLEN for r in rollen):
        raise HTTPException(422, {"fout": "Kies minstens één rol: " + ", ".join(ROLNAAM[r] for r in ROLLEN) + "."})
    return sorted(set(rollen), key=ROLLEN.index)


@router.post("/api/sak/incidenten/{iid}/personen")
def persoon_toevoegen(iid: uuid.UUID, body: PersoonToevoegen, g: dict = Depends(sak_gebruiker)):
    rollen = _check_rollen(body.rollen)
    with pool().connection() as con:
        r = _incident_rij(con, iid)
        if body.persoon:
            p = con.execute("select * from sak.persoon where id = %s", (body.persoon,)).fetchone()
            if p is None or p["opdrachtgever_id"] != r["opdrachtgever_id"]:
                raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
            pid = p["id"]
        else:
            v = (body.nieuw or PersoonVelden()).model_dump()
            pid = body.nieuwId or uuid.uuid4()
            bestaand = con.execute("select opdrachtgever_id from sak.persoon where id = %s", (pid,)).fetchone()
            if bestaand and bestaand["opdrachtgever_id"] != r["opdrachtgever_id"]:
                raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
            if not bestaand:
                con.execute(
                    "insert into sak.persoon (id, opdrachtgever_id, voornaam, achternaam, geboortedatum, vereniging,"
                    " lidnummer, signalement, gemaakt_door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (pid, r["opdrachtgever_id"], (v["voornaam"] or "").strip(), (v["achternaam"] or "").strip(),
                     v["geboortedatum"], (v["vereniging"] or "").strip(), (v["lidnummer"] or "").strip(),
                     (v["signalement"] or "").strip(), g["id"]))
                _audit(con, g["id"], "persoon.aangemaakt", "", persoon=str(pid), incident=str(iid))
        al = con.execute("select rollen from sak.incident_persoon where incident_id = %s and persoon_id = %s",
                         (iid, pid)).fetchone()
        if al:
            rollen = sorted(set(al["rollen"]) | set(rollen), key=ROLLEN.index)
            con.execute("update sak.incident_persoon set rollen = %s where incident_id = %s and persoon_id = %s",
                        (rollen, iid, pid))
        else:
            con.execute("insert into sak.incident_persoon (incident_id, persoon_id, rollen, door) values (%s, %s, %s, %s)",
                        (iid, pid, rollen, g["id"]))
        _ilog(con, iid, g, "persoon.toegevoegd", persoon=str(pid), rollen=rollen)
        _medisch(con, iid)
        _notify(con, iid)
        return _detail(con, iid, "volledig")


class Rollen(BaseModel):
    rollen: list[str]


@router.put("/api/sak/incidenten/{iid}/personen/{pid}")
def rollen_zetten(iid: uuid.UUID, pid: uuid.UUID, body: Rollen, g: dict = Depends(sak_gebruiker)):
    rollen = _check_rollen(body.rollen)
    with pool().connection() as con:
        _incident_rij(con, iid)
        r = con.execute("update sak.incident_persoon set rollen = %s where incident_id = %s and persoon_id = %s"
                        " returning 1", (rollen, iid, pid)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze persoon hoort niet bij dit incident."})
        _ilog(con, iid, g, "persoon.rollen", persoon=str(pid), rollen=rollen)
        _medisch(con, iid)
        _notify(con, iid)
        return _detail(con, iid, "volledig")


@router.delete("/api/sak/incidenten/{iid}/personen/{pid}")
def ontkoppelen(iid: uuid.UUID, pid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        _incident_rij(con, iid)
        if con.execute("select 1 from sak.verhaal where incident_id = %s and persoon_id = %s", (iid, pid)).fetchone():
            raise HTTPException(409, {"fout": "Over deze persoon staat al een verhaal in dit incident; ontkoppelen kan dan niet meer."})
        if con.execute("delete from sak.incident_persoon where incident_id = %s and persoon_id = %s returning 1",
                       (iid, pid)).fetchone() is None:
            raise HTTPException(404, {"fout": "Deze persoon hoort niet bij dit incident."})
        _ilog(con, iid, g, "persoon.ontkoppeld", persoon=str(pid))
        _medisch(con, iid)
        _notify(con, iid)
        return _detail(con, iid, "volledig")


@router.get("/api/sak/personen")
def personen_zoeken(q: str = "", g: dict = Depends(sak_gebruiker)):
    """Zoek op naam, vereniging of lidnummer. Leeg: de laatst toegevoegde."""
    woorden = [w for w in re.split(r"\s+", q.strip()) if w][:4]
    waar = " and ".join(["(p.voornaam || ' ' || p.achternaam || ' ' || p.vereniging || ' ' || p.lidnummer) ilike %s"] * len(woorden))
    with pool().connection() as con:
        rijen = con.execute(
            "select p.* from sak.persoon p where p.geanonimiseerd is null"
            " and p.opdrachtgever_id in (select id from ssot.opdrachtgever where ruimte_id = %s)"
            + (f" and {waar}" if waar else "")
            + " order by p.gemaakt desc limit 30", [g["ruimte"]] + [f"%{w}%" for w in woorden]).fetchall()
        n = _aantallen(con, [p["id"] for p in rijen])
    return {"personen": [_persoon_uit(p, n.get(p["id"], 0)) for p in rijen]}


@router.get("/api/sak/personen/{pid}")
def dossier(pid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """De persoon met al zijn incidenten: bij twee of meer is het een dossier."""
    with pool().connection() as con:
        p = con.execute("select * from sak.persoon where id = %s", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
        inc = con.execute(
            "select i.*, ip.rollen from sak.incident_persoon ip join sak.incident i on i.id = ip.incident_id"
            " where ip.persoon_id = %s order by i.tijd desc", (pid,)).fetchall()
        _audit(con, g["id"], "persoon.ingezien", _ip(request), persoon=str(pid))
        d = _persoon_uit(p, len(inc))
        d["incidentenLijst"] = [{**_rij(i), "rollen": list(i["rollen"])} for i in inc]
        from .sancties import sancties_van
        d["sancties"] = sancties_van(con, pid)
        return d


@router.patch("/api/sak/personen/{pid}")
def persoon_wijzigen(pid: uuid.UUID, body: PersoonVelden, request: Request, g: dict = Depends(sak_gebruiker)):
    v = {k: (x.strip() if isinstance(x, str) else x) for k, x in body.model_dump(exclude_unset=True).items()}
    with pool().connection() as con:
        p = con.execute("select * from sak.persoon where id = %s", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
        if p["geanonimiseerd"]:
            raise HTTPException(409, {"fout": "Deze persoon is geanonimiseerd."})
        velden = [k for k in v if p[k] != v[k] and not (v[k] is None and k != "geboortedatum")]
        if velden:
            con.execute(f"update sak.persoon set {', '.join(f'{k} = %s' for k in velden)} where id = %s",
                        [v[k] for k in velden] + [pid])
            _audit(con, g["id"], "persoon.gewijzigd", _ip(request), persoon=str(pid), velden=velden)
            for i in con.execute("select incident_id from sak.incident_persoon where persoon_id = %s", (pid,)).fetchall():
                _ilog(con, i["incident_id"], g, "persoon.gewijzigd", persoon=str(pid), velden=velden)
                _notify(con, i["incident_id"])
        n = _aantallen(con, [pid])
        return _persoon_uit(con.execute("select * from sak.persoon where id = %s", (pid,)).fetchone(), n.get(pid, 0))


class PersoonFoto(BaseModel):
    foto: str
    incident: uuid.UUID | None = None


@router.post("/api/sak/personen/{pid}/foto")
def persoon_foto(pid: uuid.UUID, body: PersoonFoto, request: Request, g: dict = Depends(sak_gebruiker)):
    """Foto van de persoon, met metadata als bewijs dat hij er was: wie, wanneer, bij welk incident, en een vingerafdruk."""
    data = _foto_bytes([body.foto])[0]
    with pool().connection() as con:
        p = con.execute("select * from sak.persoon where id = %s", (pid,)).fetchone()
        if p is None or p["geanonimiseerd"]:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
        project = None
        if body.incident:
            i = _incident_rij(con, body.incident)
            project = con.execute("select naam from ssot.project where id = %s", (i["project_id"],)).fetchone()["naam"]
        try:
            fid = opslag.bewaar(con, data, origineel=opslag.origineel_uit(body.foto))
        except ValueError:
            raise HTTPException(422, {"fout": "Een foto kon niet worden gelezen (jpeg, png of webp, tot 3 MB)."})
        meta = {"tijd": datetime.now(timezone.utc).isoformat(), "door": g["naam"], "doorId": str(g["id"]),
                "incident": str(body.incident) if body.incident else None, "project": project,
                "sha256": hashlib.sha256(data).hexdigest(), "ip": _ip(request)}
        con.execute("update sak.persoon set foto_id = %s, foto_meta = %s where id = %s", (fid, json.dumps(meta), pid))
        _audit(con, g["id"], "persoon.foto", _ip(request), persoon=str(pid), sha256=meta["sha256"])
        if body.incident:
            _ilog(con, body.incident, g, "persoon.foto", persoon=str(pid), sha256=meta["sha256"])
            _notify(con, body.incident)
        return {"foto": str(fid), "fotoMeta": meta}


@router.get("/api/sak/personen/{pid}/foto/{fid}")
def persoon_foto_halen(pid: uuid.UUID, fid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        hoort = con.execute("select 1 from sak.persoon where id = %s and foto_id = %s", (pid, fid)).fetchone()
        r = opslag.haal(con, fid, alleen_publiek=False) if hoort else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})


class Markeren(BaseModel):
    gemarkeerd: bool
    reden: str = Field(default="", max_length=500)


@router.post("/api/sak/personen/{pid}/markeren")
def markeren(pid: uuid.UUID, body: Markeren, request: Request, g: dict = Depends(sak_gebruiker)):
    """Een gemarkeerd dossier houdt zijn gegevens na de bewaartermijn (Boaz, 08-12-2026)."""
    if body.gemarkeerd and not body.reden.strip():
        raise HTTPException(422, {"fout": "Schrijf op waarom dit dossier bewaard moet blijven."})
    with pool().connection() as con:
        p = con.execute("select * from sak.persoon where id = %s", (pid,)).fetchone()
        if p is None or p["geanonimiseerd"]:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in het register."})
        m = ({"door": g["naam"], "doorId": str(g["id"]), "tijd": datetime.now(timezone.utc).isoformat(),
              "reden": body.reden.strip()} if body.gemarkeerd else None)
        con.execute("update sak.persoon set gemarkeerd = %s where id = %s", (json.dumps(m) if m else None, pid))
        _audit(con, g["id"], "dossier.gemarkeerd" if m else "dossier.markering_eraf", _ip(request),
               persoon=str(pid), reden=body.reden.strip())
        for i in con.execute("select incident_id from sak.incident_persoon where persoon_id = %s", (pid,)).fetchall():
            _ilog(con, i["incident_id"], g, "dossier.gemarkeerd" if m else "dossier.markering_eraf", persoon=str(pid))
            _notify(con, i["incident_id"])
    return dossier(pid, request, g)


# ---------------------------------------------------------------- verhalen en foto's

class NieuwVerhaal(BaseModel):
    id: uuid.UUID
    persoon: uuid.UUID | None = None
    rol: str | None = None
    tekst: str = Field(min_length=1, max_length=8000)
    fotos: list[str] = Field(default_factory=list, max_length=6)
    aanvullingOp: uuid.UUID | None = None


def _verhaal(con, iid, body: NieuwVerhaal, g, alleen_rol: str | None = None):
    r = _incident_rij(con, iid)
    if r["geanonimiseerd"]:
        raise HTTPException(409, {"fout": "Dit incident is geanonimiseerd."})
    if con.execute("select 1 from sak.verhaal where id = %s", (body.id,)).fetchone():
        return
    if (body.persoon is None) != (body.rol is None):
        raise HTTPException(422, {"fout": "Een verhaal gaat over een persoon in een rol, of over het incident zelf."})
    if alleen_rol and body.rol != alleen_rol:
        raise HTTPException(403, {"fout": f"Je kunt hier alleen een verhaal als {ROLNAAM[alleen_rol].lower()} schrijven."})
    if body.persoon:
        ip = con.execute("select rollen from sak.incident_persoon where incident_id = %s and persoon_id = %s",
                         (iid, body.persoon)).fetchone()
        if ip is None:
            raise HTTPException(404, {"fout": "Deze persoon hoort niet bij dit incident."})
        if body.rol not in ip["rollen"]:
            raise HTTPException(422, {"fout": "Deze persoon heeft die rol niet in dit incident."})
    if body.aanvullingOp:
        o = con.execute("select incident_id, persoon_id, rol from sak.verhaal where id = %s", (body.aanvullingOp,)).fetchone()
        if o is None or o["incident_id"] != iid or o["persoon_id"] != body.persoon or o["rol"] != body.rol:
            raise HTTPException(422, {"fout": "Een aanvulling hoort bij een verhaal over dezelfde persoon en rol."})
    fids = _bewaar(con, body.fotos)
    con.execute("insert into sak.verhaal (id, incident_id, persoon_id, rol, tekst, foto_ids, aanvulling_op, door)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s)",
                (body.id, iid, body.persoon, body.rol, body.tekst.strip(), fids, body.aanvullingOp, g["id"]))
    _ilog(con, iid, g, "verhaal", verhaal=str(body.id), persoon=str(body.persoon) if body.persoon else None,
          rol=body.rol, aanvulling=bool(body.aanvullingOp), fotos=len(fids))
    _notify(con, iid)


@router.post("/api/sak/incidenten/{iid}/verhalen")
def verhaal(iid: uuid.UUID, body: NieuwVerhaal, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        _verhaal(con, iid, body, g)
        return _detail(con, iid, "volledig")


class Fotos(BaseModel):
    fotos: list[str] = Field(min_length=1, max_length=6)


@router.post("/api/sak/incidenten/{iid}/fotos")
def incident_fotos(iid: uuid.UUID, body: Fotos, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = _incident_rij(con, iid)
        if r["geanonimiseerd"]:
            raise HTTPException(409, {"fout": "Dit incident is geanonimiseerd."})
        fids = _bewaar(con, body.fotos)
        con.execute("update sak.incident set foto_ids = foto_ids || %s::uuid[] where id = %s", (fids, iid))
        _ilog(con, iid, g, "fotos", aantal=len(fids))
        _notify(con, iid)
        return _detail(con, iid, "volledig")


def _zichtbare_fotos(d: dict) -> set[str]:
    s = set(d["fotoIds"])
    for v in d["verhalen"]:
        s |= set(v["fotoIds"])
    for u in d["uitvragen"]:
        if u["antwoord"]:
            s |= set(u["antwoord"]["fotoIds"])
    return s


def _foto_antwoord(con, d, fid):
    r = opslag.haal(con, fid, alleen_publiek=False) if str(fid) in _zichtbare_fotos(d) else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})


@router.get("/api/sak/incidenten/{iid}/fotos/{fid}")
def incident_foto(iid: uuid.UUID, fid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return _foto_antwoord(con, _detail(con, iid, "volledig"), fid)


@router.post("/api/sak/incidenten/{iid}/export")
def export(iid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """Vastleggen dat het incidentrapport wordt geëxporteerd: wie, wanneer, welk incident."""
    with pool().connection() as con:
        r = _incident_rij(con, iid)
        _ilog(con, iid, g, "export")
        _audit(con, g["id"], "incident.export", _ip(request), incident=str(iid), nummer=_nummer(r))
        d = _detail(con, iid, "volledig")
        p = con.execute("select p.naam, o.naam as onaam, t.waarden->>'beveiliging' as beveiliging"
                        " from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                        " left join sak.thema t on t.opdrachtgever_id = o.id where p.id = %s", (r["project_id"],)).fetchone()
        d["project"] = {"naam": p["naam"], "opdrachtgever": p["onaam"], "beveiliging": p["beveiliging"]}
        d["geexporteerd"] = {"door": g["naam"], "tijd": datetime.now(timezone.utc).isoformat()}
        from . import hashketen
        k = hashketen.controleer(con, "incident", iid)   # audit 22
        d["keten"] = {x: k[x] for x in ("ok", "lengte", "kop")}
        d = vingerafdruk.stempel(d, "incidentrapport")
        _audit(con, g["id"], "incident.export.vingerafdruk", _ip(request), incident=str(iid), sha256=d["vingerafdruk"]["sha256"])
        return d


# ---------------------------------------------------------------- uitvraag

class NieuweUitvraag(BaseModel):
    incident: uuid.UUID | None = None
    melding: uuid.UUID | None = None
    aan: list[uuid.UUID] = Field(min_length=1, max_length=30)
    vraag: str = Field(default="", max_length=1000)


def _uitvraag(con, body: NieuweUitvraag, g, mag_aan: set | None = None) -> list[dict]:
    if not body.incident and not body.melding:
        raise HTTPException(422, {"fout": "Een verslag hoort bij een melding of een incident."})
    if body.incident:
        r = _incident_rij(con, body.incident)
        project = r["project_id"]
    else:
        m = con.execute("select project_id from sak.melding where id = %s", (body.melding,)).fetchone()
        if m is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        project = m["project_id"]
    binnen(g, project)
    werkt = {r["gebruiker_id"] for r in con.execute(
        "select gebruiker_id from sak.personeel where project_id = %s and actief", (project,)).fetchall()}
    for a in body.aan:
        if a not in werkt:
            raise HTTPException(422, {"fout": "Iemand in je keuze werkt niet (meer) in dit project."})
        if mag_aan is not None and a not in mag_aan:
            raise HTTPException(403, {"fout": "Als teamleider vraag je alleen je eigen groep om een verslag."})
    for a in body.aan:
        uid = uuid.uuid4()
        con.execute("insert into sak.uitvraag (id, project_id, incident_id, melding_id, aan, vraag, door)"
                    " values (%s, %s, %s, %s, %s, %s, %s)",
                    (uid, project, body.incident, body.melding, a, body.vraag.strip(), g["id"]))
        if body.incident:
            _ilog(con, body.incident, g, "uitvraag", uitvraag=str(uid), aan=str(a))
        if body.melding:
            _melding_log(con, body.melding, g, "uitvraag", uitvraag=str(uid), aan=str(a))
    return uitvragen_bij(con, incident=body.incident, melding=None if body.incident else body.melding)


@router.post("/api/sak/uitvragen")
def uitvraag(body: NieuweUitvraag, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return {"uitvragen": _uitvraag(con, body, g)}


@router.get("/api/sak/uitvragen")
def uitvragen(melding: uuid.UUID | None = None, incident: uuid.UUID | None = None, g: dict = Depends(sak_gebruiker)):
    if not melding and not incident:
        raise HTTPException(422, {"fout": "Geef een melding of incident."})
    with pool().connection() as con:
        for tabel, sleutel in (("sak.incident", incident), ("sak.melding", melding)):
            if sleutel:
                r = con.execute(f"select project_id from {tabel} where id = %s", (sleutel,)).fetchone()
                if r is None:
                    raise HTTPException(404, {"fout": "Dit bestaat niet."})
                binnen(g, r["project_id"])
        return {"uitvragen": uitvragen_bij(con, incident=incident, melding=melding)}


@router.get("/api/sak/uitvragen/{uid}/fotos/{fid}")
def uitvraag_foto(uid: uuid.UUID, fid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        hoort = con.execute("select 1 from sak.uitvraag_antwoord where uitvraag_id = %s and %s = any(foto_ids)",
                            (uid, fid)).fetchone()
        r = opslag.haal(con, fid, alleen_publiek=False) if hoort else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})


# ---------------------------------------------------------------- mobiel

def _mobiel_zicht(g, project_id) -> str | None:
    rollen = {p["rol"] for p in g["plekken"] if p["project_id"] == project_id}
    if "Teamleider" in rollen or "Hoofd beveiliging" in rollen:
        return "teamleider"
    if "EHBO" in rollen:
        return "ehbo"
    return None


def _mobiel_rollen(g) -> dict:
    return {p["project_id"]: _mobiel_zicht(g, p["project_id"]) for p in g["plekken"]}


@router.get("/api/mobiel/incidenten")
def mobiel_incidenten(g: dict = Depends(personeel_gebruiker)):
    zicht = {k: v for k, v in _mobiel_rollen(g).items() if v}
    if not zicht:
        raise HTTPException(403, {"fout": "Incidenten zijn voor de teamleider en EHBO."})
    with pool().connection() as con:
        rijen = con.execute(
            "select i.* from sak.incident i where i.project_id = any(%s) and i.geanonimiseerd is null"
            " order by i.tijd desc limit 200", (list(zicht),)).fetchall()
    return {"incidenten": [_rij(r) for r in rijen
                           if zicht[r["project_id"]] == "teamleider" or r["medisch"]]}


def _mobiel_detail(con, iid, g, ip) -> dict:
    r = _incident_rij(con, iid)
    zicht = _mobiel_zicht(g, r["project_id"])
    if zicht is None or (zicht == "ehbo" and not r["medisch"]):
        raise HTTPException(404, {"fout": "Dit incident bestaat niet."})
    d = _detail(con, iid, zicht)
    return d, zicht


@router.get("/api/mobiel/incidenten/{iid}")
def mobiel_incident(iid: uuid.UUID, request: Request, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        d, zicht = _mobiel_detail(con, iid, g, _ip(request))
        _inzage(con, iid, g, _ip(request), zicht)
        return d


@router.post("/api/mobiel/incidenten/{iid}/verhalen")
def mobiel_verhaal(iid: uuid.UUID, body: NieuwVerhaal, request: Request, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        _, zicht = _mobiel_detail(con, iid, g, _ip(request))
        if zicht == "teamleider" and body.rol == "zorgvrager":
            raise HTTPException(403, {"fout": "Het verhaal van een zorgvrager is voor EHBO en de meldkamer."})
        _verhaal(con, iid, body, g, alleen_rol="zorgvrager" if zicht == "ehbo" else None)
        return _detail(con, iid, zicht)


@router.get("/api/mobiel/incidenten/{iid}/fotos/{fid}")
def mobiel_incident_foto(iid: uuid.UUID, fid: uuid.UUID, request: Request, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        d, _ = _mobiel_detail(con, iid, g, _ip(request))
        return _foto_antwoord(con, d, fid)


@router.post("/api/mobiel/uitvragen")
def mobiel_uitvraag(body: NieuweUitvraag, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        if body.incident:
            project = _incident_rij(con, body.incident)["project_id"]
        elif body.melding:
            m = con.execute("select project_id from sak.melding where id = %s", (body.melding,)).fetchone()
            project = m["project_id"] if m else None
        else:
            project = None
        if project is None or not any(p["project_id"] == project and p["rol"] in ("Teamleider", "Hoofd beveiliging") for p in g["plekken"]):
            raise HTTPException(403, {"fout": "Alleen een teamleider of de meldkamer kan om een verslag vragen."})
        return {"uitvragen": _uitvraag(con, body, g, mag_aan=_leden(con, g))}


@router.get("/api/mobiel/uitvragen")
def mijn_uitvragen(g: dict = Depends(personeel_gebruiker)):
    """Mijn uitvragen: alles wat open staat, en wat ik de laatste 12 uur beantwoordde."""
    with pool().connection() as con:
        alle = uitvragen_bij(con, aan=g["id"])
    nu = datetime.now(timezone.utc)
    return {"uitvragen": [u for u in reversed(alle) if u["antwoord"] is None
                          or (nu - datetime.fromisoformat(u["antwoord"]["tijd"])).total_seconds() < 12 * 3600]}


class Antwoord(BaseModel):
    gezien: str = Field(default="", max_length=4000)
    gedaan: str = Field(default="", max_length=4000)
    afhandeling: str = Field(default="", max_length=4000)
    fotos: list[str] = Field(default_factory=list, max_length=6)


@router.post("/api/mobiel/uitvragen/{uid}")
def beantwoorden(uid: uuid.UUID, body: Antwoord, g: dict = Depends(personeel_gebruiker)):
    if not (body.gezien.strip() or body.gedaan.strip() or body.afhandeling.strip()):
        raise HTTPException(422, {"fout": "Schrijf minstens bij één vraag wat je weet."})
    with pool().connection() as con:
        u = con.execute("select * from sak.uitvraag where id = %s", (uid,)).fetchone()
        if u is None or u["aan"] != g["id"]:
            raise HTTPException(404, {"fout": "Deze vraag om een verslag bestaat niet."})
        if con.execute("select 1 from sak.uitvraag_antwoord where uitvraag_id = %s", (uid,)).fetchone():
            raise HTTPException(409, {"fout": "Je verslag is al verstuurd."})
        fids = _bewaar(con, body.fotos)
        con.execute("insert into sak.uitvraag_antwoord (uitvraag_id, gezien, gedaan, afhandeling, foto_ids)"
                    " values (%s, %s, %s, %s, %s)",
                    (uid, body.gezien.strip(), body.gedaan.strip(), body.afhandeling.strip(), fids))
        if u["incident_id"]:
            _ilog(con, u["incident_id"], g, "uitvraag.antwoord", uitvraag=str(uid))
        if u["melding_id"]:
            _melding_log(con, u["melding_id"], g, "uitvraag.antwoord", uitvraag=str(uid))
            con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(u["melding_id"]),))
        return {"uitvragen": [x for x in uitvragen_bij(con, aan=g["id"]) if x["id"] == str(uid)]}
