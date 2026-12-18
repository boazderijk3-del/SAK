"""De publieke meldpagina: zonder login (docs/handoff/sak/09-publieke-meldpagina.md).

Alles wat hier binnenkomt is onbetrouwbaar. Type en prioriteit komen daarom uit
de tabel HIERONDER, niet uit wat de pagina meestuurt: anders kan iedereen een
P1 maken van wat hij wil.
"""
import base64
import binascii
import hashlib
import re
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import opslag
from .db import pool

router = APIRouter(prefix="/api/publiek")

# sleutel (sub) -> (titel, type in de meldkamer, prio). Volgorde en teksten uit 09-…
SOORTEN = {
    "Lastiggevallen": ("Lastiggevallen of ongewenst aangeraakt", "Overlast", "P1"),
    "Nageroepen of gevolgd": ("Nageroepen of gevolgd", "Overlast", "P2"),
    "Iets in een drankje": ("Iets in een drankje", "Verdachte situatie", "P1"),
    "Ruzie of agressie": ("Ruzie of agressie", "Vechtpartij", "P1"),
    "Onwel": ("Iemand is onwel", "Onwel", "P1"),
    "Onveilige situatie": ("Onveilige situatie", "Onveilige situatie", "P2"),
    "Overlast in de buurt": ("Overlast in de buurt", "Overlast", "P3"),
    "Iets anders": ("Iets anders", "Overig", "P3"),
}

# Rate limit: 5 per 10 minuten per afzender (09-…, Regels). Alleen in het
# geheugen en alleen een hash: een anonieme melder laat geen IP achter in de
# database. Met meer dan één API-proces hoort dit naar gedeelde opslag.
_VENSTER = 600
_MAX = 5
_tellers: dict[str, list[float]] = {}
_slot = threading.Lock()


def _te_vaak(sleutel: str) -> bool:
    nu = time.monotonic()
    with _slot:
        lijst = [t for t in _tellers.get(sleutel, []) if nu - t < _VENSTER]
        if len(lijst) >= _MAX:
            _tellers[sleutel] = lijst
            return True
        lijst.append(nu)
        _tellers[sleutel] = lijst
        if len(_tellers) > 10000:  # niet onbeperkt groeien
            for k in [k for k, v in _tellers.items() if not v or nu - v[-1] > _VENSTER]:
                del _tellers[k]
        return False


def _afzender(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    ip = fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")
    return hashlib.sha256(("sak-rl:" + ip).encode()).hexdigest()[:24]


def _project(con, org: str, proj: str):
    return con.execute(
        "select p.id as project_id, p.naam as project_naam, o.id as opdrachtgever_id, o.naam as opdrachtgever_naam,"
        "       t.waarden, t.logo_id, t.sfeerfoto_id"
        " from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
        " left join sak.thema t on t.opdrachtgever_id = o.id"
        " where o.slug = %s and p.slug = %s and p.status = 'Actief'", (org, proj)).fetchone()


def project_bestaat(org: str, proj: str) -> bool:
    with pool().connection() as con:
        return _project(con, org, proj) is not None


@router.get("/media/{mid}")
def media(mid: uuid.UUID):
    with pool().connection() as con:
        r = opslag.haal(con, mid, alleen_publiek=True)
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "public, max-age=86400"})


# Na /media/{mid}: anders vangt deze route "media/<id>" als opdrachtgever/project.
@router.get("/{org}/{proj}")
def pagina(org: str, proj: str):
    with pool().connection() as con:
        p = _project(con, org, proj)
    if p is None:
        raise HTTPException(404, {"fout": "Deze meldpagina bestaat niet."})
    if p["waarden"] is None:
        raise HTTPException(503, {"fout": "Deze meldpagina is nog niet ingericht."})
    # Alleen wat de pagina nodig heeft. Geen ids van interne records.
    return {
        "project": p["project_naam"],
        "opdrachtgever": p["opdrachtgever_naam"],
        "thema": p["waarden"],
        "logo": f"/api/publiek/media/{p['logo_id']}" if p["logo_id"] else None,
        "sfeerfoto": f"/api/publiek/media/{p['sfeerfoto_id']}" if p["sfeerfoto_id"] else None,
        # Toont het thema een deel van de soorten, dan alleen die, in die volgorde.
        "soorten": [{"sub": k, "titel": SOORTEN[k][0]} for k in (p["waarden"].get("soorten") or SOORTEN)],
    }


