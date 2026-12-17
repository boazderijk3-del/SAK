"""Opdrachtgevers en opdrachten aanmaken (Boaz, 08-12-2026).

Een opdrachtgever (vereniging, discotheek, organisator) heeft een huisstijl
voor de meldpagina; daaronder opdrachten: eenmalig (een feest met data) of
doorlopend (een discotheek met vaste openingstijden per weekdag). De
meldpagina van een opdracht staat op /{opdrachtgever}/{opdracht}.

Alleen de beheerder maakt opdrachtgevers en opdrachten aan. Opdrachtgevers
uit services/api/klanten (bron 'bestand') houden hun huisstijl uit dat
bestand; daar kun je wel opdrachten onder aanmaken.
"""
import base64
import binascii
import json
import re
import unicodedata
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import opslag
from .auth import _audit, _ip
from .dashboard import AMSTERDAM, schone_openingstijden
from .db import pool
from .klanten import GERESERVEERD, contrast_met_wit
from .meldkamer import sak_gebruiker

router = APIRouter()

# Categorieën waarop personeel en meldkamer registreren (Boaz, 08-12-2026);
# een nieuwe opdrachtgever begint hiermee.
CATEGORIEEN = [
    {"sleutel": "ehbo", "naam": "EHBO", "icoon": "medical_services", "type": "Onwel", "prioriteit": "P1"},
    {"sleutel": "dronken", "naam": "Lichaamssappen / te dronken", "icoon": "local_bar", "type": "Onwel", "prioriteit": "P2"},
    {"sleutel": "roken", "naam": "Roken", "icoon": "smoking_rooms", "type": "Overlast", "prioriteit": "P3"},
    {"sleutel": "vechten", "naam": "Vechten", "icoon": "sports_mma", "type": "Agressie", "prioriteit": "P1"},
    {"sleutel": "baldadig", "naam": "Baldadigheid / slopen", "icoon": "construction", "type": "Vernieling", "prioriteit": "P2"},
    {"sleutel": "ongewenst", "naam": "Ongewenst gedrag", "icoon": "front_hand", "type": "Intimidatie", "prioriteit": "P2"},
]


def beheerder(g: dict = Depends(sak_gebruiker)) -> dict:
    if g["sakRol"] != "beheerder":
        raise HTTPException(403, {"fout": "Alleen een beheerder maakt opdrachtgevers en opdrachten aan."})
    return g


def slug(tekst: str) -> str:
    s = unicodedata.normalize("NFKD", tekst).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:40].strip("-")
    return s if len(s) >= 2 else ""


def _thema(naam: str, primair: str, plekken: list[str], font: str) -> dict:
    """Een leesbare huisstijl uit één kleur: de inkt is de primaire kleur, donkerder."""
    r, g, b = (int(primair[i:i + 2], 16) for i in (1, 3, 5))
    inkt = "#%02x%02x%02x" % (int(r * .68), int(g * .68), int(b * .68))
    return {"naam": naam, "font": font, "kleur": {"primair": primair, "inkt": inkt, "tekst2": "#3a4866", "hulp": "#56637d",
                                                  "vlak": "#f2f4f8", "rand": "#d8dee8", "uit": "#a3aec0"},
            "verloop": f"160deg,rgba({r},{g},{b},.55) 0%,rgba({int(r*.68)},{int(g*.68)},{int(b*.68)},.75) 60%,rgba(15,20,30,.85) 100%",
            "kopKleur": inkt, "toon": "informeel", "toon112": False, "plekken": plekken,
            "kaartMidden": {"lat": 52.1601, "lng": 4.4970}, "bewaartermijn": "3 maanden"}


