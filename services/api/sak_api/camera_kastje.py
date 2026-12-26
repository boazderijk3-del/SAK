"""Vaste camera's via het camerakastje (Boaz 26-12-2026).

Een Reolink, Hikvision of Dahua biedt zijn beeld aan op het netwerk ter plekke (RTSP) en zendt niet
zelf naar buiten. Het kastje (tools/camera-kastje, een Pi of oude laptop naast de router) doet dat:

1. In Camera toevoegen vult de meldkamer het adres van de camera op dat netwerk in, de poort, het pad
   van de stream, de gebruikersnaam en het wachtwoord. SAK bewaart het wachtwoord versleuteld met de
   hoofdsleutel (zoals Systeem): het kastje heeft het nodig, dus een hash kan niet. Het staat nooit in
   een antwoord aan de meldkamer, alleen óf het er is.
2. Het kastje haalt met één sleutel (één keer op het scherm, SAK bewaart de hash) elke paar seconden
   op welke camera's het moet lezen: GET /api/beeld/kastje.
3. Het leest elke camera met ffmpeg en stuurt het beeld ongewijzigd (-c copy) door naar de mediadienst
   over SRT met een wachtwoord (AES). Zonder dat wachtwoord krijgt het kastje geen camera's: beeld gaat
   nooit onversleuteld over internet.
4. Het meldt per camera wat het doet (zendt / fout met de regel van ffmpeg / wacht) en de uitslag van
   "Test verbinding" (ffprobe: beeld, maat, codec, geluid): POST /api/beeld/kastje/stand.

De mediadienst laat het kastje alleen zenden op de paden van zijn eigen camera's (toegang in beeld.py,
gebruiker "kastje", wachtwoord = de sleutel van het kastje).
"""
from __future__ import annotations

import hmac
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from pathlib import Path

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from . import sleutels
from .auth import _audit, _ip
from .beeld import _hash, instelling, meldkamer, srt_wachtwoord
from .db import pool

router = APIRouter()

ONLINE = timedelta(seconds=60)      # het kastje vraagt elke 10 s; een minuut stil is "kastje stil"
TEST_MAX = timedelta(seconds=90)    # een test zonder uitslag na anderhalve minuut: "kastje antwoordt niet"

# Per merk: waar de stream zit en wat je in de camera aanzet. De stappen staan zo in het scherm
# (Camera toevoegen) en in tools/camera-kastje/README.md.
MERKEN = {
    "reolink": {
        "naam": "Reolink", "poort": 554,
        "paden": [{"pad": "h264Preview_01_main", "naam": "Hoofdstream (beste beeld)"},
                  {"pad": "h264Preview_01_sub", "naam": "Substream (weinig bereik)"}],
        "stappen": [
            "Open de Reolink-app of de webpagina van de camera, ga naar Instellingen > Netwerk > Geavanceerd > Poortinstellingen.",
            "Zet RTSP aan (poort 554). Bij nieuwe Reolinks staat het standaard uit.",
            "Maak onder Gebruikers een gebruiker 'sak' met alleen kijkrechten, met een eigen wachtwoord.",
            "Geef de camera in de router een vast IP-adres (DHCP-reservering), anders zoekt het kastje straks op het verkeerde adres.",
            "Is het beeld H.265? Zet het op H.264 als de camera dat kan: dat speelt elke browser af.",
        ]},
    "hikvision": {
        "naam": "Hikvision", "poort": 554,
        "paden": [{"pad": "Streaming/Channels/101", "naam": "Hoofdstream"},
                  {"pad": "Streaming/Channels/102", "naam": "Substream"}],
        "stappen": [
            "Open de webpagina van de camera, ga naar Configuratie > Netwerk > Basisinstellingen > Poort: RTSP-poort 554.",
            "Maak onder Gebruikersbeheer een gebruiker 'sak' met alleen live kijken.",
            "Zet onder Video de codering van de hoofdstream op H.264.",
            "Geef de camera een vast IP-adres (in de camera of als DHCP-reservering in de router).",
        ]},
    "dahua": {
        "naam": "Dahua", "poort": 554,
        "paden": [{"pad": "cam/realmonitor?channel=1&subtype=0", "naam": "Hoofdstream"},
                  {"pad": "cam/realmonitor?channel=1&subtype=1", "naam": "Substream"}],
        "stappen": [
            "Open de webpagina van de camera, ga naar Instellingen > Netwerk > Poort: RTSP-poort 554.",
            "Maak onder Systeem > Account een gebruiker 'sak' met alleen live kijken.",
            "Zet onder Camera > Video de codering op H.264.",
            "Geef de camera een vast IP-adres (in de camera of als DHCP-reservering in de router).",
        ]},
    "anders": {
        "naam": "Ander merk", "poort": 554, "paden": [],
        "stappen": [
            "Zoek in de handleiding het RTSP-adres van de camera (vaak rtsp://<adres>:554/<pad>) en zet RTSP aan.",
            "Maak een gebruiker met alleen kijkrechten.",
            "Zet het beeld op H.264 als dat kan.",
            "Geef de camera een vast IP-adres.",
        ]},
}


