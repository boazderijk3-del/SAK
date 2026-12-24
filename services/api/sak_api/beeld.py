"""Camerabeeld en bodycams in de meldkamer, fase 1 (Boaz, 24-12-2026).

"camera feeds aansluiten, bodycams aansluiten" — voorstel in de draad
"Camera's en bodycams in de meldkamer".

Harde regel: live programma's mogen er nooit last van hebben. Daarom loopt het
beeld NOOIT door deze server (512 MB, de meldkamer draait erop). Een losse
mediadienst (MediaMTX, zie tools/mediadienst) neemt de streams aan en geeft ze
via WebRTC aan de browser. SAK doet alleen het kleine werk:

1. Welke bronnen er zijn per evenement (vaste camera, bodycam, drone, telefoon).
2. Wie mag zenden en kijken. De mediadienst vraagt het bij elke verbinding aan
   POST /api/beeld/toegang (MediaMTX `authMethod: http`). Zenden: de sleutel van
   de bron. Kijken: een kijksleutel die 5 minuten geldt, alleen voor beheerder
   en centralist, en alleen als beeld voor dat evenement aan staat en het
   evenement op Actief staat. Elke kijker staat in het logboek.
3. Seintjes: gaat een bron live (bodycam op opnemen), dan zegt de mediadienst
   dat via POST /api/beeld/seintje. De meldkamer ziet hem dan in goud tot een
   mens heeft gekeken (regel 4).
4. Elke 10 seconden vraagt SAK de mediadienst welke bronnen er echt live zijn.
   Gemist seintje? Dan klopt het toch. Mediadienst onbereikbaar? Dan staat er
   "Beeld kwijt" en nooit een rustig leeg scherm (regel 2).

Instellen met drie omgevingsvariabelen op Render (tools/mediadienst/README.md):
BEELD_ADRES (de mediadienst zoals de browser hem ziet), BEELD_API (zijn API,
standaard hetzelfde adres) en BEELD_SLEUTEL (gedeeld geheim). Leeg = beeld is
niet ingesteld; de rest van SAK merkt er niets van.

Standaard per evenement UIT. Geluid (Boaz 24-12-2026): alleen van een bron waarvoor de
meldkamer "geluid toestaan" aanzette, EN alleen als wie zendt zelf de microfoon deelt
(op de telefoon een eigen keuze naast de camera). Meeluisteren staat in het logboek. SAK bewaart
geen beeld.
"""
import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .meldkamer import sak_gebruiker

router = APIRouter()

KIJK_GELDIG = timedelta(minutes=5)
CONTROLE = 10.0                  # s tussen twee keer de mediadienst vragen wat er live is
OUD = timedelta(seconds=35)      # zo lang geen geslaagde controle: de mediadienst is kwijt
SOORTEN = ("vast", "bodycam", "drone", "telefoon")


def _hash(sleutel: str) -> str:
    # Sha256 van een lange willekeurige sleutel; argon2 (64 MB per keer) zou de server laten vollopen.
    return hashlib.sha256(sleutel.encode()).hexdigest()


def instelling() -> dict | None:
    adres = os.environ.get("BEELD_ADRES", "").strip().rstrip("/")
    sleutel = os.environ.get("BEELD_SLEUTEL", "").strip()
    if not adres or not sleutel:
        return None
    # De API van MediaMTX zit achter dezelfde Caddy (/v3), zie tools/mediadienst/Caddyfile.
    api = os.environ.get("BEELD_API", "").strip().rstrip("/") or adres
    return {"adres": adres, "api": api, "sleutel": sleutel}


def _dienst_ok(geheim: str | None) -> bool:
    c = instelling()
    return bool(c and geheim and hmac.compare_digest(geheim, c["sleutel"]))


def meldkamer(g: dict = Depends(sak_gebruiker)) -> dict:
    if g.get("sakRol") not in ("beheerder", "centralist"):
        raise HTTPException(403, {"fout": "Camerabeeld is alleen voor de meldkamer."})
    return g


# ------------------------------------------------------------------ de mediadienst vraagt

class Toegang(BaseModel):
    """Wat MediaMTX meestuurt bij `authMethod: http`."""
    user: str = ""
    password: str = ""
    token: str = ""
    ip: str = ""
    action: str = ""
    path: str = ""
    protocol: str = ""
    id: str | None = None
    query: str = ""


def _uit_query(query: str, naam: str) -> str:
    from urllib.parse import parse_qs
    return (parse_qs(query or "").get(naam) or [""])[0]


