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

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request, BackgroundTasks
from typing import Literal

from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .meldkamer import sak_gebruiker

router = APIRouter()

KIJK_GELDIG = timedelta(minutes=5)
_NL = __import__("zoneinfo").ZoneInfo("Europe/Amsterdam")
SCHIJF_KRAP_MB = 5000            # minder vrij op de beeldserver: rood in de meldkamer
STOKT = timedelta(minutes=3)     # live, maar zo lang geen nieuw opgeslagen stuk: het opslaan stokt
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
    # Terugspoelen (playback van MediaMTX) zit ook achter Caddy, op /playback.
    terug = os.environ.get("BEELD_PLAYBACK", "").strip().rstrip("/") or f"{adres}/playback"
    return {"adres": adres, "api": api, "sleutel": sleutel, "terug": terug}


def srt_wachtwoord() -> str:
    """SRT versleutelt met een wachtwoord (AES); hetzelfde staat op de mediadienst (MTX_PATHDEFAULTS_SRTPUBLISHPASSPHRASE).
    Leeg: SRT is onversleuteld en het camerakastje zendt niet (beeld nooit onversleuteld over internet)."""
    w = os.environ.get("BEELD_SRT_WACHTWOORD", "").strip()
    return w if 10 <= len(w) <= 79 else ""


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
    if body.action == "read" and body.user == "sak" and (body.ip or "") in ("127.0.0.1", "::1"):
        # De beeldserver zelf leest één live beeld voor een BOLO (bolo.sh, beeld_bolo.py): alleen vanaf
        # de eigen machine, met de dienstsleutel. Elke BOLO staat zelf in het logboek (beeld.bolo_gestart).
        if hmac.compare_digest(body.password, instelling()["sleutel"]):
            return {"ok": True}
        raise HTTPException(401, {"fout": "Nee."})
    if body.action == "api" and body.user == "sak":
        # SAK zelf vraagt elke 10 s welke paden live zijn (ronde()).
        if hmac.compare_digest(body.password, instelling()["sleutel"]):
            return {"ok": True}
        raise HTTPException(401, {"fout": "Nee."})
    # playback: terugspoelen in wat er de laatste tijd op de schijf van de beeldserver staat; zelfde
    # kijksleutel als live kijken, en ook elke keer in het logboek (beeld.verbonden, protocol playback).
    if body.action == "publish" and body.user == "kastje":
        # Het camerakastje zendt de camera's die bij hem horen (camera_kastje.py), met zijn eigen sleutel.
        from .camera_kastje import mag_zenden
        if mag_zenden(body.path, body.password or ""):
            return {"ok": True}
        raise HTTPException(401, {"fout": "Nee."})
    if body.action not in ("publish", "read", "playback") or not sleutel or not body.path:
        raise HTTPException(401, {"fout": "Nee."})
    with pool().connection() as con:
        b = con.execute(
            "select b.*, coalesce(bp.aan, false) as aan, p.status from sak.beeld_bron b"
            " join ssot.project p on p.id = b.project_id"
            " left join sak.beeld_project bp on bp.project_id = b.project_id where b.pad = %s", (body.path,)).fetchone()
        if b is None or not b["actief"] or not b["aan"] or b["status"] != "Actief":
            raise HTTPException(401, {"fout": "Nee."})
        if b["gepauzeerd"] and body.action in ("publish", "read"):
            raise HTTPException(401, {"fout": "Nee."})      # camera staat uit (Bediening); terugkijken mag
        if body.action == "publish" and b["geldig_tot"] is not None and b["geldig_tot"] <= datetime.now(timezone.utc):
            raise HTTPException(401, {"fout": "Nee."})      # een cameralink die verlopen is
        if body.action == "publish":
            if not hmac.compare_digest(_hash(sleutel), b["sleutel_hash"]):
                raise HTTPException(401, {"fout": "Nee."})
            return {"ok": True}
        k = con.execute("update sak.beeld_kijk set gebruikt = gebruikt + 1 where sleutel_hash = %s and bron_id = %s"
                        " and tot > now() returning gebruiker_id", (_hash(sleutel), b["id"])).fetchone()
        if k is None:
            raise HTTPException(401, {"fout": "Nee."})
        _audit(con, k["gebruiker_id"], "beeld.verbonden", body.ip or _ip(request), project=str(b["project_id"]),
               bron=str(b["id"]), protocol="playback" if body.action == "playback" else body.protocol)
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


# Soort zender (zoals MediaMTX hem noemt) -> het stuk van de API om hem eraf te halen.
_SCHOP = {"webRTCSession": "webrtcsessions", "rtspSession": "rtspsessions", "rtspsSession": "rtspssessions",
          "rtmpConn": "rtmpconns", "rtmpsConn": "rtmpsconns", "srtConn": "srtconns"}


def _api(c: dict, pad: str, methode: str = "GET") -> dict:
    req = urllib.request.Request(f"{c['api']}{pad}", method=methode, data=b"" if methode == "POST" else None)
    req.add_header("Authorization", "Basic " + base64.b64encode(f"sak:{c['sleutel']}".encode()).decode())
    with urllib.request.urlopen(req, timeout=4) as r:
        return json.loads(r.read() or b"{}")


def _schop_eraf(c: dict, pad: str) -> None:
    """Haalt de zender van dit pad af. MediaMTX vraagt alleen bij het verbinden of het mag;
    een ingetrokken of verlopen link moet ook een lopende uitzending stoppen."""
    bron = (_api(c, f"/v3/paths/get/{pad}").get("source") or {})
    soort = _SCHOP.get(bron.get("type", ""))
    if soort and bron.get("id"):
        _api(c, f"/v3/{soort}/kick/{bron['id']}", "POST")


def ronde(vrager=None, schopper=None) -> dict:
    """Zet `live` gelijk aan wat de mediadienst zegt, en haalt zenders eraf die niet
    (meer) mogen: bron ingetrokken of cameralink verlopen. `vrager`/`schopper` zijn voor de tests."""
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
        weg = {r["pad"] for r in con.execute(
            "select b.pad from sak.beeld_bron b left join sak.beeld_kastje k on k.id = b.kastje_id"
            " where b.pad = any(%s) and (not b.actief or b.gepauzeerd or b.geldig_tot <= now() or k.actief is false)",
            (list(live),)).fetchall()}
    for pad in sorted(weg):
        try:
            (schopper or _schop_eraf)(c, pad)
        except Exception as e:      # volgende ronde opnieuw
            print("Zender eraf halen mislukt:", pad, repr(e), flush=True)
    return {"bereikbaar": True, "live": sorted(live), "eraf": sorted(weg)}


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
    uit = {"stand": "ok", "adres": c["adres"], "gecontroleerd": d["gecontroleerd"].isoformat()}
    if d.get("vrij_mb") is not None and d["vrij_op"] and nu - d["vrij_op"] < timedelta(minutes=15):
        uit["schijfVrijMb"] = d["vrij_mb"]
        if d["vrij_mb"] < SCHIJF_KRAP_MB:
            uit["schijf"] = "krap"
    return uit


