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

Standaard per evenement UIT. Geluid: de telefoon-zender stuurt geen geluid en de
meldkamer speelt het niet af (AP: geen geluid tenzij noodzakelijk). SAK bewaart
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
    while not stop.is_set():
        if instelling() is not None:
            try:
                await asyncio.to_thread(ronde)
            except Exception as e:      # nooit de server laten vallen om camerabeeld
                print("Beeldcontrole mislukt:", repr(e), flush=True)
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
            "gestopt": t(r["gestopt_op"]), "gezien": r["gezien_op"] is not None, "gezienDoor": r.get("kijker"),
            "gezienOp": t(r["gezien_op"])}


_BRONNEN = ("select b.*, g.naam as drager, pe.roepnaam, k.naam as kijker from sak.beeld_bron b"
            " left join auth.gebruiker g on g.id = b.drager_id"
            " left join sak.personeel pe on pe.gebruiker_id = b.drager_id and pe.project_id = b.project_id"
            " left join auth.gebruiker k on k.id = b.gezien_door")


@router.get("/api/sak/beeld/{pid}")
def overzicht(pid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        p = con.execute("select p.id, p.naam, p.status, coalesce(bp.aan, false) as aan from ssot.project p"
                        " left join sak.beeld_project bp on bp.project_id = p.id where p.id = %s", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Onbekend evenement."})
        bronnen = con.execute(f"{_BRONNEN} where b.project_id = %s order by b.actief desc, b.live desc,"
                              " b.soort, b.naam", (pid,)).fetchall()
        dienst = _dienst_stand(con)
    return {"project": {"id": str(p["id"]), "naam": p["naam"], "actief": p["status"] == "Actief"},
            "aan": p["aan"], "mediadienst": dienst, "bronnen": [_bron(b) for b in bronnen],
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
        con.execute("insert into sak.beeld_bron (id, project_id, naam, soort, positie, drager_id, pad, sleutel_hash,"
                    " aangemaakt_door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (bid, pid, naam, body.soort, " ".join(body.positie.split()), body.dragerId, pad, _hash(sleutel),
                     g["id"]))
        _audit(con, g["id"], "beeld.bron", _ip(request), project=str(pid), bron=str(bid), naam=naam, soort=body.soort)
    return {"id": str(bid), "naam": naam, "pad": pad, "sleutel": sleutel, "zenden": _zenden(pad, sleutel)}


class Wijzig(BaseModel):
    naam: str = Field(min_length=1, max_length=60)
    positie: str = Field(default="", max_length=80)
    dragerId: uuid.UUID | None = None


@router.put("/api/sak/beeld/bronnen/{bid}")
def wijzig(bid: uuid.UUID, body: Wijzig, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        b = con.execute("select project_id from sak.beeld_bron where id = %s", (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Onbekende bron."})
        _check_drager(con, b["project_id"], body.dragerId)
        con.execute("update sak.beeld_bron set naam = %s, positie = %s, drager_id = %s where id = %s",
                    (" ".join(body.naam.split()), " ".join(body.positie.split()), body.dragerId, bid))
        _audit(con, g["id"], "beeld.bron_gewijzigd", _ip(request), project=str(b["project_id"]), bron=str(bid))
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
    return {"whep": f"{c['adres']}/{b['pad']}/whep", "sleutel": sleutel,
            "geldigTot": (datetime.now(timezone.utc) + KIJK_GELDIG).isoformat()}