@router.post("/api/beeld/toegang")
def toegang(body: Toegang, request: Request, dienst: str | None = None):
    """Ja (200) of nee (401) voor één verbinding. `dienst` = BEELD_SLEUTEL in het adres
    dat in mediamtx.yml staat, zodat alleen de eigen mediadienst dit kan vragen."""
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    sleutel = body.token or body.password or _uit_query(body.query, "sleutel")
    if body.action == "api" and body.user == "sak":
        # SAK zelf vraagt elke 10 s welke paden live zijn (ronde()).
        if hmac.compare_digest(body.password, instelling()["sleutel"]):
            return {"ok": True}
        raise HTTPException(401, {"fout": "Nee."})
    if body.action not in ("publish", "read") or not sleutel or not body.path:
        raise HTTPException(401, {"fout": "Nee."})
    with pool().connection() as con:
        b = con.execute(
            "select b.*, coalesce(bp.aan, false) as aan, p.status from sak.beeld_bron b"
            " join ssot.project p on p.id = b.project_id"
            " left join sak.beeld_project bp on bp.project_id = b.project_id where b.pad = %s", (body.path,)).fetchone()
        if b is None or not b["actief"] or not b["aan"] or b["status"] != "Actief":
            raise HTTPException(401, {"fout": "Nee."})
        if body.action == "publish":
            if not hmac.compare_digest(_hash(sleutel), b["sleutel_hash"]):
                raise HTTPException(401, {"fout": "Nee."})
            return {"ok": True}
        k = con.execute("update sak.beeld_kijk set gebruikt = gebruikt + 1 where sleutel_hash = %s and bron_id = %s"
                        " and tot > now() returning gebruiker_id", (_hash(sleutel), b["id"])).fetchone()
        if k is None:
            raise HTTPException(401, {"fout": "Nee."})
        _audit(con, k["gebruiker_id"], "beeld.verbonden", body.ip or _ip(request), project=str(b["project_id"]),
               bron=str(b["id"]), protocol=body.protocol)
    return {"ok": True}


def _zet_live(con, pad: str, live: bool) -> dict | None:
    if live:
        return con.execute(
            "update sak.beeld_bron set live = true, live_sinds = now(), gestopt_op = null, gezien_door = null,"
            " gezien_op = null where pad = %s and not live returning id, project_id, naam", (pad,)).fetchone()
    return con.execute("update sak.beeld_bron set live = false, gestopt_op = now() where pad = %s and live"
                       " returning id, project_id, naam", (pad,)).fetchone()


@router.post("/api/beeld/seintje")
def seintje(request: Request, pad: str, stand: str, dienst: str | None = None):
    """runOnReady / runOnNotReady van MediaMTX: een bron ging live of stopte."""
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    if stand not in ("live", "stop"):
        raise HTTPException(422, {"fout": "stand is live of stop."})
    with pool().connection() as con:
        r = _zet_live(con, pad, stand == "live")
        if r:
            _audit(con, None, "beeld.live" if stand == "live" else "beeld.gestopt", _ip(request),
                   project=str(r["project_id"]), bron=str(r["id"]))
    return {"ok": True}


# ------------------------------------------------------------------ elke 10 s nakijken

def _vraag_live(c: dict) -> set[str]:
    """De paden die nu echt beeld hebben, volgens de API van MediaMTX (v3)."""
    req = urllib.request.Request(f"{c['api']}/v3/paths/list?itemsPerPage=1000")
    req.add_header("Authorization", "Basic " + base64.b64encode(f"sak:{c['sleutel']}".encode()).decode())
    with urllib.request.urlopen(req, timeout=4) as r:
        d = json.loads(r.read())
    return {p["name"] for p in d.get("items", []) if p.get("ready")}


def ronde(vrager=None) -> dict:
    """Zet `live` gelijk aan wat de mediadienst zegt. `vrager` is voor de tests."""
    c = instelling()
    if c is None and vrager is None:
        return {"ingesteld": False}
    try:
        live = (vrager or _vraag_live)(c)
    except Exception as e:      # onbereikbaar, sleutel fout: een stand, nooit een storing van SAK
        with pool().connection() as con:
            con.execute("insert into sak.beeld_dienst (id, bereikbaar, fout) values (true, false, %s)"
                        " on conflict (id) do update set bereikbaar = false, fout = excluded.fout",
                        (str(e)[:200],))
        return {"bereikbaar": False}
    with pool().connection() as con:
        con.execute("insert into sak.beeld_dienst (id, bereikbaar, gecontroleerd) values (true, true, now())"
                    " on conflict (id) do update set bereikbaar = true, gecontroleerd = now(), fout = null")
        nu_live = {r["pad"] for r in con.execute("select pad from sak.beeld_bron where live").fetchall()}
        for pad in live - nu_live:
            _zet_live(con, pad, True)
        for pad in nu_live - live:
            _zet_live(con, pad, False)
    return {"bereikbaar": True, "live": sorted(live)}