def _bron(r: dict) -> dict:
    def t(x):
        return x.isoformat() if x else None
    return {"id": str(r["id"]), "naam": r["naam"], "soort": r["soort"], "positie": r["positie"], "pad": r["pad"],
            "dragerId": str(r["drager_id"]) if r["drager_id"] else None, "drager": r.get("drager"),
            "roepnaam": r.get("roepnaam"), "actief": r["actief"], "live": r["live"], "liveSinds": t(r["live_sinds"]),
            "gestopt": t(r["gestopt_op"]), "geluid": r["geluid"], "aan": not r["gepauzeerd"], "ai": r["ai_mee"], "gezien": r["gezien_op"] is not None, "gezienDoor": r.get("kijker"),
            "gezienOp": t(r["gezien_op"]), "geldigTot": t(r.get("geldig_tot")),
            "uitgenodigd": ("…" + r["uitgenodigd"][-4:]) if r.get("uitgenodigd") else None,
            # Via de QR-code: de naam vulde die persoon zelf in, niemand heeft hem gecontroleerd.
            "viaQr": str(r["qr_id"]) if r.get("qr_id") else None,
            "opslag": _opslag_stand(r), **_kastje_velden(r)}


def _kastje_velden(r: dict) -> dict:
    """Vaste camera via het camerakastje (camera_kastje.py): waar het kastje de camera leest, wat het
    laatst meldde en de uitslag van "Test verbinding". Het wachtwoord nooit, alleen of het er is."""
    if not r.get("kastje_id"):
        return {"kastje": None}
    from .camera_kastje import ONLINE
    nu = datetime.now(timezone.utc)
    t = lambda x: x.isoformat() if x else None     # noqa: E731
    return {"kastje": {"id": str(r["kastje_id"]), "naam": r.get("kastje_naam"), "gezien": t(r.get("kastje_gezien")),
                       "online": bool(r.get("kastje_gezien") and nu - r["kastje_gezien"] < ONLINE)},
            "lan": {"merk": r["lan_merk"], "adres": r["lan_adres"], "poort": r["lan_poort"], "pad": r["lan_pad"],
                    "gebruiker": r["lan_gebruiker"], "wachtwoord": r["lan_geheim"] is not None},
            "kastjeStand": r["kastje_stand"], "kastjeStandOp": t(r["kastje_stand_op"]),
            "test": {"gevraagd": t(r["test_gevraagd"]), "uitslag": r["test_uitslag"], "op": t(r["test_op"])}}


def _opslag_stand(r: dict) -> str | None:
    """Wordt wat live binnenkomt ook echt bewaard? 'stokt' als een bron al even live is maar er
    geen nieuw stuk bijkwam (uploaden vast, schijf vol, beeldserver oud): rood, nooit stil."""
    if not r.get("live") or not r.get("opslaan_aan") or objectopslag.instelling() is None:
        return None
    nu = datetime.now(timezone.utc)
    if not r["live_sinds"] or nu - r["live_sinds"] < STOKT:
        return "ok"
    laatste = r.get("laatste_stuk")
    return "ok" if laatste and nu - laatste < STOKT else "stokt"


_BRONNEN = ("select b.*, g.naam as drager, pe.roepnaam, k.naam as kijker, kj.naam as kastje_naam, kj.laatst_gezien as kastje_gezien,"
            " (select max(o.gemaakt) from sak.beeld_opname o where o.bron_id = b.id and o.stand = 'klaar') as laatste_stuk,"
            " coalesce(bp.opslaan, true) and coalesce(bp.aan, false) as opslaan_aan from sak.beeld_bron b"
            " left join sak.beeld_project bp on bp.project_id = b.project_id"
            " left join auth.gebruiker g on g.id = b.drager_id"
            " left join sak.personeel pe on pe.gebruiker_id = b.drager_id and pe.project_id = b.project_id"
            " left join auth.gebruiker k on k.id = b.gezien_door"
            " left join sak.beeld_kastje kj on kj.id = b.kastje_id")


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
    lan: dict | None = None         # vaste camera via het camerakastje: camera_kastje.Lan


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
            "srt": f"srt://{host}:8890?streamid=publish:{pad}:sak:{sleutel}" + (f"&passphrase={srt}&pbkeylen=16" if (srt := srt_wachtwoord()) else ""),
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
        if body.lan is not None:
            # In dezelfde transactie: een fout in het adres of het kastje laat geen halve camera achter.
            from .camera_kastje import Lan, zet_lan
            if body.soort != "vast":
                raise HTTPException(422, {"fout": "Alleen een vaste camera gaat via het kastje."})
            try:
                lan = Lan(**body.lan)
            except ValueError as e:
                raise HTTPException(422, {"fout": "Het adres van de camera klopt niet: " + str(e).splitlines()[0]})
            zet_lan(con, {"id": bid, "project_id": pid}, lan, g, _ip(request))
    return {"id": str(bid), "naam": naam, "soort": body.soort, "pad": pad, "sleutel": sleutel, "zenden": _zenden(pad, sleutel),
            "kastje": body.lan is not None}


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