class Geo(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class Contact(BaseModel):
    anon: bool
    naam: str = Field(default="", max_length=80)
    telefoon: str = Field(default="", max_length=30)


class NieuweMelding(BaseModel):
    id: uuid.UUID
    sub: str
    plaats: str
    locatie: str = Field(default="", max_length=200)
    geo: Geo | None = None
    wanneer: str = "nu"                      # nu | vannacht | anders
    datum: str = ""                          # JJJJ-MM-DD bij "anders"
    tekst: str = Field(default="", max_length=4000)
    fotos: list[str] = Field(default_factory=list, max_length=6)  # base64 (jpeg)
    contact: Contact


TELEFOON = re.compile(r"^\+?[0-9][0-9 \-]{8,16}$")


def _voorval(m: NieuweMelding) -> datetime:
    nu = datetime.now(timezone.utc)
    if m.plaats != "onderweg" or m.wanneer == "nu":
        return nu
    if m.wanneer == "vannacht":
        return nu - timedelta(minutes=90)        # zoals het prototype
    try:
        d = datetime.strptime(m.datum, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(422, {"fout": "Vul nog in: de datum."})
    # 23:30 Nederlandse tijd op die dag, zoals het prototype.
    from zoneinfo import ZoneInfo
    t = d.replace(hour=23, minute=30, tzinfo=ZoneInfo("Europe/Amsterdam"))
    if t > nu + timedelta(days=1):
        raise HTTPException(422, {"fout": "Die datum ligt in de toekomst."})
    return t


def _soort_publiek(con, oid, sub: str) -> str:
    from .soorten import voor_publiek
    r = con.execute("select categorieen from sak.instelling where opdrachtgever_id = %s", (oid,)).fetchone()
    return voor_publiek((r or {}).get("categorieen") or [], sub)


@router.post("/{org}/{proj}/melding")
def melden(org: str, proj: str, m: NieuweMelding, request: Request):
    if m.sub not in SOORTEN or m.plaats not in ("club", "onderweg") or m.wanneer not in ("nu", "vannacht", "anders"):
        raise HTTPException(422, {"fout": "Vul nog in: wat er is gebeurd."})
    titel, type_, prio = SOORTEN[m.sub]
    # Verplichte velden (09-…): dezelfde regels als op de pagina, nog een keer
    # hier, want de pagina is niet de enige die kan posten.
    mist = []
    if m.plaats == "onderweg" and m.geo is None and not m.locatie.strip():
        mist.append("waar het was")
    if not (m.tekst.strip() or m.fotos):
        mist.append("wat je zag (of een foto)")
    if not m.contact.anon and not TELEFOON.match(m.contact.telefoon.strip()):
        mist.append("je 06-nummer")
    if mist:
        raise HTTPException(422, {"fout": "Vul nog in: " + ", ".join(mist) + "."})
    voorval = _voorval(m)

    fotos: list[bytes] = []
    for f in m.fotos:
        try:
            fotos.append(base64.b64decode(f.split(",", 1)[-1], validate=True))
        except (binascii.Error, ValueError):
            raise HTTPException(422, {"fout": "Een foto kon niet worden gelezen."})

    with pool().connection() as con:
        p = _project(con, org, proj)
        if p is None:
            raise HTTPException(404, {"fout": "Deze meldpagina bestaat niet."})
        # Opnieuw versturen van dezelfde melding: geef het bestaande nummer
        # terug, zonder te tellen voor de rate limit.
        al = con.execute("select nummer from sak.melding where id = %s", (m.id,)).fetchone()
        if al:
            # Het eerste antwoord kwam niet aan (anders stuurde de pagina niet opnieuw):
            # een nieuwe sleutel voor het gesprek. Alleen dit toestel kent het id van de melding.
            from .gesprek import nieuwe_sleutel
            gesprek = nieuwe_sleutel(con, m.id)
            return {"nummer": f"M-{al['nummer']:04d}", **({"gesprek": gesprek} if gesprek else {})}
        if _te_vaak(_afzender(request)):
            raise HTTPException(429, {"fout": "Je hebt net al een paar meldingen gedaan. Probeer het over een paar minuten opnieuw, of loop naar de beveiliging."})
        try:
            foto_ids = [opslag.bewaar(con, f) for f in fotos]
        except ValueError:
            raise HTTPException(422, {"fout": "Een foto kon niet worden gelezen."})
        contact = ({"anon": True} if m.contact.anon else
                   {"anon": False, "naam": m.contact.naam.strip(), "telefoon": m.contact.telefoon.strip()})
        loc = m.locatie.strip()
        if m.plaats == "onderweg":
            # "Onderweg" botste met de opdrachtstatus Onderweg (Boaz 09-12-2026).
            loc = "Op straat: " + (loc or ("zie kaart" if m.geo else ""))
        import json
        r = con.execute(
            "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats,"
            " geo_lat, geo_lng, type, prioriteit, locatie, tekst, foto_ids, contact, verifieerbaar, categorie, kanaal)"
            " values (%s, %s, %s, %s, 'publiek', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'website')"
            " on conflict (id) do nothing returning nummer",
            (m.id, p["opdrachtgever_id"], p["project_id"], voorval, m.sub, m.plaats,
             m.geo.lat if (m.geo and m.plaats == "onderweg") else None,
             m.geo.lng if (m.geo and m.plaats == "onderweg") else None,
             type_, prio, loc, f"[{titel}] " + (m.tekst.strip() or "(alleen foto)"),
             foto_ids, json.dumps(contact), not m.contact.anon,
             # Soort (audit punt 4): een medische melding telt op het dashboard als medisch.
             _soort_publiek(con, p["opdrachtgever_id"], m.sub))).fetchone()
        gesprek = None
        if r is None:  # tegelijk binnengekomen; de andere won
            r = con.execute("select nummer from sak.melding where id = %s", (m.id,)).fetchone()
        else:
            con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'binnengekomen', %s)",
                        (m.id, json.dumps({"bron": "publiek"})))
            # De melder kan daarna op deze pagina met de beveiliging chatten (gesprek.py).
            # De sleutel staat alleen op zijn telefoon; wij bewaren een hash.
            from .gesprek import nieuw_web
            gesprek = nieuw_web(con, p["project_id"], m.id)
            from . import push
            push.meldkamer_melding(con, m.id)   # de mobiele meldkamer, ook met het scherm uit
    return {"nummer": f"M-{r['nummer']:04d}", **({"gesprek": gesprek} if gesprek else {})}