async def lus(stop: asyncio.Event) -> None:
    n = 0
    while not stop.is_set():
        if instelling() is not None:
            try:
                await asyncio.to_thread(ronde)
            except Exception as e:      # nooit de server laten vallen om camerabeeld
                print("Beeldcontrole mislukt:", repr(e), flush=True)
        if n % 60 == 0:                 # elke ~10 minuten: wat over de termijn is, weg
            try:
                await asyncio.to_thread(opruimen)
            except Exception as e:
                print("Beeld opruimen mislukt:", repr(e), flush=True)
        n += 1
        try:
            await asyncio.wait_for(stop.wait(), timeout=CONTROLE)
        except asyncio.TimeoutError:
            pass


# ------------------------------------------------------------------ de meldkamer

def _dienst_stand(con) -> dict:
    c = instelling()
    if c is None:
        return {"stand": "niet ingesteld",
                "uitleg": "Er is nog geen mediadienst gekoppeld (BEELD_ADRES en BEELD_SLEUTEL op de server)."}
    d = con.execute("select * from sak.beeld_dienst").fetchone()
    nu = datetime.now(timezone.utc)
    if d is None or not d["bereikbaar"] or not d["gecontroleerd"] or nu - d["gecontroleerd"] > OUD:
        return {"stand": "kwijt", "adres": c["adres"],
                "sinds": d["gecontroleerd"].isoformat() if d and d["gecontroleerd"] else None,
                "uitleg": "De mediadienst antwoordt niet. Wat er nu gefilmd wordt, komt hier niet binnen."}
    return {"stand": "ok", "adres": c["adres"], "gecontroleerd": d["gecontroleerd"].isoformat()}


def _bron(r: dict) -> dict:
    def t(x):
        return x.isoformat() if x else None
    return {"id": str(r["id"]), "naam": r["naam"], "soort": r["soort"], "positie": r["positie"], "pad": r["pad"],
            "dragerId": str(r["drager_id"]) if r["drager_id"] else None, "drager": r.get("drager"),
            "roepnaam": r.get("roepnaam"), "actief": r["actief"], "live": r["live"], "liveSinds": t(r["live_sinds"]),
            "gestopt": t(r["gestopt_op"]), "geluid": r["geluid"], "gezien": r["gezien_op"] is not None, "gezienDoor": r.get("kijker"),
            "gezienOp": t(r["gezien_op"])}


_BRONNEN = ("select b.*, g.naam as drager, pe.roepnaam, k.naam as kijker from sak.beeld_bron b"
            " left join auth.gebruiker g on g.id = b.drager_id"
            " left join sak.personeel pe on pe.gebruiker_id = b.drager_id and pe.project_id = b.project_id"
            " left join auth.gebruiker k on k.id = b.gezien_door")