def _srt_doel() -> str | None:
    """Waar het kastje heen zendt: host:poort van SRT op de mediadienst."""
    eigen = os.environ.get("BEELD_SRT_ADRES", "").strip()
    if eigen:
        return eigen
    c = instelling()
    if c is None:
        return None
    host = c["adres"].split("://", 1)[-1].split("/", 1)[0].split(":", 1)[0]
    return f"{host}:8890"


def _rtsp(b: dict, wachtwoord: str | None) -> str:
    from urllib.parse import quote
    wie = ""
    if b["lan_gebruiker"]:
        wie = quote(b["lan_gebruiker"], safe="") + (":" + quote(wachtwoord, safe="") if wachtwoord else "") + "@"
    pad = (b["lan_pad"] or "").lstrip("/")
    return f"rtsp://{wie}{b['lan_adres']}:{b['lan_poort'] or 554}/{pad}"


def _wachtwoord(b: dict) -> str | None:
    if b["lan_geheim"] is None:
        return None
    return sleutels.ontsleutel({"nonce": b["lan_nonce"], "versleuteld": b["lan_geheim"],
                                "hoofdsleutel": b["lan_hoofdsleutel"], "naam": f"camera:{b['id']}"})


# ------------------------------------------------------------------ meldkamer: kastjes

class NieuwKastje(BaseModel):
    naam: str = Field(min_length=1, max_length=60)


def _kastje_uit(k: dict, nu: datetime) -> dict:
    return {"id": str(k["id"]), "naam": k["naam"], "actief": k["actief"], "versie": k["versie"],
            "gezien": k["laatst_gezien"].isoformat() if k["laatst_gezien"] else None,
            "online": bool(k["actief"] and k["laatst_gezien"] and nu - k["laatst_gezien"] < ONLINE),
            "cameras": k.get("cameras", 0)}