class Zet(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    aan: bool | None = None
    geluid: bool | None = None
    ai: bool | None = None


@router.put("/api/sak/beeld/{pid}/bronnen")
def zet_bronnen(pid: uuid.UUID, body: Zet, request: Request, taken: BackgroundTasks, g: dict = Depends(meldkamer)):
    """Eén of meer camera's tegelijk aan/uit, geluid toestaan, meedoen met AI (Bediening).
    Elke camera krijgt een eigen regel in het logboek. AI per camera: alleen de beheerder,
    net als AI voor het evenement."""
    zet = {k: v for k, v in (("aan", body.aan), ("geluid", body.geluid), ("ai", body.ai)) if v is not None}
    if not zet:
        raise HTTPException(422, {"fout": "Kies wat je wilt zetten: aan, geluid of AI."})
    if "ai" in zet and g.get("sakRol") != "beheerder":
        raise HTTPException(403, {"fout": "Alleen de beheerder kiest welke camera's meedoen met AI."})
    ids = list(dict.fromkeys(body.ids))
    with pool().connection() as con:
        n = con.execute("select count(*) as n from sak.beeld_bron where project_id = %s and id = any(%s) and actief",
                        (pid, ids)).fetchone()["n"]
        if n != len(ids):
            raise HTTPException(422, {"fout": "Een van die camera's hoort niet (meer) bij dit evenement."})
        kolom = {"aan": ("gepauzeerd", lambda v: not v), "geluid": ("geluid", bool), "ai": ("ai_mee", bool)}
        sets = ", ".join(f"{kolom[k][0]} = %s" for k in zet)
        con.execute(f"update sak.beeld_bron set {sets} where id = any(%s)", (*[kolom[k][1](v) for k, v in zet.items()], ids))
        for bid in ids:
            _audit(con, g["id"], "beeld.bron_gezet", _ip(request), project=str(pid), bron=str(bid), **zet)
        live = [r["pad"] for r in con.execute("select pad from sak.beeld_bron where id = any(%s) and live", (ids,)).fetchall()]
    c = instelling()
    if zet.get("aan") is False and c is not None:
        # Een lopende uitzending meteen eraf, niet pas bij de volgende ronde (die doet het anders alsnog).
        for pad in live:
            taken.add_task(_schop_veilig, c, pad)
    return overzicht(pid, g)


def _schop_veilig(c: dict, pad: str) -> None:
    try:
        _schop_eraf(c, pad)
    except Exception as e:      # de ronde probeert het opnieuw
        print("Zender eraf halen mislukt:", pad, repr(e), flush=True)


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
        if b["gepauzeerd"]:
            raise HTTPException(409, {"fout": "Deze camera staat uit (Bediening)."})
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
            # Terugspoelen: <terug>/get?path=<pad>&start=…&duration=…&format=mp4&sleutel=<sleutel>
            "terug": c["terug"], "pad": b["pad"],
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
    vrij_mb: int | None = Field(default=None, ge=0)      # vrije schijf op de beeldserver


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
    if body.vrij_mb is not None:
        with pool().connection() as con:
            con.execute("insert into sak.beeld_dienst (id, vrij_mb, vrij_op) values (true, %s, now())"
                        " on conflict (id) do update set vrij_mb = excluded.vrij_mb, vrij_op = now()", (body.vrij_mb,))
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
    # Vijfde: het begin volgens de klok van de beeldserver (NTP), niet van de telefoon. opslaan.sh zet
    # het als creation_time in de mp4 zelf, zodat datum en tijd ook in een losse download kloppen.
    return (f"bewaar\n{oid}\n{objectopslag.link(s3, 'PUT', sleutel, 900)}\n"
            f"{'met-geluid' if b['geluid'] else 'zonder-geluid'}\n"
            f"{begin.astimezone(timezone.utc):%Y-%m-%dT%H:%M:%S.%f}Z\n")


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
    with pool().connection() as con:
        knip = con.execute("select id, sleutel from sak.beeld_export where stand <> 'verwijderd'"
                           " and bewaren_tot < now() order by bewaren_tot limit 200").fetchall()
    for r in knip:
        try:
            (verwijderaar or (lambda k: objectopslag.verwijder(s3, k)))(r["sleutel"])
        except Exception as e:
            print("Knipsel verwijderen mislukt:", repr(e), flush=True)
            continue
        with pool().connection() as con:
            con.execute("update sak.beeld_export set stand = 'verwijderd', verwijderd_op = now() where id = %s", (r["id"],))
            _audit(con, None, "beeld.knip_verwijderd", "", export=str(r["id"]))
    # Plaatjes van AI-treffers (beeld_ai.py) gaan mee met de opname waar ze uit komen, net als
    # wat er in die opname gezegd werd (uitgeschreven voor zoeken op wat er gezegd wordt).
    with pool().connection() as con:
        con.execute("delete from sak.beeld_transcript t using sak.beeld_opname o where o.id = t.opname_id"
                    " and o.stand = 'verwijderd'")
        ai = con.execute("select b.zoek_id, b.nr, b.sleutel from sak.beeld_zoek_beeld b join sak.beeld_opname o"
                         " on o.id = b.opname_id where o.stand = 'verwijderd' and b.stand <> 'weg' limit 500").fetchall()
        # Een afgelopen zoekopdracht houdt alleen de plaatjes van treffers. Wat een mislukte stap al
        # uploadde, of wat niet meer bekeken werd (storing, limiet, gestopt), gaat ook weg.
        ai += con.execute("select b.zoek_id, b.nr, b.sleutel from sak.beeld_zoek_beeld b join sak.beeld_zoek z on z.id = b.zoek_id"
                          " where z.stand in ('klaar', 'mislukt', 'limiet', 'gestopt') and z.klaar_op < now() - interval '5 minutes'"
                          " and b.stand <> 'weg' and not exists (select 1 from sak.beeld_treffer t where t.zoek_id = b.zoek_id and t.nr = b.nr)"
                          " limit 500").fetchall()
    for r in ai:
        try:
            (verwijderaar or (lambda k: objectopslag.verwijder(s3, k)))(r["sleutel"])
        except Exception as e:
            print("Zoekbeeld verwijderen mislukt:", repr(e), flush=True)
            continue
        with pool().connection() as con:
            con.execute("update sak.beeld_zoek_beeld set stand = 'weg' where zoek_id = %s and nr = %s", (r["zoek_id"], r["nr"]))
    from .beeld_bolo import opruimen as bolo_opruimen
    with pool().connection() as con:
        bolo_opruimen(con, s3, verwijderaar)
    return len(rijen) + len(knip)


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
                            " where o.bron_id = %s and o.stand <> 'verwijderd' and o.bewaren_tot > now()"
                            " order by o.begin_op desc limit 300",
                            (bid,)).fetchall()
    return {"opnames": [_opname(r) for r in rijen], "opslag": objectopslag.instelling() is not None}


def _bekijk_extra(bestand: str, soort: str, bekijken: bool) -> dict:
    """Downloaden (bijlage) of bekijken in de app (inline). Bij bekijken een vaste soort, want de
    opslag kent het bestand soms als application/octet-stream en dan speelt Safari het niet af."""
    if not bekijken:
        return {"response-content-disposition": f'attachment; filename="{bestand}"'}
    return {"response-content-disposition": f'inline; filename="{bestand}"', "response-content-type": soort}


# Bekijken in de app (Boaz 24-12-2026: "we kunnen de beelden niet bekijken in de app"): dezelfde
# link als downloaden, maar inline en langer geldig, want een speler vraagt het bestand in stukjes
# op (Range) zolang je kijkt en spoelt. In het logboek als beeld.bekeken, los van gedownload.
BEKIJK_S = 1800