@router.get("/api/sak/beeld/{pid}")
def overzicht(pid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        p = con.execute("select p.id, p.naam, p.status, coalesce(bp.aan, false) as aan,"
                        " coalesce(bp.opslaan, true) as opslaan, coalesce(bp.bewaar_dagen, 90) as bewaar_dagen,"
                        " coalesce(bp.melding_dagen, 90) as melding_dagen from ssot.project p"
                        " left join sak.beeld_project bp on bp.project_id = p.id where p.id = %s", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Onbekend evenement."})
        bronnen = con.execute(f"{_BRONNEN} where b.project_id = %s order by b.actief desc, b.live desc,"
                              " b.soort, b.naam", (pid,)).fetchall()
        dienst = _dienst_stand(con)
    return {"project": {"id": str(p["id"]), "naam": p["naam"], "actief": p["status"] == "Actief"},
            "aan": p["aan"], "mediadienst": dienst, "bronnen": [_bron(b) for b in bronnen],
            "opslag": {"ingesteld": objectopslag.instelling() is not None, "opslaan": p["opslaan"],
                       "bewaarDagen": p["bewaar_dagen"], "meldingDagen": p["melding_dagen"]},
            "nu": datetime.now(timezone.utc).isoformat()}


class Aan(BaseModel):
    aan: bool


@router.put("/api/sak/beeld/{pid}/aan")
def zet_aan(pid: uuid.UUID, body: Aan, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        con.execute("insert into sak.beeld_project (project_id, aan) values (%s, %s)"
                    " on conflict (project_id) do update set aan = excluded.aan, gewijzigd = now()", (pid, body.aan))
        _audit(con, g["id"], "beeld.aan" if body.aan else "beeld.uit", _ip(request), project=str(pid))
    return overzicht(pid, g)


class NieuweBron(BaseModel):
    naam: str = Field(min_length=1, max_length=60)
    soort: str
    positie: str = Field(default="", max_length=80)
    dragerId: uuid.UUID | None = None
    geluid: bool | None = None      # leeg: telefoon ja (wie zendt kiest zelf de microfoon), de rest nee


def _zenden(pad: str, sleutel: str) -> dict:
    """Waar een camera of kastje heen zendt. Zonder mediadienst: niets."""
    c = instelling()
    if c is None:
        return {}
    host = c["adres"].split("://", 1)[-1].split("/", 1)[0].split(":", 1)[0]
    # WHIP gaat over https. RTSP, SRT en RTMP zijn in fase 1 onversleuteld: gebruik ze op
    # een eigen netwerk of via een VPN, niet open over 4G (README van tools/mediadienst).
    return {"whip": f"{c['adres']}/{pad}/whip",
            "rtsp": f"rtsp://sak:{sleutel}@{host}:8554/{pad}",
            "srt": f"srt://{host}:8890?streamid=publish:{pad}:sak:{sleutel}",
            "rtmp": f"rtmp://{host}:1935/{pad}?user=sak&pass={sleutel}"}


def _check_drager(con, pid, drager) -> None:
    if drager and not con.execute("select 1 from sak.personeel where project_id = %s and gebruiker_id = %s",
                                  (pid, drager)).fetchone():
        raise HTTPException(422, {"fout": "Die drager werkt niet bij dit evenement."})


@router.post("/api/sak/beeld/{pid}/bronnen")
def nieuwe_bron(pid: uuid.UUID, body: NieuweBron, request: Request, g: dict = Depends(meldkamer)):
    """De zendsleutel staat hier één keer; SAK bewaart alleen de hash."""
    naam = " ".join(body.naam.split())
    if not naam or body.soort not in SOORTEN:
        raise HTTPException(422, {"fout": "Geef een naam en kies vaste camera, bodycam, drone of telefoon."})
    sleutel = "beeld_" + secrets.token_urlsafe(32)
    bid = uuid.uuid4()
    pad = f"{body.soort[0]}-{secrets.token_hex(5)}"     # niet te raden, zegt niets over het evenement
    with pool().connection() as con:
        _check_drager(con, pid, body.dragerId)
        geluid = body.soort == "telefoon" if body.geluid is None else body.geluid
        con.execute("insert into sak.beeld_bron (id, project_id, naam, soort, positie, drager_id, pad, sleutel_hash,"
                    " aangemaakt_door, geluid) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (bid, pid, naam, body.soort, " ".join(body.positie.split()), body.dragerId, pad, _hash(sleutel),
                     g["id"], geluid))
        _audit(con, g["id"], "beeld.bron", _ip(request), project=str(pid), bron=str(bid), naam=naam, soort=body.soort,
               geluid=geluid)
    return {"id": str(bid), "naam": naam, "soort": body.soort, "pad": pad, "sleutel": sleutel, "zenden": _zenden(pad, sleutel)}


class Wijzig(BaseModel):
    naam: str = Field(min_length=1, max_length=60)
    positie: str = Field(default="", max_length=80)
    dragerId: uuid.UUID | None = None
    geluid: bool | None = None      # leeg: ongewijzigd


@router.put("/api/sak/beeld/bronnen/{bid}")
def wijzig(bid: uuid.UUID, body: Wijzig, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        b = con.execute("select project_id, geluid from sak.beeld_bron where id = %s", (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Onbekende bron."})
        _check_drager(con, b["project_id"], body.dragerId)
        geluid = b["geluid"] if body.geluid is None else body.geluid
        con.execute("update sak.beeld_bron set naam = %s, positie = %s, drager_id = %s, geluid = %s where id = %s",
                    (" ".join(body.naam.split()), " ".join(body.positie.split()), body.dragerId, geluid, bid))
        _audit(con, g["id"], "beeld.bron_gewijzigd", _ip(request), project=str(b["project_id"]), bron=str(bid),
               geluid=geluid)
    return overzicht(b["project_id"], g)


@router.post("/api/sak/beeld/bronnen/{bid}/intrekken")
def intrekken(bid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        b = con.execute("update sak.beeld_bron set actief = false, live = false where id = %s returning project_id",
                        (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Onbekende bron."})
        _audit(con, g["id"], "beeld.bron_ingetrokken", _ip(request), project=str(b["project_id"]), bron=str(bid))
    return overzicht(b["project_id"], g)


@router.post("/api/sak/beeld/bronnen/{bid}/kijken")
def kijken(bid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    """Een kijksleutel van 5 minuten om de verbinding te beginnen. Wie keek, staat in het logboek;
    kijken naar een bron die live is, haalt het goud weg."""
    c = instelling()
    with pool().connection() as con:
        b = con.execute("select b.*, coalesce(bp.aan, false) as aan, p.status from sak.beeld_bron b"
                        " join ssot.project p on p.id = b.project_id"
                        " left join sak.beeld_project bp on bp.project_id = b.project_id where b.id = %s",
                        (bid,)).fetchone()
        if b is None or not b["actief"]:
            raise HTTPException(404, {"fout": "Deze bron bestaat niet (meer)."})
        if not b["aan"]:
            raise HTTPException(409, {"fout": "Camerabeeld staat uit voor dit evenement."})
        if b["status"] != "Actief":
            raise HTTPException(409, {"fout": "Beeld kan alleen tijdens een evenement dat op Actief staat."})
        if c is None:
            raise HTTPException(409, {"fout": "Er is nog geen mediadienst gekoppeld."})
        sleutel = "kijk_" + secrets.token_urlsafe(24)
        con.execute("insert into sak.beeld_kijk (id, bron_id, gebruiker_id, sleutel_hash, tot) values (%s, %s, %s, %s, %s)",
                    (uuid.uuid4(), bid, g["id"], _hash(sleutel), datetime.now(timezone.utc) + KIJK_GELDIG))
        if b["live"] and b["gezien_op"] is None:
            con.execute("update sak.beeld_bron set gezien_door = %s, gezien_op = now() where id = %s", (g["id"], bid))
        _audit(con, g["id"], "beeld.bekeken", _ip(request), project=str(b["project_id"]), bron=str(bid))
    return {"whep": f"{c['adres']}/{b['pad']}/whep", "sleutel": sleutel, "geluid": b["geluid"],
            "geldigTot": (datetime.now(timezone.utc) + KIJK_GELDIG).isoformat()}


@router.post("/api/sak/beeld/bronnen/{bid}/luisteren")
def luisteren(bid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    """Wie het geluid van een bron aanzet, staat in het logboek (meeluisteren is zwaarder dan kijken)."""
    with pool().connection() as con:
        b = con.execute("select project_id, geluid, actief from sak.beeld_bron where id = %s", (bid,)).fetchone()
        if b is None or not b["actief"]:
            raise HTTPException(404, {"fout": "Deze bron bestaat niet (meer)."})
        if not b["geluid"]:
            raise HTTPException(409, {"fout": "Geluid staat niet aan voor deze bron."})
        _audit(con, g["id"], "beeld.meegeluisterd", _ip(request), project=str(b["project_id"]), bron=str(bid))
    return {"ok": True}


# ------------------------------------------------------------------ opslaan (24-12-2026)
# "die beelden moeten allemaal worden opgeslagen. in ieder geval drie maanden en in die
# tijd kan je het downloaden en daarna wordt het verwijderd" (Boaz). MediaMTX knipt het
# beeld in stukken van een minuut (fMP4). Per stuk vraagt tools/mediadienst/opslaan.sh
# hier een ondertekende uploadlink; het stuk gaat rechtstreeks naar de objectopslag,
# nooit door deze server. Termijn per evenement: gewoon beeld `bewaar_dagen`, beeld dat
# aan een melding hangt `melding_dagen`. Daarna verwijdert de lus het, ook uit de opslag.
# Later AI-vragen over het beeld: de stukken staan als gewone mp4 met bron en tijd.

import re as _re
from fastapi.responses import PlainTextResponse, RedirectResponse

from . import objectopslag

_GO = _re.compile(r"(\d+(?:\.\d+)?)(h|ms|m|s|us|µs|ns)")


def _duur_ms(x: str) -> int:
    """MediaMTX geeft de duur als Go-duur ("1m0.5s") of als seconden."""
    x = (x or "").strip()
    try:
        return int(float(x) * 1000)
    except ValueError:
        pass
    keer = {"h": 3_600_000, "m": 60_000, "s": 1000, "ms": 1, "us": 0.001, "µs": 0.001, "ns": 0.000001}
    return int(sum(float(g) * keer[e] for g, e in _GO.findall(x)))


def _begin(bestand: str, duur_ms: int) -> datetime:
    """Uit de bestandsnaam van MediaMTX (%Y-%m-%d_%H-%M-%S-%f_%z, zie mediamtx.yml)."""
    m = _re.match(r"(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-\d+)(?:_([+-]\d{4}))?", bestand or "")
    if m:
        try:
            t = datetime.strptime(m.group(1), "%Y-%m-%d_%H-%M-%S-%f")
            if m.group(2):
                t = datetime.strptime(m.group(1) + m.group(2), "%Y-%m-%d_%H-%M-%S-%f%z")
                return t.astimezone(timezone.utc)
            return t.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.now(timezone.utc) - timedelta(milliseconds=duur_ms)


class Stuk(BaseModel):
    pad: str = Field(max_length=60)
    bestand: str = Field(default="", max_length=200)
    duur: str = Field(default="0", max_length=40)
    bytes: int = Field(default=0, ge=0)


@router.post("/api/beeld/opname", response_class=PlainTextResponse)
def nieuw_stuk(body: Stuk, dienst: str | None = None):
    """Platte tekst, zodat opslaan.sh geen JSON hoeft te lezen:
    "bewaar\\n<id>\\n<uploadlink>\\nmet-geluid|zonder-geluid" of "weg\\n<reden>" (dan gooit het kastje het stuk weg)."""
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    s3 = objectopslag.instelling()
    if s3 is None:
        return "weg\ngeen objectopslag ingesteld\n"
    duur = _duur_ms(body.duur)
    begin = _begin(body.bestand, duur)
    with pool().connection() as con:
        b = con.execute("select b.id, b.project_id, b.actief, b.geluid, coalesce(bp.aan, false) as aan,"
                        " coalesce(bp.opslaan, true) as opslaan, coalesce(bp.bewaar_dagen, 90) as dagen"
                        " from sak.beeld_bron b left join sak.beeld_project bp on bp.project_id = b.project_id"
                        " where b.pad = %s", (body.pad,)).fetchone()
        if b is None or not b["actief"] or not b["aan"] or not b["opslaan"]:
            return "weg\nopslaan staat uit voor deze bron\n"
        oid = uuid.uuid4()
        sleutel = f"beeld/{b['project_id']}/{b['id']}/{begin:%Y-%m-%d}/{begin:%H%M%S}-{oid.hex[:8]}.mp4"
        con.execute("insert into sak.beeld_opname (id, bron_id, project_id, begin_op, duur_ms, bytes, sleutel,"
                    " bewaren_tot) values (%s, %s, %s, %s, %s, %s, %s, %s)",
                    (oid, b["id"], b["project_id"], begin, duur, body.bytes, sleutel,
                     begin + timedelta(days=b["dagen"])))
    # Vierde regel: mag het geluid mee? Alleen als de bron geluid mag; anders haalt opslaan.sh het eruit.
    return (f"bewaar\n{oid}\n{objectopslag.link(s3, 'PUT', sleutel, 900)}\n"
            f"{'met-geluid' if b['geluid'] else 'zonder-geluid'}\n")


@router.post("/api/beeld/opname/{oid}/klaar")
def stuk_klaar(oid: uuid.UUID, dienst: str | None = None):
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    with pool().connection() as con:
        con.execute("update sak.beeld_opname set stand = 'klaar' where id = %s and stand = 'upload'", (oid,))
    return {"ok": True}


ONAF = timedelta(hours=1)    # een upload die na een uur nog niet klaar is, is mislukt


def opruimen(verwijderaar=None) -> int:
    """Verwijdert wat over de termijn is, ook uit de objectopslag. `verwijderaar` voor de tests."""
    s3 = objectopslag.instelling()
    if s3 is None and verwijderaar is None:
        return 0
    with pool().connection() as con:
        rijen = con.execute("select id, sleutel from sak.beeld_opname where stand <> 'verwijderd'"
                            " and bewaren_tot < now() order by bewaren_tot limit 200").fetchall()
    for r in rijen:
        try:
            (verwijderaar or (lambda k: objectopslag.verwijder(s3, k)))(r["sleutel"])
        except Exception as e:      # volgende ronde opnieuw; nooit als "weg" boeken wat er nog staat
            print("Beeld verwijderen mislukt:", repr(e), flush=True)
            continue
        with pool().connection() as con:
            con.execute("update sak.beeld_opname set stand = 'verwijderd', verwijderd_op = now() where id = %s",
                        (r["id"],))
            _audit(con, None, "beeld.opname_verwijderd", "", opname=str(r["id"]))
    return len(rijen)


def _opname(r: dict) -> dict:
    nu = datetime.now(timezone.utc)
    stand = r["stand"]
    if stand == "upload" and nu - r["gemaakt"] > ONAF:
        stand = "mislukt"
    return {"id": str(r["id"]), "begin": r["begin_op"].isoformat(), "duurMs": r["duur_ms"], "bytes": r["bytes"],
            "stand": stand, "bewarenTot": r["bewaren_tot"].isoformat(),
            "meldingId": str(r["melding_id"]) if r["melding_id"] else None, "meldingNummer": r.get("nummer")}


@router.get("/api/sak/beeld/bronnen/{bid}/opnames")
def opnames(bid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        rijen = con.execute("select o.*, m.nummer from sak.beeld_opname o left join sak.melding m on m.id = o.melding_id"
                            " where o.bron_id = %s and o.stand <> 'verwijderd' order by o.begin_op desc limit 300",
                            (bid,)).fetchall()
    return {"opnames": [_opname(r) for r in rijen], "opslag": objectopslag.instelling() is not None}


@router.get("/api/sak/beeld/opnames/{oid}/download")
def download(oid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    s3 = objectopslag.instelling()
    with pool().connection() as con:
        r = con.execute("select o.*, b.naam from sak.beeld_opname o join sak.beeld_bron b on b.id = o.bron_id"
                        " where o.id = %s", (oid,)).fetchone()
        if r is None or r["stand"] != "klaar":
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        if s3 is None:
            raise HTTPException(409, {"fout": "Er is geen objectopslag gekoppeld."})
        _audit(con, g["id"], "beeld.gedownload", _ip(request), project=str(r["project_id"]), opname=str(oid))
    naam = _re.sub(r"[^A-Za-z0-9-]+", "-", r["naam"]).strip("-") or "beeld"
    bestand = f"{naam}_{r['begin_op'].astimezone(timezone.utc):%Y%m%d-%H%M%S}Z.mp4"
    return RedirectResponse(objectopslag.link(s3, "GET", r["sleutel"], 300,
                                              extra={"response-content-disposition": f'attachment; filename="{bestand}"'}),
                            status_code=302)


class Langer(BaseModel):
    meldingId: uuid.UUID | None = None


@router.post("/api/sak/beeld/opnames/{oid}/bewaren")
def langer_bewaren(oid: uuid.UUID, body: Langer, request: Request, g: dict = Depends(meldkamer)):
    """Beeld bij een melding: bewaren tot begin + melding_dagen van het evenement."""
    with pool().connection() as con:
        r = con.execute("select o.*, coalesce(bp.melding_dagen, 90) as dagen from sak.beeld_opname o"
                        " left join sak.beeld_project bp on bp.project_id = o.project_id where o.id = %s",
                        (oid,)).fetchone()
        if r is None or r["stand"] == "verwijderd":
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        if body.meldingId and not con.execute("select 1 from sak.melding where id = %s and project_id = %s",
                                              (body.meldingId, r["project_id"])).fetchone():
            raise HTTPException(422, {"fout": "Die melding hoort niet bij dit evenement."})
        tot = max(r["bewaren_tot"], r["begin_op"] + timedelta(days=r["dagen"]))
        con.execute("update sak.beeld_opname set bewaren_tot = %s, melding_id = coalesce(%s, melding_id),"
                    " langer_door = %s where id = %s", (tot, body.meldingId, g["id"], oid))
        _audit(con, g["id"], "beeld.langer_bewaard", _ip(request), project=str(r["project_id"]), opname=str(oid),
               melding=str(body.meldingId) if body.meldingId else None, tot=tot.isoformat())
        r = con.execute("select o.*, m.nummer from sak.beeld_opname o left join sak.melding m on m.id = o.melding_id"
                        " where o.id = %s", (oid,)).fetchone()
    return _opname(r)


class Opslag(BaseModel):
    opslaan: bool
    bewaarDagen: int = Field(ge=1, le=365)
    meldingDagen: int = Field(ge=1, le=365)


@router.put("/api/sak/beeld/{pid}/opslag")
def zet_opslag(pid: uuid.UUID, body: Opslag, request: Request, g: dict = Depends(meldkamer)):
    """Geldt voor nieuwe opnames; wat er al staat houdt zijn termijn (geen stille verlenging)."""
    if body.meldingDagen < body.bewaarDagen:
        raise HTTPException(422, {"fout": "Beeld bij een melding bewaar je minstens zo lang als gewoon beeld."})
    with pool().connection() as con:
        con.execute("insert into sak.beeld_project (project_id, opslaan, bewaar_dagen, melding_dagen)"
                    " values (%s, %s, %s, %s) on conflict (project_id) do update set opslaan = excluded.opslaan,"
                    " bewaar_dagen = excluded.bewaar_dagen, melding_dagen = excluded.melding_dagen, gewijzigd = now()",
                    (pid, body.opslaan, body.bewaarDagen, body.meldingDagen))
        _audit(con, g["id"], "beeld.opslag", _ip(request), project=str(pid), **body.model_dump())
    return overzicht(pid, g)


# ------------------------------------------------------------------ zelf streamen (24-12-2026)
# "als je een personeels account heb dan moet je met 1 knop kunnen gaan streamen" (Boaz).
# Geen bron aanmaken en geen link sturen: wie als personeel is ingelogd, krijgt bij elke
# start een eigen telefoonbron (één per persoon per evenement) met een verse zendsleutel.
# De meldkamer houdt het laatste woord: beeld moet aan staan voor het evenement.

from .opdrachten import personeel_gebruiker  # noqa: E402


def _kan_zelf(con, pid) -> tuple[bool, str | None]:
    p = con.execute("select p.status, coalesce(bp.aan, false) as aan from ssot.project p"
                    " left join sak.beeld_project bp on bp.project_id = p.id where p.id = %s", (pid,)).fetchone()
    if p is None or not p["aan"]:
        return False, "De meldkamer heeft camerabeeld niet aangezet voor dit evenement."
    if p["status"] != "Actief":
        return False, "Dit evenement staat niet op Actief."
    if instelling() is None:
        return False, "Er is nog geen mediadienst gekoppeld."
    return True, None


@router.get("/api/mobiel/beeld")
def mijn_beeld(g: dict = Depends(personeel_gebruiker)):
    """Per evenement: mag ik zenden? Staat beeld uit, dan toont de app de knop niet."""
    uit = []
    with pool().connection() as con:
        for p in g["plekken"]:
            kan, waarom = _kan_zelf(con, p["project_id"])
            aan = con.execute("select coalesce(aan, false) as aan from sak.beeld_project where project_id = %s",
                              (p["project_id"],)).fetchone()
            uit.append({"projectId": str(p["project_id"]), "aan": bool(aan and aan["aan"]), "kan": kan, "waarom": waarom})
    return {"evenementen": uit}


@router.post("/api/mobiel/beeld/{pid}/start")
def zelf_starten(pid: uuid.UUID, request: Request, g: dict = Depends(personeel_gebruiker)):
    plek = next((p for p in g["plekken"] if p["project_id"] == pid), None)
    if plek is None:
        raise HTTPException(403, {"fout": "Je werkt niet bij dit evenement."})
    sleutel = "beeld_" + secrets.token_urlsafe(32)
    with pool().connection() as con:
        kan, waarom = _kan_zelf(con, pid)
        if not kan:
            raise HTTPException(409, {"fout": waarom})
        naam = f"Telefoon {plek['roepnaam'] or g['naam']}"[:60]
        b = con.execute("select id, pad, geluid from sak.beeld_bron where project_id = %s and drager_id = %s"
                        " and soort = 'telefoon' and actief order by aangemaakt desc limit 1", (pid, g["id"])).fetchone()
        if b is None:
            bid, pad = uuid.uuid4(), f"t-{secrets.token_hex(5)}"
            con.execute("insert into sak.beeld_bron (id, project_id, naam, soort, positie, drager_id, pad, sleutel_hash,"
                        " aangemaakt_door, geluid) values (%s, %s, %s, 'telefoon', %s, %s, %s, %s, %s, true)",
                        (bid, pid, naam, plek["post"] or "", g["id"], pad, _hash(sleutel), g["id"]))
            geluid = True
        else:
            bid, pad, geluid = b["id"], b["pad"], b["geluid"]
            # Elke start een nieuwe sleutel: een oude link of een gestolen sleutel werkt dan niet meer.
            con.execute("update sak.beeld_bron set sleutel_hash = %s, naam = %s, positie = %s where id = %s",
                        (_hash(sleutel), naam, plek["post"] or "", bid))
        _audit(con, g["id"], "beeld.zelf_gestart", _ip(request), project=str(pid), bron=str(bid))
    return {"bron": str(bid), "naam": naam, "whip": _zenden(pad, sleutel)["whip"], "sleutel": sleutel, "geluid": geluid}