@router.get("/api/sak/beeld/{pid}/kastjes")
def kastjes(pid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        rijen = con.execute("select k.*, (select count(*) from sak.beeld_bron b where b.kastje_id = k.id and b.actief) as cameras"
                            " from sak.beeld_kastje k where k.project_id = %s order by k.actief desc, k.naam", (pid,)).fetchall()
    nu = datetime.now(timezone.utc)
    return {"kastjes": [_kastje_uit(k, nu) for k in rijen], "merken": MERKEN,
            # Zonder SRT-wachtwoord of hoofdsleutel kan het kastje niet werken: rood in het scherm, nooit stil.
            "klaar": {"srt": bool(srt_wachtwoord()), "hoofdsleutel": sleutels.hoofdsleutel() is not None,
                      "mediadienst": instelling() is not None}}


@router.post("/api/sak/beeld/{pid}/kastjes")
def nieuw_kastje(pid: uuid.UUID, body: NieuwKastje, request: Request, g: dict = Depends(meldkamer)):
    """De sleutel staat hier één keer; SAK bewaart alleen de hash."""
    naam = " ".join(body.naam.split())
    if not naam:
        raise HTTPException(422, {"fout": "Geef het kastje een naam, bijvoorbeeld 'Kastje hoofdpodium'."})
    sleutel = "kastje_" + secrets.token_urlsafe(32)
    kid = uuid.uuid4()
    with pool().connection() as con:
        if con.execute("select 1 from ssot.project where id = %s", (pid,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Onbekend evenement."})
        con.execute("insert into sak.beeld_kastje (id, project_id, naam, sleutel_hash, aangemaakt_door)"
                    " values (%s, %s, %s, %s, %s)", (kid, pid, naam, _hash(sleutel), g["id"]))
        _audit(con, g["id"], "beeld.kastje", _ip(request), project=str(pid), kastje=str(kid), naam=naam)
    sak = str(request.base_url).rstrip("/")
    return {"id": str(kid), "naam": naam, "sleutel": sleutel, "sak": sak,
            "ophalen": f"curl -fsSo kastje.py {sak}/api/beeld/kastje.py",
            "starten": f"python3 kastje.py --sak {sak} --sleutel {sleutel}"}


@router.post("/api/sak/beeld/kastjes/{kid}/intrekken")
def intrekken(kid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        k = con.execute("update sak.beeld_kastje set actief = false where id = %s returning project_id", (kid,)).fetchone()
        if k is None:
            raise HTTPException(404, {"fout": "Onbekend kastje."})
        _audit(con, g["id"], "beeld.kastje_ingetrokken", _ip(request), project=str(k["project_id"]), kastje=str(kid))
    # Wat het kastje nu nog zendt, haalt de beeldcontrole (beeld.ronde, elke 10 s) eraf.
    return kastjes(k["project_id"], g)


# ------------------------------------------------------------------ meldkamer: een camera aan het kastje

class Lan(BaseModel):
    kastjeId: uuid.UUID
    merk: Literal["reolink", "hikvision", "dahua", "anders"] = "anders"
    adres: str = Field(min_length=1, max_length=120)
    poort: int = Field(default=554, ge=1, le=65535)
    pad: str = Field(default="", max_length=200)
    gebruiker: str = Field(default="", max_length=60)
    wachtwoord: str | None = Field(default=None, max_length=120)   # leeg laten: ongewijzigd; "" = weghalen


def zet_lan(con, bron: dict, lan: Lan, g: dict, ip: str | None) -> None:
    """Gedeeld door Camera toevoegen (nieuwe_bron) en Wijzig (PUT .../lan)."""
    adres = lan.adres.strip()
    for weg in ("rtsp://", "http://", "https://"):
        adres = adres.removeprefix(weg)
    adres = adres.split("/", 1)[0]
    if "@" in adres or " " in adres or not adres:
        raise HTTPException(422, {"fout": "Vul alleen het adres van de camera in, bijvoorbeeld 192.168.1.50. "
                                          "Gebruikersnaam en wachtwoord hebben een eigen veld."})
    if ":" in adres and adres.count(":") == 1:      # 192.168.1.50:554 ingetypt
        adres, poort = adres.split(":")
        lan.poort = int(poort) if poort.isdigit() else lan.poort
    k = con.execute("select project_id, actief from sak.beeld_kastje where id = %s", (lan.kastjeId,)).fetchone()
    if k is None or k["project_id"] != bron["project_id"] or not k["actief"]:
        raise HTTPException(422, {"fout": "Kies een kastje van dit evenement dat niet is ingetrokken."})
    pad = lan.pad.strip().lstrip("/") or (MERKEN[lan.merk]["paden"][0]["pad"] if MERKEN[lan.merk]["paden"] else "")
    con.execute("update sak.beeld_bron set kastje_id = %s, lan_merk = %s, lan_adres = %s, lan_poort = %s, lan_pad = %s,"
                " lan_gebruiker = %s, kastje_stand = null, kastje_stand_op = null, test_uitslag = null, test_op = null"
                " where id = %s", (lan.kastjeId, lan.merk, adres, lan.poort, pad, lan.gebruiker.strip() or None, bron["id"]))
    if lan.wachtwoord is not None:
        if lan.wachtwoord == "":
            con.execute("update sak.beeld_bron set lan_nonce = null, lan_geheim = null, lan_hoofdsleutel = null where id = %s",
                        (bron["id"],))
        else:
            if sleutels.hoofdsleutel() is None:
                raise HTTPException(503, {"fout": "SAK heeft geen hoofdsleutel (SAK_SLEUTEL): het wachtwoord kan niet "
                                                  "versleuteld bewaard worden. Niets opgeslagen."})
            n, v, h = sleutels.versleutel(f"camera:{bron['id']}", lan.wachtwoord)
            con.execute("update sak.beeld_bron set lan_nonce = %s, lan_geheim = %s, lan_hoofdsleutel = %s where id = %s",
                        (n, v, h, bron["id"]))
    # Het wachtwoord nooit in het logboek: alleen dát het veranderde.
    _audit(con, g["id"], "beeld.camera_lan", ip, project=str(bron["project_id"]), bron=str(bron["id"]),
           kastje=str(lan.kastjeId), merk=lan.merk, adres=adres, poort=lan.poort,
           wachtwoord="gewijzigd" if lan.wachtwoord else ("weg" if lan.wachtwoord == "" else "ongewijzigd"))


@router.put("/api/sak/beeld/bronnen/{bid}/lan")
def wijzig_lan(bid: uuid.UUID, body: Lan, request: Request, g: dict = Depends(meldkamer)):
    from .beeld import overzicht
    with pool().connection() as con:
        b = con.execute("select id, project_id, soort from sak.beeld_bron where id = %s", (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Onbekende bron."})
        if b["soort"] != "vast":
            raise HTTPException(422, {"fout": "Alleen een vaste camera gaat via het kastje."})
        zet_lan(con, b, body, g, _ip(request))
    return overzicht(b["project_id"], g)


@router.post("/api/sak/beeld/bronnen/{bid}/test")
def test_verbinding(bid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    """Het kastje probeert de camera te lezen bij zijn volgende ronde (binnen ~10 s) en meldt wat het zag."""
    from .beeld import overzicht
    with pool().connection() as con:
        b = con.execute("select b.project_id, b.kastje_id, k.actief from sak.beeld_bron b"
                        " left join sak.beeld_kastje k on k.id = b.kastje_id where b.id = %s", (bid,)).fetchone()
        if b is None:
            raise HTTPException(404, {"fout": "Onbekende bron."})
        if b["kastje_id"] is None or not b["actief"]:
            raise HTTPException(422, {"fout": "Deze camera hangt niet aan een kastje."})
        con.execute("update sak.beeld_bron set test_gevraagd = now(), test_uitslag = null, test_op = null where id = %s", (bid,))
        _audit(con, g["id"], "beeld.camera_test", _ip(request), project=str(b["project_id"]), bron=str(bid))
    return overzicht(b["project_id"], g)


# ------------------------------------------------------------------ het kastje zelf

# In de container staat het script in /app/kastje (Dockerfile); lokaal en in de tests in tools/.
SCRIPT = next((p for p in (Path(__file__).resolve().parents[1] / "kastje" / "kastje.py",
                           Path(__file__).resolve().parents[3] / "tools" / "camera-kastje" / "kastje.py") if p.exists()),
              Path("/app/kastje/kastje.py"))


@router.get("/api/beeld/kastje.py", response_class=PlainTextResponse)
def script():
    """Het script voor op het kastje. Geen geheim: zonder sleutel doet het niets."""
    if not SCRIPT.exists():
        raise HTTPException(404, {"fout": "Het script van het kastje staat niet op deze server."})
    return PlainTextResponse(SCRIPT.read_text(), media_type="text/x-python",
                             headers={"Content-Disposition": 'attachment; filename="kastje.py"'})


def _kastje(con, autorisatie: str | None) -> dict:
    sleutel = (autorisatie or "").removeprefix("Bearer ").strip()
    if not sleutel:
        raise HTTPException(401, {"fout": "Geen sleutel."})
    k = con.execute("select * from sak.beeld_kastje where sleutel_hash = %s", (_hash(sleutel),)).fetchone()
    if k is None or not k["actief"]:
        raise HTTPException(401, {"fout": "Dit kastje is onbekend of ingetrokken."})
    return k


def mag_zenden(pad: str, sleutel: str) -> bool:
    """Toegang (beeld.py): mag dit kastje op dit pad zenden? Alleen een camera van hem, die aan staat,
    bij een evenement dat Actief is en waar beeld aan staat."""
    if not sleutel or not pad:
        return False
    with pool().connection() as con:
        r = con.execute(
            "select k.sleutel_hash from sak.beeld_bron b join sak.beeld_kastje k on k.id = b.kastje_id"
            " join ssot.project p on p.id = b.project_id left join sak.beeld_project bp on bp.project_id = b.project_id"
            " where b.pad = %s and b.actief and not b.gepauzeerd and k.actief and p.status = 'Actief'"
            " and coalesce(bp.aan, false)", (pad,)).fetchone()
    return bool(r and hmac.compare_digest(r["sleutel_hash"], _hash(sleutel)))


@router.get("/api/beeld/kastje")
def kastje_lijst(versie: str = "", authorization: str | None = Header(default=None)):
    """Wat het kastje moet doen. Met de wachtwoorden van de camera's: alleen hier, alleen voor dit kastje."""
    with pool().connection() as con:
        k = _kastje(con, authorization)
        con.execute("update sak.beeld_kastje set laatst_gezien = now(), versie = %s where id = %s", (versie[:40], k["id"]))
        p = con.execute("select p.naam, p.status, coalesce(bp.aan, false) as aan from ssot.project p"
                        " left join sak.beeld_project bp on bp.project_id = p.id where p.id = %s", (k["project_id"],)).fetchone()
        bronnen = con.execute("select * from sak.beeld_bron where kastje_id = %s and actief order by naam", (k["id"],)).fetchall()
    srt, doel = srt_wachtwoord(), _srt_doel()
    fout = None
    if not doel:
        fout = "SAK heeft geen mediadienst ingesteld."
    elif not srt:
        fout = "De mediadienst heeft geen SRT-wachtwoord (BEELD_SRT_WACHTWOORD): het kastje zendt nooit onversleuteld."
    elif p["status"] != "Actief":
        fout = "Het evenement is niet Actief: het kastje zendt niet."
    elif not p["aan"]:
        fout = "Beeld staat uit voor dit evenement (Bediening)."
    cameras = []
    for b in bronnen:
        ww = _wachtwoord(b)
        c = {"id": str(b["id"]), "naam": b["naam"], "pad": b["pad"], "geluid": b["geluid"],
             "aan": fout is None and not b["gepauzeerd"],
             "test": b["test_gevraagd"].isoformat() if b["test_gevraagd"] else None}
        if b["lan_geheim"] is not None and ww is None:
            c["fout"] = "Het wachtwoord van deze camera is niet te lezen (andere hoofdsleutel): vul het opnieuw in."
            c["aan"] = False
        if b["lan_adres"]:
            c["camera"] = _rtsp(b, ww)
        else:
            c["aan"], c["fout"] = False, "Geen adres van de camera ingevuld."
        cameras.append(c)
    return {"kastje": {"id": str(k["id"]), "naam": k["naam"]}, "evenement": p["naam"], "fout": fout,
            "zenden": None if fout else {"srt": doel, "wachtwoord": srt}, "cameras": cameras, "interval": 10}


class CameraStand(BaseModel):
    id: uuid.UUID
    stand: Literal["zendt", "fout", "wacht", "uit"]
    fout: str = Field(default="", max_length=400)


class TestUitslag(BaseModel):
    id: uuid.UUID
    ok: bool
    fout: str = Field(default="", max_length=400)
    codec: str = Field(default="", max_length=40)
    breed: int | None = None
    hoog: int | None = None
    geluid: str = Field(default="", max_length=40)


class Stand(BaseModel):
    cameras: list[CameraStand] = Field(default_factory=list, max_length=100)
    tests: list[TestUitslag] = Field(default_factory=list, max_length=100)


@router.post("/api/beeld/kastje/stand")
def kastje_stand(body: Stand, authorization: str | None = Header(default=None)):
    import json
    with pool().connection() as con:
        k = _kastje(con, authorization)
        con.execute("update sak.beeld_kastje set laatst_gezien = now() where id = %s", (k["id"],))
        for c in body.cameras:
            con.execute("update sak.beeld_bron set kastje_stand = %s, kastje_stand_op = now() where id = %s and kastje_id = %s",
                        (json.dumps({"stand": c.stand, "fout": c.fout[:400]}), c.id, k["id"]))
        for t in body.tests:
            uitslag = {"ok": t.ok, "fout": t.fout, "codec": t.codec, "breed": t.breed, "hoog": t.hoog, "geluid": t.geluid}
            # Een H.265-camera speelt niet in elke browser: zeg het meteen bij de test.
            if t.ok and t.codec.lower() in ("hevc", "h265"):
                uitslag["let_op"] = "De camera zendt H.265: niet elke browser speelt dat af. Zet hem op H.264 als het kan."
            con.execute("update sak.beeld_bron set test_uitslag = %s, test_op = now(), test_gevraagd = null"
                        " where id = %s and kastje_id = %s", (json.dumps(uitslag), t.id, k["id"]))
    return {"ok": True}