def _overzicht(con, g: dict) -> dict:
    """Alleen de eigen ruimte (ruimte.py)."""
    o = con.execute("select o.*, t.waarden, t.logo_id from ssot.opdrachtgever o left join sak.thema t"
                    " on t.opdrachtgever_id = o.id where o.ruimte_id = %s order by o.naam", (g["ruimte"],)).fetchall()
    p = con.execute("select p.* from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                    " where o.ruimte_id = %s order by p.naam", (g["ruimte"],)).fetchall()
    return {"opdrachtgevers": [{
        "id": str(x["id"]), "slug": x["slug"], "naam": x["naam"], "soort": x["soort"], "bron": x["bron"],
        "kleur": ((x["waarden"] or {}).get("kleur") or {}).get("primair"),
        "plekken": (x["waarden"] or {}).get("plekken", []),
        "logo": f"/api/publiek/media/{x['logo_id']}" if x["logo_id"] else None,
        "opdrachten": [{"id": str(y["id"]), "slug": y["slug"], "naam": y["naam"], "type": y["type"],
                        "status": y["status"], "info": y["info"], "meldpagina": f"/{x['slug']}/{y['slug']}"}
                       for y in p if y["opdrachtgever_id"] == x["id"]],
    } for x in o]}


@router.get("/api/sak/opdrachtgevers")
def lijst(g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return _overzicht(con, g)


class NieuweOpdrachtgever(BaseModel):
    naam: str = Field(min_length=2, max_length=100)
    slug: str = Field(default="", max_length=40)
    soort: str = Field(default="", max_length=60)          # Studentenvereniging, Discotheek, Evenementenorganisatie…
    kleur: str = Field(default="#2f5b94", pattern=r"^#[0-9a-fA-F]{6}$")
    font: str = Field(default="Barlow", max_length=40)
    plekken: list[str] = Field(default_factory=list, max_length=80)
    logo: str | None = None                                 # base64 png/jpeg/webp


def _logo(con, b64: str | None):
    if not b64:
        return None
    try:
        return opslag.bewaar(con, base64.b64decode(b64.split(",", 1)[-1], validate=True), publiek=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, {"fout": "Het logo kon niet worden gelezen (png, jpeg of webp, tot 3 MB)."})


@router.post("/api/sak/opdrachtgevers")
def nieuwe_opdrachtgever(body: NieuweOpdrachtgever, request: Request, g: dict = Depends(beheerder)):
    s = slug(body.slug or body.naam)
    if not s or s in GERESERVEERD:
        raise HTTPException(422, {"fout": "Kies een ander kort adres (letters, cijfers en streepjes)."})
    if contrast_met_wit(body.kleur.lower()) < 4.5:
        raise HTTPException(422, {"fout": "Deze kleur is te licht: witte tekst erop is niet goed leesbaar. Kies een donkerdere."})
    plekken = [p.strip() for p in body.plekken if p.strip()][:80]
    with pool().connection() as con:
        if con.execute("select 1 from ssot.opdrachtgever where slug = %s", (s,)).fetchone():
            raise HTTPException(409, {"fout": f"Het adres /{s} is al in gebruik."})
        oid = uuid.uuid4()
        # In de ruimte waar je nu bent (ruimte.py): bij noodtoegang die van de andere.
        con.execute("insert into ssot.opdrachtgever (id, slug, naam, soort, bron, ruimte_id)"
                    " values (%s, %s, %s, %s, 'beheer', %s)",
                    (oid, s, body.naam.strip(), body.soort.strip(), g["ruimte"]))
        con.execute("insert into sak.instelling (opdrachtgever_id, categorieen) values (%s, %s)", (oid, json.dumps(CATEGORIEEN)))
        con.execute("insert into sak.thema (opdrachtgever_id, waarden, logo_id) values (%s, %s, %s)",
                    (oid, json.dumps(_thema(body.naam.strip(), body.kleur.lower(), plekken, body.font)), _logo(con, body.logo)))
        _audit(con, g["id"], "opdrachtgever.nieuw", _ip(request), opdrachtgever=str(oid), slug=s)
        return _overzicht(con, g)


class Huisstijl(BaseModel):
    kleur: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    plekken: list[str] | None = Field(default=None, max_length=80)
    logo: str | None = None


@router.put("/api/sak/opdrachtgevers/{oid}/huisstijl")
def huisstijl(oid: uuid.UUID, body: Huisstijl, request: Request, g: dict = Depends(beheerder)):
    with pool().connection() as con:
        o = con.execute("select o.*, t.waarden from ssot.opdrachtgever o join sak.thema t on t.opdrachtgever_id = o.id"
                        " where o.id = %s", (oid,)).fetchone()
        if o is None:
            raise HTTPException(404, {"fout": "Deze opdrachtgever bestaat niet."})
        if o["bron"] == "bestand":
            raise HTTPException(409, {"fout": "De huisstijl van deze opdrachtgever staat in een bestand in de code; vraag het aan te passen."})
        w = o["waarden"]
        if body.kleur:
            if contrast_met_wit(body.kleur.lower()) < 4.5:
                raise HTTPException(422, {"fout": "Deze kleur is te licht: witte tekst erop is niet goed leesbaar."})
            w = {**_thema(w["naam"], body.kleur.lower(), w.get("plekken", []), w.get("font", "Barlow")), "bewaartermijn": w.get("bewaartermijn", "3 maanden")}
        if body.plekken is not None:
            w["plekken"] = [p.strip() for p in body.plekken if p.strip()]
        con.execute("update sak.thema set waarden = %s where opdrachtgever_id = %s", (json.dumps(w), oid))
        if body.logo:
            con.execute("update sak.thema set logo_id = %s where opdrachtgever_id = %s", (_logo(con, body.logo), oid))
        _audit(con, g["id"], "opdrachtgever.huisstijl", _ip(request), opdrachtgever=str(oid))
        return _overzicht(con, g)


class NieuweOpdracht(BaseModel):
    naam: str = Field(min_length=2, max_length=100)
    slug: str = Field(default="", max_length=40)
    type: str = Field(default="", max_length=60)            # Feest, Discotheek, Festival…
    soort: str = "eenmalig"                                 # eenmalig | doorlopend
    adres: str = Field(default="", max_length=200)
    datum: str = Field(default="", max_length=10)
    einddatum: str = Field(default="", max_length=10)
    open: str = Field(default="", max_length=5)
    dicht: str = Field(default="", max_length=5)
    openingstijden: dict[str, dict[str, str]] = Field(default_factory=dict)


@router.post("/api/sak/opdrachtgevers/{oid}/opdrachten")
def nieuwe_opdracht(oid: uuid.UUID, body: NieuweOpdracht, request: Request, g: dict = Depends(beheerder)):
    from datetime import date, datetime, time
    if body.soort not in ("eenmalig", "doorlopend"):
        raise HTTPException(422, {"fout": "Kies eenmalig of doorlopend."})
    s = slug(body.slug or body.naam)
    if not s:
        raise HTTPException(422, {"fout": "Kies een ander kort adres (letters, cijfers en streepjes)."})
    try:
        d0 = date.fromisoformat(body.datum) if body.datum else None
        d1 = date.fromisoformat(body.einddatum) if body.einddatum else None
        t0 = time.fromisoformat(body.open) if body.open else None
        if body.dicht:
            time.fromisoformat(body.dicht)
    except ValueError:
        raise HTTPException(422, {"fout": "Datum als JJJJ-MM-DD en tijden als UU:MM."})
    if d0 and d1 and d1 < d0:
        raise HTTPException(422, {"fout": "De laatste dag ligt vóór de eerste."})
    info = {"soort": body.soort, "adres": body.adres.strip(), "bijzonderheden": "",
            "datum": body.datum if body.soort == "eenmalig" else "", "einddatum": body.einddatum if body.soort == "eenmalig" else "",
            "open": body.open if body.soort == "eenmalig" else "", "dicht": body.dicht if body.soort == "eenmalig" else "",
            "openingstijden": schone_openingstijden(body.openingstijden) if body.soort == "doorlopend" else {}}
    info["start"] = datetime.combine(d0, t0 or time(0), AMSTERDAM).isoformat() if (d0 and body.soort == "eenmalig") else ""
    if body.soort == "doorlopend" and not info["openingstijden"]:
        raise HTTPException(422, {"fout": "Vul de openingstijden in van minstens één dag."})
    with pool().connection() as con:
        o = con.execute("select slug from ssot.opdrachtgever where id = %s", (oid,)).fetchone()
        if o is None:
            raise HTTPException(404, {"fout": "Deze opdrachtgever bestaat niet."})
        if con.execute("select 1 from ssot.project where opdrachtgever_id = %s and slug = %s", (oid, s)).fetchone():
            raise HTTPException(409, {"fout": f"Het adres /{o['slug']}/{s} is al in gebruik."})
        pid = uuid.uuid4()
        con.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam, type, info) values (%s, %s, %s, %s, %s, %s)",
                    (pid, oid, s, body.naam.strip(), body.type.strip() or ("Doorlopend" if body.soort == "doorlopend" else "Evenement"),
                     json.dumps(info)))
        _audit(con, g["id"], "opdracht.nieuw", _ip(request), project=str(pid), meldpagina=f"/{o['slug']}/{s}")
        uit = _overzicht(con, g)
        uit["nieuw"] = str(pid)
        return uit


class Status(BaseModel):
    status: str


@router.put("/api/sak/opdrachten/{pid}/status")
def status(pid: uuid.UUID, body: Status, request: Request, g: dict = Depends(beheerder)):
    """Actief of Afgerond. Een afgeronde opdracht verdwijnt uit de keuzelijsten; alles blijft bewaard."""
    if body.status not in ("Actief", "Afgerond"):
        raise HTTPException(422, {"fout": "Status is Actief of Afgerond."})
    with pool().connection() as con:
        if con.execute("update ssot.project set status = %s where id = %s returning 1", (body.status, pid)).fetchone() is None:
            raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
        _audit(con, g["id"], "opdracht.status", _ip(request), project=str(pid), status=body.status)
        return _overzicht(con, g)