@router.get("/api/sak/beeld/opnames/{oid}/download")
def download(oid: uuid.UUID, request: Request, bekijken: bool = False, g: dict = Depends(meldkamer)):
    s3 = objectopslag.instelling()
    with pool().connection() as con:
        r = con.execute("select o.*, b.naam from sak.beeld_opname o join sak.beeld_bron b on b.id = o.bron_id"
                        " where o.id = %s", (oid,)).fetchone()
        if r is None or r["stand"] != "klaar" or r["bewaren_tot"] <= datetime.now(timezone.utc):
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        if s3 is None:
            raise HTTPException(409, {"fout": "Er is geen objectopslag gekoppeld."})
        _audit(con, g["id"], "beeld.bekeken" if bekijken else "beeld.gedownload", _ip(request),
               project=str(r["project_id"]), opname=str(oid))
    naam = _re.sub(r"[^A-Za-z0-9-]+", "-", r["naam"]).strip("-") or "beeld"
    # Nederlandse tijd in de naam (zo leest de meldkamer hem); de mp4 draagt zelf de tijd in UTC.
    bestand = f"{naam}_{r['begin_op'].astimezone(_NL):%Y-%m-%d_%H-%M-%S}.mp4"
    return RedirectResponse(objectopslag.link(s3, "GET", r["sleutel"], BEKIJK_S if bekijken else 300,
                                              extra=_bekijk_extra(bestand, "video/mp4", bekijken)),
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


# ------------------------------------------------------------------ zelf wissen (24-12-2026)
# "ik kan zelf de beelden ook gewoon wissen. als er niets mee aan de hand is." (Boaz)
# Alleen de beheerder, met een bevestiging, en het logboek legt vast wie wat wanneer wiste.
# Een grote wisactie (camera, evenement) slaat beeld over dat aan een melding hangt; één
# opname bij een melding wis je alleen met een tweede, eigen bevestiging. Wissen zet de
# termijn op nu: de opruimronde haalt het uit de objectopslag, zoals na de gewone termijn.
# Een stuk dat nog wordt geüpload gaat niet mee (anders blijft het in de opslag staan).

class Wissen(BaseModel):
    bevestigd: bool = False
    ookBijMelding: bool = False


def _beheerder(g: dict) -> None:
    if g.get("sakRol") != "beheerder":
        raise HTTPException(403, {"fout": "Alleen de beheerder kan beeld wissen."})


def _wis(con, g, request, waar: str, waarde, scope: dict, ook_melding: bool) -> dict:
    """`waar` is een vaste SQL-voorwaarde op o (opname); nooit tekst van buiten."""
    nu = datetime.now(timezone.utc) - timedelta(seconds=1)
    overgeslagen = con.execute(f"select count(*) as n from sak.beeld_opname o where {waar}"
                               " and o.stand = 'klaar' and o.bewaren_tot > now() and o.melding_id is not null", (waarde,)).fetchone()["n"]
    melding = "" if ook_melding else " and o.melding_id is null"
    gewist = con.execute(f"update sak.beeld_opname o set bewaren_tot = %s where {waar} and o.stand = 'klaar' and o.bewaren_tot > now(){melding}"
                         " returning o.id", (nu, waarde)).fetchall()
    # Knipsels (video en foto) zijn afgeleid beeld: die gaan mee, behalve bij een enkele opname.
    knip = []
    if "bron_id" in waar or "project_id" in waar:
        knip = con.execute(f"update sak.beeld_export o set bewaren_tot = %s where {waar}"
                           " and o.stand in ('klaar', 'mislukt') and o.bewaren_tot > now() returning o.id", (nu, waarde)).fetchall()
    _audit(con, g["id"], "beeld.gewist", _ip(request), **scope, opnames=len(gewist), knipsels=len(knip),
           overgeslagen_melding=0 if ook_melding else overgeslagen)
    return {"gewist": len(gewist), "knipsels": len(knip), "overgeslagenMelding": 0 if ook_melding else overgeslagen}


def _wis_meteen(bt: BackgroundTasks) -> None:
    bt.add_task(lambda: [opruimen() for _ in range(5)])   # 200 per ronde; de lus haalt de rest later


@router.post("/api/sak/beeld/opnames/{oid}/wissen")
def wis_opname(oid: uuid.UUID, body: Wissen, request: Request, bt: BackgroundTasks, g: dict = Depends(meldkamer)):
    _beheerder(g)
    if not body.bevestigd:
        raise HTTPException(422, {"fout": "Bevestig eerst dat je deze opname wilt wissen."})
    with pool().connection() as con:
        r = con.execute("select * from sak.beeld_opname where id = %s", (oid,)).fetchone()
        if r is None or r["stand"] == "verwijderd":
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        if r["stand"] != "klaar":
            raise HTTPException(409, {"fout": "Deze opname wordt nog opgeslagen; wis hem als hij klaar is."})
        if r["melding_id"] and not body.ookBijMelding:
            raise HTTPException(409, {"fout": "Deze opname hangt aan een melding. Bevestig apart dat hij toch weg mag.",
                                      "melding": True})
        uit = _wis(con, g, request, "o.id = %s", oid, {"project": str(r["project_id"]), "opname": str(oid),
                                                       "melding": str(r["melding_id"]) if r["melding_id"] else None},
                   body.ookBijMelding)
    _wis_meteen(bt)
    return uit


@router.post("/api/sak/beeld/bronnen/{bid}/wissen")
def wis_bron(bid: uuid.UUID, body: Wissen, request: Request, bt: BackgroundTasks, g: dict = Depends(meldkamer)):
    _beheerder(g)
    if not body.bevestigd:
        raise HTTPException(422, {"fout": "Bevestig eerst dat je het beeld van deze camera wilt wissen."})
    with pool().connection() as con:
        b = con.execute("select project_id, naam from sak.beeld_bron where id = %s", (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Deze camera is er niet."})
        uit = _wis(con, g, request, "o.bron_id = %s", bid,
                   {"project": str(b["project_id"]), "bron": str(bid), "naam": b["naam"]}, False)
    _wis_meteen(bt)
    return uit


@router.post("/api/sak/beeld/{pid}/wissen")
def wis_evenement(pid: uuid.UUID, body: Wissen, request: Request, bt: BackgroundTasks, g: dict = Depends(meldkamer)):
    _beheerder(g)
    if not body.bevestigd:
        raise HTTPException(422, {"fout": "Bevestig eerst dat je al het beeld van dit evenement wilt wissen."})
    with pool().connection() as con:
        uit = _wis(con, g, request, "o.project_id = %s", pid, {"project": str(pid), "evenement": True}, False)
    _wis_meteen(bt)
    return uit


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


# ------------------------------------------------------------------ cameralink via WhatsApp

CAMERA_SJABLOON = "sak_camera"


class Uitnodigen(BaseModel):
    id: uuid.UUID                                  # van het bericht: opnieuw versturen = één uitnodiging
    contact: uuid.UUID | None = None               # een WhatsApp-contact uit de lijst van het evenement
    telefoon: str | None = Field(default=None, max_length=30)
    naam: str = Field(default="", max_length=50)
    minuten: int = Field(default=120, ge=15, le=720)
    geluid: bool = True                            # mag wie zendt de microfoon delen (hij kiest het zelf ook)


def _basis(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}"


@router.post("/api/sak/beeld/{pid}/uitnodigen")
def uitnodigen(pid: uuid.UUID, body: Uitnodigen, request: Request, g: dict = Depends(meldkamer)):
    """De meldkamer stuurt iemand een cameralink via WhatsApp. Per ontvanger een eigen
    bron en sleutel, tijdelijk (`minuten`) en in te trekken; een doorgestuurde link
    werkt dus hooguit tot de tijd om is, en alleen als die ene bron."""
    from . import whatsapp
    from .whatsapp_taken import _evenement, _gesprek_met, nummer
    if not whatsapp.aangesloten():
        raise HTTPException(503, {"fout": "WhatsApp is nog niet aangesloten. Zie Beheer → WhatsApp."})
    if instelling() is None:
        raise HTTPException(409, {"fout": "Er is nog geen mediadienst gekoppeld."})
    sleutel = "beeld_" + secrets.token_urlsafe(32)
    with pool().connection() as con:
        oud = con.execute("select b.* from sak.gesprek_bericht m join sak.beeld_bron b on b.gesprek_id = m.gesprek_id"
                          " where m.id = %s and b.project_id = %s order by b.aangemaakt desc limit 1",
                          (body.id, pid)).fetchone()
        if oud is not None:        # dezelfde klik nog eens (verbinding weg): niets dubbel
            return {"bron": _bron(oud), "status": "verstuurd"}
        kan, waarom = _kan_zelf(con, pid)
        if not kan:
            raise HTTPException(409, {"fout": waarom})
        contact_id = None
        if body.contact:
            c = con.execute("select * from sak.whatsapp_contact where id = %s and project_id = %s",
                            (body.contact, pid)).fetchone()
            if c is None:
                raise HTTPException(404, {"fout": "Dit contact bestaat niet (meer)."})
            if c["afgemeld"]:
                raise HTTPException(409, {"fout": f"{c['naam']} heeft zich afgemeld voor WhatsApp."})
            tel, naam, contact_id = c["telefoon"], c["naam"], c["id"]
        else:
            tel, naam = nummer(body.telefoon or ""), " ".join(body.naam.split())
            if not naam:
                raise HTTPException(422, {"fout": "Geef een naam: die staat op de tegel in de meldkamer."})
        gs = _gesprek_met(con, pid, tel, naam, contact_id, "personeel" if contact_id else "bericht")
        if gs["project_id"] != pid:
            raise HTTPException(409, {"fout": "Met dit nummer loopt al een gesprek bij een ander evenement. Sluit dat eerst."})
        tot = con.execute("select now() + make_interval(mins => %s) as t", (body.minuten,)).fetchone()["t"]
        tot_tekst = tot.astimezone(_NL).strftime("%H:%M")
        link = f"{_basis(request)}/sak/beeld/c/{sleutel}"
        ev = _evenement(con, pid) or "het evenement"
        tekst = (f"De meldkamer van de beveiliging bij {ev} vraagt je om live beeld te delen met je telefooncamera. "
                 f"Open deze link: {link}\n\nDe link werkt tot {tot_tekst} en is alleen voor jou: stuur hem niet door. "
                 "Je kiest zelf of je geluid meestuurt.")
        # Mag WhatsApp het? Zo niet: de fout, en niets aangemaakt (de transactie rolt terug).
        payload = whatsapp.klaarzetten(con, gs, tekst, voorkeur=CAMERA_SJABLOON, params=[ev, tot_tekst], knop=sleutel)
        # Hetzelfde nummer opnieuw: dezelfde bron, nieuwe sleutel. De vorige link is daarmee dood.
        b = con.execute("select id, pad from sak.beeld_bron where project_id = %s and uitgenodigd = %s and actief"
                        " order by aangemaakt desc limit 1", (pid, tel)).fetchone()
        bnaam = f"Telefoon {naam}"[:60]
        if b is None:
            bid, pad = uuid.uuid4(), f"t-{secrets.token_hex(5)}"
            con.execute("insert into sak.beeld_bron (id, project_id, naam, soort, positie, pad, sleutel_hash, aangemaakt_door,"
                        " geluid, geldig_tot, uitgenodigd, gesprek_id) values (%s, %s, %s, 'telefoon', '', %s, %s, %s, %s, %s, %s, %s)",
                        (bid, pid, bnaam, pad, _hash(sleutel), g["id"], body.geluid, tot, tel, gs["id"]))
        else:
            bid = b["id"]
            con.execute("update sak.beeld_bron set sleutel_hash = %s, geldig_tot = %s, geluid = %s, gesprek_id = %s,"
                        " naam = %s where id = %s", (_hash(sleutel), tot, body.geluid, gs["id"], bnaam, bid))
        con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, door, tekst, status)"
                    " values (%s, %s, 'uit', %s, %s, 'wacht')", (body.id, gs["id"], g["id"], tekst.replace(sleutel, "…")))
        con.execute("update sak.gesprek set gelezen_tot = now() where id = %s", (gs["id"],))
        _audit(con, g["id"], "beeld.uitgenodigd", _ip(request), project=str(pid), bron=str(bid), gesprek=str(gs["id"]),
               contact=str(contact_id) if contact_id else None, tot=tot.isoformat(), geluid=body.geluid)
        r = con.execute(_BRONNEN + " where b.id = %s", (bid,)).fetchone()
    whatsapp.verstuur_later(body.id, payload)
    return {"bron": _bron(r), "status": "wacht"}


class Link(BaseModel):
    sleutel: str = Field(min_length=10, max_length=100)


@router.post("/api/beeld/link")
def link_openen(body: Link):
    """De pagina achter een cameralink: waar zend ik heen, en mag het nog? Zonder inloggen;
    de sleutel in de link is het bewijs. POST, zodat de sleutel niet in een adresregel of log staat."""
    with pool().connection() as con:
        b = con.execute("select b.*, coalesce(bp.aan, false) as aan, p.status from sak.beeld_bron b"
                        " join ssot.project p on p.id = b.project_id"
                        " left join sak.beeld_project bp on bp.project_id = b.project_id where b.sleutel_hash = %s",
                        (_hash(body.sleutel),)).fetchone()
    if b is None or not b["actief"]:
        raise HTTPException(410, {"fout": "Deze cameralink is ingetrokken of vervangen door een nieuwe. Vraag de meldkamer om een nieuwe link."})
    if b["geldig_tot"] is not None and b["geldig_tot"] <= datetime.now(timezone.utc):
        raise HTTPException(410, {"fout": "Deze cameralink is verlopen. Vraag de meldkamer om een nieuwe link."})
    if not b["aan"] or b["status"] != "Actief" or instelling() is None:
        raise HTTPException(409, {"fout": "De meldkamer kan nu geen beeld ontvangen. Probeer het later, of bel of app de meldkamer."})
    return {"naam": b["naam"], "whip": _zenden(b["pad"], body.sleutel)["whip"], "geluid": b["geluid"],
            "tot": b["geldig_tot"].isoformat() if b["geldig_tot"] else None}


# ------------------------------------------------------------------ QR-code voor een evenement

class NieuweQr(BaseModel):
    naam: str = Field(min_length=1, max_length=40)
    uren: int = Field(default=8, ge=1, le=24)
    maxZenders: int = Field(default=5, ge=1, le=20)


def _qr_uit(r: dict, con) -> dict:
    n = con.execute("select count(*) as n, count(*) filter (where live) as live from sak.beeld_bron"
                    " where qr_id = %s and actief", (r["id"],)).fetchone()
    return {"id": str(r["id"]), "naam": r["naam"], "maxZenders": r["max_zenders"], "tot": r["geldig_tot"].isoformat(),
            "ingetrokken": r["ingetrokken"].isoformat() if r["ingetrokken"] else None,
            "geldig": r["ingetrokken"] is None and r["geldig_tot"] > datetime.now(timezone.utc),
            "zenders": n["n"], "live": n["live"]}


@router.get("/api/sak/beeld/{pid}/qr")
def qr_lijst(pid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        rijen = con.execute("select * from sak.beeld_qr where project_id = %s and geldig_tot > now() - interval '1 day'"
                            " order by gemaakt desc limit 20", (pid,)).fetchall()
        return {"qr": [_qr_uit(r, con) for r in rijen]}


@router.post("/api/sak/beeld/{pid}/qr")
def qr_maken(pid: uuid.UUID, body: NieuweQr, request: Request, g: dict = Depends(meldkamer)):
    """De code staat alleen in dit antwoord (als link en als plaatje); SAK bewaart de hash.
    Kwijt? Maak een nieuwe en trek de oude in."""
    import io
    import segno
    code = "qr_" + secrets.token_urlsafe(18)
    qid = uuid.uuid4()
    with pool().connection() as con:
        kan, waarom = _kan_zelf(con, pid)
        if not kan:
            raise HTTPException(409, {"fout": waarom})
        con.execute("insert into sak.beeld_qr (id, project_id, naam, sleutel_hash, max_zenders, gemaakt_door, geldig_tot)"
                    " values (%s, %s, %s, %s, %s, %s, now() + make_interval(hours => %s))",
                    (qid, pid, " ".join(body.naam.split()), _hash(code), body.maxZenders, g["id"], body.uren))
        _audit(con, g["id"], "beeld.qr_gemaakt", _ip(request), project=str(pid), qr=str(qid), uren=body.uren,
               maxZenders=body.maxZenders)
        r = con.execute("select * from sak.beeld_qr where id = %s", (qid,)).fetchone()
        uit = _qr_uit(r, con)
    link = f"{_basis(request)}/sak/beeld/q/{code}"
    # Een los bestand: MET xmlns, anders tekent een <img> het niet (svg_inline laat hem weg).
    buf = io.BytesIO()
    segno.make(link, error="m").save(buf, kind="svg", scale=8, border=2, xmldecl=False, dark="#000", light="#fff")
    return uit | {"link": link, "svg": buf.getvalue().decode()}


@router.post("/api/sak/beeld/qr/{qid}/intrekken")
def qr_intrekken(qid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    """De code werkt niet meer, en wie ermee zendt gaat eraf (ronde, binnen ~10 s)."""
    with pool().connection() as con:
        r = con.execute("update sak.beeld_qr set ingetrokken = coalesce(ingetrokken, now()) where id = %s returning *",
                        (qid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Onbekende QR-code."})
        con.execute("update sak.beeld_bron set geldig_tot = least(coalesce(geldig_tot, now()), now()) where qr_id = %s", (qid,))
        _audit(con, g["id"], "beeld.qr_ingetrokken", _ip(request), project=str(r["project_id"]), qr=str(qid))
        return _qr_uit(r, con)


def _qr_geldig(con, code: str) -> dict:
    q = con.execute("select * from sak.beeld_qr where sleutel_hash = %s", (_hash(code),)).fetchone()
    if q is None or q["ingetrokken"]:
        raise HTTPException(410, {"fout": "Deze QR-code is ingetrokken. Vraag de meldkamer om een nieuwe."})
    if q["geldig_tot"] <= datetime.now(timezone.utc):
        raise HTTPException(410, {"fout": "Deze QR-code is verlopen. Vraag de meldkamer om een nieuwe."})
    kan, _ = _kan_zelf(con, q["project_id"])
    if not kan:
        raise HTTPException(409, {"fout": "De meldkamer kan nu geen beeld ontvangen. Probeer het later, of bel of app de meldkamer."})
    return q


class QrStart(BaseModel):
    code: str = Field(min_length=10, max_length=60)
    naam: str = Field(default="", max_length=40)
    sleutel: str | None = Field(default=None, max_length=100)    # opnieuw starten: dezelfde bron


@router.post("/api/beeld/qr")
def qr_openen(body: QrStart, request: Request):
    """Zonder naam: mag deze code nog (voor de pagina)? Met naam: een eigen bron met een eigen
    sleutel, zolang de code geldt. Wie opnieuw start (zelfde telefoon), houdt zijn bron."""
    with pool().connection() as con:
        q = _qr_geldig(con, body.code)
        uit = {"evenement": con.execute("select naam from ssot.project where id = %s", (q["project_id"],)).fetchone()["naam"],
               "tot": q["geldig_tot"].isoformat()}
        if body.sleutel:
            b = con.execute("select * from sak.beeld_bron where sleutel_hash = %s and qr_id = %s and actief",
                            (_hash(body.sleutel), q["id"])).fetchone()
            if b is not None:
                return uit | {"naam": b["naam"], "whip": _zenden(b["pad"], body.sleutel)["whip"], "sleutel": body.sleutel,
                              "geluid": b["geluid"]}
        naam = " ".join(body.naam.split())
        if not naam:
            return uit
        # Op slot: twee mensen die tegelijk scannen, tellen niet allebei onder de grens door.
        con.execute("select 1 from sak.beeld_qr where id = %s for update", (q["id"],))
        # Tegelijk: wie live is, of net begon (nog niet live); wie stopte, telt niet meer.
        n = con.execute("select count(*) as n from sak.beeld_bron where qr_id = %s and actief"
                        " and (live or aangemaakt > now() - interval '2 minutes')", (q["id"],)).fetchone()["n"]
        if n >= q["max_zenders"]:
            raise HTTPException(429, {"fout": f"Met deze QR-code zenden nu al {n} telefoons, het maximum. Probeer het zo opnieuw, of vraag de meldkamer om ruimte."})
        sleutel = "beeld_" + secrets.token_urlsafe(32)
        bid, pad = uuid.uuid4(), f"t-{secrets.token_hex(5)}"
        bnaam = f"{naam} (QR {q['naam']})"[:60]
        con.execute("insert into sak.beeld_bron (id, project_id, naam, soort, positie, pad, sleutel_hash, geluid, geldig_tot, qr_id)"
                    " values (%s, %s, %s, 'telefoon', %s, %s, %s, true, %s, %s)",
                    (bid, q["project_id"], bnaam, q["naam"], pad, _hash(sleutel), q["geldig_tot"], q["id"]))
        _audit(con, None, "beeld.qr_zender", _ip(request), project=str(q["project_id"]), qr=str(q["id"]), bron=str(bid),
               naam=naam)
    return uit | {"naam": bnaam, "whip": _zenden(pad, sleutel)["whip"], "sleutel": sleutel, "geluid": True}


# ------------------------------------------------------------------ knippen en foto's

MAX_KNIP = timedelta(hours=2)       # één uitsnede; langer = meer keer downloaden (schijf en tijd van de beeldserver)
# Een foto op 06:15:38 terwijl het stuk om 06:15:38,4 begint (de meldkamer kiest hele seconden):
# dan het eerste beeld van dat stuk, niet "geen beeld".
FOTO_SPEELRUIMTE = timedelta(seconds=2)
KLUS_VAST = timedelta(minutes=15)   # een klus die zo lang "bezig" is, is mislukt (beeldserver herstart)


# Rustige kopie: stabiliseren kost op de beeldserver ~50 s van één kern per minuut beeld (gemeten,
# 720p, vidstab), met lage voorrang naast het live beeld. Daarom hooguit 5 minuten per keer.
MAX_RUSTIG = timedelta(minutes=5)


class Knip(BaseModel):
    soort: Literal["video", "foto", "rustig"]
    van: datetime
    tot: datetime | None = None     # foto: leeg


def _export(r: dict) -> dict:
    nu = datetime.now(timezone.utc)
    stand = r["stand"]
    if stand == "bezig" and r["begonnen"] and nu - r["begonnen"] > KLUS_VAST:
        stand = "mislukt"
    return {"id": str(r["id"]), "soort": r["soort"], "van": r["van"].isoformat(), "tot": r["tot"].isoformat(),
            "stand": stand, "fout": r["fout"] if stand == "mislukt" else None, "bytes": r["bytes"],
            "gemaakt": r["gemaakt"].isoformat(), "bewarenTot": r["bewaren_tot"].isoformat(), "door": r.get("door")}


def _stukken(con, bid, van: datetime, tot: datetime) -> list[dict]:
    return con.execute("select * from sak.beeld_opname where bron_id = %s and stand = 'klaar' and bewaren_tot > now()"
                       " and begin_op < %s and begin_op + make_interval(secs => duur_ms / 1000.0) > %s"
                       " order by begin_op", (bid, tot, van)).fetchall()


@router.post("/api/sak/beeld/bronnen/{bid}/knippen")
def knippen(bid: uuid.UUID, body: Knip, request: Request, g: dict = Depends(meldkamer)):
    """Een stuk film (van-tot, ook over meerdere minuten heen) of één foto. De beeldserver maakt hem;
    de meldkamer ziet de stand bij de opnames en downloadt hem als hij klaar is."""
    if objectopslag.instelling() is None:
        raise HTTPException(409, {"fout": "Er is geen objectopslag gekoppeld."})
    van = body.van.astimezone(timezone.utc)
    tot = van if body.soort == "foto" else (body.tot or van).astimezone(timezone.utc)
    if body.soort in ("video", "rustig") and tot <= van:
        raise HTTPException(422, {"fout": "Het einde moet na het begin liggen."})
    if body.soort == "rustig" and tot - van > MAX_RUSTIG:
        raise HTTPException(422, {"fout": "Een rustige kopie is van hooguit 5 minuten: stabiliseren kost de beeldserver veel rekenwerk."})
    if tot - van > MAX_KNIP:
        raise HTTPException(422, {"fout": "Hooguit twee uur per keer. Knip het in delen."})
    with pool().connection() as con:
        b = con.execute("select project_id from sak.beeld_bron where id = %s", (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Onbekende bron."})
        stukken = _stukken(con, bid, van, van + FOTO_SPEELRUIMTE if body.soort == "foto" else tot)
        if not stukken:
            raise HTTPException(422, {"fout": "Er is geen opgeslagen beeld van deze bron in die tijd."})
        eid = uuid.uuid4()
        ext = "jpg" if body.soort == "foto" else "mp4"
        sleutel = f"export/{b['project_id']}/{bid}/{van:%Y-%m-%d}/{eid.hex}.{ext}"
        con.execute("insert into sak.beeld_export (id, bron_id, project_id, soort, van, tot, sleutel, gevraagd_door, bewaren_tot)"
                    " values (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (eid, bid, b["project_id"], body.soort, van, tot, sleutel, g["id"], max(x["bewaren_tot"] for x in stukken)))
        _audit(con, g["id"], "beeld.knip_gevraagd", _ip(request), project=str(b["project_id"]), bron=str(bid),
               export=str(eid), soort=body.soort, van=van.isoformat(), tot=tot.isoformat(),
               opnames=[str(x["id"]) for x in stukken])
        r = con.execute("select * from sak.beeld_export where id = %s", (eid,)).fetchone()
    return _export(r)


@router.post("/api/sak/beeld/opnames/{oid}/rustig")
def rustig_bij_bekijken(oid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    """De rustige kopie van één opname: bestaat hij al (of wordt hij gemaakt), dan die; anders vraagt
    SAK hem nu aan. De speler toont intussen het origineel en schakelt over als hij klaar is."""
    if objectopslag.instelling() is None:
        raise HTTPException(409, {"fout": "Er is geen objectopslag gekoppeld."})
    with pool().connection() as con:
        r = con.execute("select * from sak.beeld_export where opname_id = %s and soort = 'rustig'"
                        " and stand in ('wacht', 'bezig', 'klaar') and bewaren_tot > now()", (oid,)).fetchone()
        if r is not None:
            return _export(r)
        o = con.execute("select o.*, b.project_id from sak.beeld_opname o join sak.beeld_bron b on b.id = o.bron_id"
                        " where o.id = %s", (oid,)).fetchone()
        if o is None or o["stand"] != "klaar" or o["bewaren_tot"] <= datetime.now(timezone.utc):
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        eid = uuid.uuid4()
        van = o["begin_op"]
        tot = van + timedelta(milliseconds=o["duur_ms"])
        sleutel = f"export/{o['project_id']}/{o['bron_id']}/{van:%Y-%m-%d}/{eid.hex}.mp4"
        try:
            con.execute("insert into sak.beeld_export (id, bron_id, project_id, soort, van, tot, sleutel, gevraagd_door,"
                        " bewaren_tot, opname_id) values (%s, %s, %s, 'rustig', %s, %s, %s, %s, %s, %s)",
                        (eid, o["bron_id"], o["project_id"], van, tot, sleutel, g["id"], o["bewaren_tot"], oid))
        except psycopg.errors.UniqueViolation:     # twee kijkers tegelijk: die van de ander
            con.rollback()
            r = con.execute("select * from sak.beeld_export where opname_id = %s and soort = 'rustig'"
                            " and stand in ('wacht', 'bezig', 'klaar')", (oid,)).fetchone()
            return _export(r)
        _audit(con, g["id"], "beeld.rustig_gevraagd", _ip(request), project=str(o["project_id"]), opname=str(oid),
               export=str(eid))
        r = con.execute("select * from sak.beeld_export where id = %s", (eid,)).fetchone()
    return _export(r)


@router.get("/api/sak/beeld/knipsels/{eid}")
def knipsel(eid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        r = con.execute("select * from sak.beeld_export where id = %s", (eid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Onbekend knipsel."})
    return _export(r)


@router.get("/api/sak/beeld/bronnen/{bid}/knipsels")
def knipsels(bid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        rijen = con.execute("select e.*, u.naam as door from sak.beeld_export e left join auth.gebruiker u on u.id = e.gevraagd_door"
                            " where e.bron_id = %s and e.stand <> 'verwijderd' and e.bewaren_tot > now()"
                            " and e.opname_id is null"      # rustig bij bekijken: hoort bij de speler, niet in deze lijst
                            " order by e.gemaakt desc limit 50", (bid,)).fetchall()
    return {"knipsels": [_export(r) for r in rijen]}


@router.get("/api/sak/beeld/knipsels/{eid}/download")
def knipsel_download(eid: uuid.UUID, request: Request, bekijken: bool = False, g: dict = Depends(meldkamer)):
    s3 = objectopslag.instelling()
    with pool().connection() as con:
        r = con.execute("select e.*, b.naam from sak.beeld_export e join sak.beeld_bron b on b.id = e.bron_id where e.id = %s",
                        (eid,)).fetchone()
        if r is None or r["stand"] != "klaar" or r["bewaren_tot"] <= datetime.now(timezone.utc):
            raise HTTPException(404, {"fout": "Dit knipsel is er niet (meer)."})
        if s3 is None:
            raise HTTPException(409, {"fout": "Er is geen objectopslag gekoppeld."})
        _audit(con, g["id"], "beeld.knip_bekeken" if bekijken else "beeld.knip_gedownload", _ip(request),
               project=str(r["project_id"]), export=str(eid))
    naam = _re.sub(r"[^A-Za-z0-9-]+", "-", r["naam"]).strip("-") or "beeld"
    van = r["van"].astimezone(_NL)
    bestand = (f"{naam}_{van:%Y-%m-%d_%H-%M-%S}_tot_{r['tot'].astimezone(_NL):%H-%M-%S}{'_rustig' if r['soort'] == 'rustig' else ''}.mp4"
               if r["soort"] != "foto"
               else f"{naam}_foto_{van:%Y-%m-%d_%H-%M-%S}.jpg")
    soort = "image/jpeg" if r["soort"] == "foto" else "video/mp4"
    return RedirectResponse(objectopslag.link(s3, "GET", r["sleutel"], BEKIJK_S if bekijken else 300,
                                              extra=_bekijk_extra(bestand, soort, bekijken)),
                            status_code=302)


@router.get("/api/beeld/klus", response_class=PlainTextResponse)
def klus(dienst: str | None = None):
    """knippen.sh vraagt elke paar seconden of er werk is. Platte tekst, zodat de beeldserver
    geen JSON hoeft te lezen:
    klus / id / video|foto / begin in het eerste stuk (s) / duur (s) / tijd (ISO, UTC) / tekst op de foto /
    uploadlink / daarna per regel een downloadlink van een stuk, op volgorde. Of: "niets"."""
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    s3 = objectopslag.instelling()
    if s3 is None:
        return "niets\n"
    with pool().connection() as con:
        # Wat vastzit (beeldserver herstart midden in een klus), krijgt de stand mislukt.
        con.execute("update sak.beeld_export set stand = 'mislukt', fout = 'de beeldserver maakte hem niet af'"
                    " where stand = 'bezig' and begonnen < now() - %s", (KLUS_VAST,))
        r = con.execute("select e.*, b.naam from sak.beeld_export e join sak.beeld_bron b on b.id = e.bron_id"
                        # Foto's en uitsneden eerst: daar wacht iemand op; stabiliseren duurt langer.
                        " where e.stand = 'wacht' order by (e.soort = 'rustig'), e.gemaakt limit 1 for update of e skip locked").fetchone()
        if r is None:
            return "niets\n"
        einde = r["van"] + FOTO_SPEELRUIMTE if r["soort"] == "foto" else r["tot"]
        stukken = _stukken(con, r["bron_id"], r["van"], einde)
        if not stukken:
            con.execute("update sak.beeld_export set stand = 'mislukt', fout = 'de opnames zijn er niet meer' where id = %s",
                        (r["id"],))
            return "niets\n"
        con.execute("update sak.beeld_export set stand = 'bezig', begonnen = now() where id = %s", (r["id"],))
    begin = max(0.0, (r["van"] - stukken[0]["begin_op"]).total_seconds())
    # De duur is het beeld dat er tussen van en tot echt is: zat er een gat in (bron even weg),
    # dan telt dat niet mee, anders liep de uitsnede na het gat door tot voorbij "tot".
    duur = sum(max(0.0, (min(r["tot"], x["begin_op"] + timedelta(milliseconds=x["duur_ms"]))
                         - max(r["van"], x["begin_op"])).total_seconds()) for x in stukken)
    tekst = f"{r['naam']}  {r['van'].astimezone(_NL):%d-%m-%Y %H:%M:%S}"
    tekst = _re.sub(r"[^A-Za-z0-9 .:\-()]", "", tekst)[:80]       # veilig in een ffmpeg-filter
    regels = ["klus", str(r["id"]), r["soort"], f"{begin:.3f}", f"{duur:.3f}",
              f"{r['van'].astimezone(timezone.utc):%Y-%m-%dT%H:%M:%S}Z", tekst,
              objectopslag.link(s3, "PUT", r["sleutel"], 1800)]
    regels += [objectopslag.link(s3, "GET", x["sleutel"], 1800) for x in stukken]
    return "\n".join(regels) + "\n"


@router.post("/api/beeld/klus/{eid}/klaar")
def klus_klaar(eid: uuid.UUID, dienst: str | None = None, bytes: int = 0):
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    with pool().connection() as con:
        con.execute("update sak.beeld_export set stand = 'klaar', klaar_op = now(), bytes = %s where id = %s"
                    " and stand = 'bezig'", (max(0, bytes), eid))
    return {"ok": True}


class KlusFout(BaseModel):
    fout: str = Field(default="", max_length=300)


@router.post("/api/beeld/klus/{eid}/mislukt")
def klus_mislukt(eid: uuid.UUID, body: KlusFout, dienst: str | None = None):
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    with pool().connection() as con:
        con.execute("update sak.beeld_export set stand = 'mislukt', fout = %s where id = %s and stand = 'bezig'",
                    (body.fout or "onbekende fout op de beeldserver", eid))
    return {"ok": True}
