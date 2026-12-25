"""Portoverkeer opnemen en live uitschrijven (Boaz, 18-12-2026).

"ik wil een stap voor stap plan om het portofoonverkeer op te nemen en live te
transcriberen. het gaat in eerste instantie om een kenwood analog. ... dit is
een van de eye catchers"

De keten:
1. Een kastje in de meldkamer (laptop of Raspberry Pi, `tools/porto-kastje`)
   luistert naar een porto of het basisstation, knipt elke uitzending los
   (VOX) en stuurt hem met zijn eigen sleutel naar POST /api/porto/uitzending.
   Lukt dat niet, dan bewaart het kastje hem en probeert later opnieuw; het id
   maakt het kastje zelf, dus dubbel versturen geeft geen dubbele regel.
2. SAK bewaart de audio en zet hem in de rij voor de spraakherkenner
   (spraak.py, te kiezen op de Systeempagina; leeg = niet uitschrijven).
3. De meldkamer ziet een live log: tijd op de seconde, kanaal, afspelen, de
   tekst in goud (een voorstel van een machine) tot een mens hem nalas, en de
   roepnamen die erin vielen.

Standaard staat het per evenement UIT (zoals elke nieuwe module): een kastje
mag dan sturen, maar SAK bewaart niets. Alleen beheerder en centralist zien
het portoverkeer; een teamleider of de hoofd beveiliging niet (er gaat ook
EHBO-verkeer over het kanaal).

Nog OPEN (docs/beslissingen.md #13): hoe lang de audio blijft, en een
uitzending aan een melding of het rapport hangen.
"""
import asyncio
import hashlib
import json
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import spraak
from .auth import _audit, _ip
from .db import pool
from .meldkamer import sak_gebruiker

router = APIRouter()

MAX_AUDIO = 3 * 1024 * 1024          # ~90 s WAV 16 kHz mono; een uitzending is meestal < 15 s
MAX_DUUR_MS = 120_000
MAX_POGINGEN = 3
LOG = 150                            # zoveel uitzendingen in de live log
MIME = {"audio/wav", "audio/x-wav", "audio/wave", "audio/ogg", "audio/webm", "audio/mpeg", "audio/mp4", "audio/flac"}
STIL = timedelta(minutes=2)          # geen hartslag langer dan dit: het kastje is weg
# Vangnet voor de database (audio staat in Postgres, naast alles wat live draait).
# Boven deze grens gaat het uitschrijven door, maar bewaart SAK de audio van een
# NIEUWE uitzending niet meer zodra de tekst er is. Een volle schijf zou de
# meldkamer zelf stilleggen; dit is geen bewaartermijn (die staat OPEN, #13).
# Een kastje met ffmpeg stuurt mp3 (~14 MB per uur spreektijd), zonder ffmpeg WAV (~115 MB).
OPSLAG_MAX = int(float(os.environ.get("PORTO_AUDIO_MAX_MB", "250")) * 1024 * 1024)
_opslag: dict = {"op": 0.0, "bytes": 0}
OPSLAG_VOL = "Niet bewaard: de opslag voor portoverkeer is vol (zie Portoverkeer)."


def _hash(sleutel: str) -> str:
    # Een kastje stuurt elke paar seconden: sha256 van een lange willekeurige sleutel
    # volstaat, argon2 (64 MB per keer) zou de kleine server laten vollopen.
    return hashlib.sha256(sleutel.encode()).hexdigest()


def meldkamer(g: dict = Depends(sak_gebruiker)) -> dict:
    if g.get("sakRol") not in ("beheerder", "centralist"):
        raise HTTPException(403, {"fout": "Het portoverkeer is alleen voor de meldkamer."})
    return g


# ------------------------------------------------------------------ roepnamen herkennen

_GETAL = {"nul": "0", "een": "1", "één": "1", "twee": "2", "drie": "3", "vier": "4", "vijf": "5", "zes": "6",
          "zeven": "7", "acht": "8", "negen": "9", "tien": "10", "elf": "11", "twaalf": "12"}


def _plat(tekst: str) -> str:
    woorden = re.findall(r"[0-9a-zà-ÿ]+", tekst.lower())
    return " " + " ".join(_GETAL.get(w, w) for w in woorden) + " "


def herken(tekst: str, roepnamen: list[dict]) -> list[dict]:
    """Welke roepnamen vallen in de tekst. "unit drie" vindt "Unit 3"; "Unit 30" niet."""
    plat = _plat(tekst or "")
    gevonden = []
    for r in roepnamen:
        if _plat(r["roepnaam"]).strip() and _plat(r["roepnaam"]) in plat:
            gevonden.append({"roepnaam": r["roepnaam"], "gebruikerId": str(r["gebruiker_id"])})
    return gevonden


def _woorden(con, pid) -> tuple[list[str], list[dict]]:
    roep = con.execute("select roepnaam, gebruiker_id from sak.personeel where project_id = %s and roepnaam is not null"
                       " order by roepnaam", (pid,)).fetchall()
    posten = [r["naam"] for r in con.execute(
        "select naam from sak.positie where project_id = %s and actief order by naam", (pid,)).fetchall()]
    return [r["roepnaam"] for r in roep] + posten, roep


# ------------------------------------------------------------------ het kastje

def _kastje(con, autorisatie: str | None) -> dict:
    sleutel = (autorisatie or "").removeprefix("Bearer ").strip()
    if not sleutel:
        raise HTTPException(401, {"fout": "Geen sleutel."})
    k = con.execute("select k.*, coalesce(pp.aan, false) as aan from sak.porto_kastje k"
                    " left join sak.porto_project pp on pp.project_id = k.project_id"
                    " where k.sleutel_hash = %s", (_hash(sleutel),)).fetchone()
    if k is None or not k["actief"]:
        raise HTTPException(401, {"fout": "Dit kastje is onbekend of ingetrokken."})
    return k


def _tijd(x: str | None) -> datetime | None:
    try:
        t = datetime.fromisoformat((x or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else None


@router.post("/api/porto/uitzending")
async def uitzending(request: Request, authorization: str | None = Header(default=None),
                     x_id: str | None = Header(default=None), x_begin: str | None = Header(default=None),
                     x_duur: str | None = Header(default=None), x_kanaal: str | None = Header(default=None)):
    if int(request.headers.get("content-length") or 0) > MAX_AUDIO:
        raise HTTPException(413, {"fout": "Te lang voor één uitzending."})
    data = await request.body()
    if len(data) > MAX_AUDIO:
        raise HTTPException(413, {"fout": "Te lang voor één uitzending."})
    mime = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    try:
        uid = uuid.UUID(x_id or "")
        duur = int(x_duur or "")
    except ValueError:
        raise HTTPException(422, {"fout": "X-Id (uuid) en X-Duur (ms) zijn nodig."})
    begin = _tijd(x_begin)
    nu = datetime.now(timezone.utc)
    if begin is None or begin > nu + timedelta(minutes=5):
        raise HTTPException(422, {"fout": "X-Begin moet een tijd met tijdzone zijn, niet in de toekomst."})
    if not 0 < duur <= MAX_DUUR_MS or mime not in MIME or not data:
        raise HTTPException(422, {"fout": "Duur, soort of audio klopt niet."})
    with pool().connection() as con:
        k = _kastje(con, authorization)
        con.execute("update sak.porto_kastje set laatst_gezien = now() where id = %s", (k["id"],))
        if not k["aan"]:
            # Uit = niets bewaren. Wel 202, zodat het kastje hem niet blijft aanbieden.
            con.commit()
            return Response(status_code=202, content=json.dumps({"bewaard": False}), media_type="application/json")
        # Ver boven de grens (bv. omdat er niets uitschrijft): dan zelfs niet meer
        # tijdelijk. De regel blijft, zodat in de log staat DAT er gesproken is.
        hard = opslag(con) >= OPSLAG_MAX * 1.2
        r = con.execute(
            "insert into sak.porto_uitzending (id, project_id, kastje_id, kanaal, begin_op, duur_ms, mime, audio,"
            " tekst_stand, tekst_fout)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing returning id",
            (uid, k["project_id"], k["id"], (x_kanaal or "")[:40], begin, duur, mime, None if hard else data,
             "mislukt" if hard else "wacht", OPSLAG_VOL if hard else None)).fetchone()
        if r is None:
            dubbel = con.execute("select kastje_id from sak.porto_uitzending where id = %s", (uid,)).fetchone()
            if dubbel["kastje_id"] != k["id"]:
                raise HTTPException(409, {"fout": "Dit id is al gebruikt."})
    return {"bewaard": True, "id": str(uid), "dubbel": r is None}


class Hartslag(BaseModel):
    wachtrij: int = Field(default=0, ge=0, le=100000)
    niveau: float | None = Field(default=None, ge=0, le=1)     # het geluid op de ingang, 0..1
    versie: str = Field(default="", max_length=40)
    bron: str = Field(default="", max_length=80)               # "arecord hw:1" / "ffmpeg dshow"


@router.post("/api/porto/hartslag")
def hartslag(body: Hartslag, authorization: str | None = Header(default=None)):
    with pool().connection() as con:
        k = _kastje(con, authorization)
        con.execute("update sak.porto_kastje set laatst_gezien = now(), stand = %s where id = %s",
                    (json.dumps(body.model_dump()), k["id"]))
    return {"aan": k["aan"]}


# ------------------------------------------------------------------ de meldkamer

def _rij(r: dict) -> dict:
    return {"id": str(r["id"]), "kastjeId": str(r["kastje_id"]), "kastje": r.get("kastje"), "kanaal": r["kanaal"],
            "begin": r["begin_op"].isoformat(), "duurMs": r["duur_ms"], "ontvangen": r["ontvangen_op"].isoformat(),
            "audio": r["heeft_audio"], "tekst": r["tekst"], "tekstStand": r["tekst_stand"],
            "tekstFout": r["tekst_fout"], "tekstDoor": r["tekst_door"], "roepnamen": r["roepnamen"],
            "nagelezen": r["nagelezen"], "nagelezenDoor": r.get("nalezer"),
            "nagelezenOp": r["nagelezen_op"].isoformat() if r["nagelezen_op"] else None}


_KOLOMMEN = ("u.id, u.kastje_id, k.naam as kastje, u.kanaal, u.begin_op, u.duur_ms, u.ontvangen_op,"
             " u.audio is not null as heeft_audio, u.tekst, u.tekst_stand, u.tekst_fout, u.tekst_door, u.roepnamen,"
             " u.nagelezen, n.naam as nalezer, u.nagelezen_op")
_VAN = (" from sak.porto_uitzending u join sak.porto_kastje k on k.id = u.kastje_id"
        " left join auth.gebruiker n on n.id = u.nagelezen_door")


def opslag(con, vers: bool = False) -> int:
    """Bytes audio in de hele database, hooguit een halve minuut oud."""
    nu = datetime.now(timezone.utc).timestamp()
    if vers or nu - _opslag["op"] > 30:
        _opslag["bytes"] = con.execute("select coalesce(sum(octet_length(audio)), 0)::bigint as n"
                                       " from sak.porto_uitzending where audio is not null").fetchone()["n"]
        _opslag["op"] = nu
    return _opslag["bytes"]


def _opslag_stand(con) -> dict:
    n = opslag(con)
    return {"bytes": n, "max": OPSLAG_MAX, "vol": n >= OPSLAG_MAX}


def _herkenner() -> dict:
    try:
        c = spraak.instelling()
    except spraak.NietIngesteld as e:
        return {"stand": "fout", "uitleg": str(e)}
    if c is None:
        return {"stand": "uit", "uitleg": "Uitschrijven staat uit: kies een spraakherkenner op de Systeempagina."}
    return {"stand": "aan", "door": f"{c['soort']}/{c['model']}"}


@router.get("/api/sak/porto/{pid}")
def overzicht(pid: uuid.UUID, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        p = con.execute("select p.id, p.naam, coalesce(pp.aan, false) as aan, pp.gewijzigd from ssot.project p"
                        " left join sak.porto_project pp on pp.project_id = p.id where p.id = %s", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, {"fout": "Onbekend evenement."})
        kastjes = con.execute(
            "select k.id, k.naam, k.actief, k.aangemaakt, k.laatst_gezien, k.stand,"
            " (select max(begin_op) from sak.porto_uitzending u where u.kastje_id = k.id) as laatste"
            " from sak.porto_kastje k where k.project_id = %s order by k.actief desc, k.aangemaakt", (pid,)).fetchall()
        log = con.execute(f"select {_KOLOMMEN}{_VAN} where u.project_id = %s order by u.begin_op desc limit %s",
                          (pid, LOG)).fetchall()
        opslag_ = _opslag_stand(con)
        bij = bij_meldingen(con, [r["id"] for r in log])
    nu = datetime.now(timezone.utc)
    return {
        "project": {"id": str(p["id"]), "naam": p["naam"]},
        "aan": p["aan"], "gewijzigd": p["gewijzigd"].isoformat() if p["gewijzigd"] else None,
        "herkenner": _herkenner(),
        "opslag": opslag_,
        "kastjes": [{"id": str(k["id"]), "naam": k["naam"], "actief": k["actief"],
                     "aangemaakt": k["aangemaakt"].isoformat(),
                     "laatstGezien": k["laatst_gezien"].isoformat() if k["laatst_gezien"] else None,
                     "verbonden": bool(k["actief"] and k["laatst_gezien"] and nu - k["laatst_gezien"] < STIL),
                     "laatsteUitzending": k["laatste"].isoformat() if k["laatste"] else None,
                     "stand": k["stand"]} for k in kastjes],
        "uitzendingen": [{**_rij(r), "meldingen": bij.get(str(r["id"]), [])} for r in log],
        "nu": nu.isoformat(),
    }


class Aan(BaseModel):
    aan: bool


@router.put("/api/sak/porto/{pid}/aan")
def zet_aan(pid: uuid.UUID, body: Aan, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        con.execute("insert into sak.porto_project (project_id, aan) values (%s, %s)"
                    " on conflict (project_id) do update set aan = excluded.aan, gewijzigd = now()", (pid, body.aan))
        _audit(con, g["id"], "porto.aan" if body.aan else "porto.uit", _ip(request), project=str(pid))
    return overzicht(pid, g)


class NieuwKastje(BaseModel):
    naam: str = Field(min_length=1, max_length=60)


@router.post("/api/sak/porto/{pid}/kastjes")
def nieuw_kastje(pid: uuid.UUID, body: NieuwKastje, request: Request, g: dict = Depends(meldkamer)):
    """De sleutel staat hier één keer; SAK bewaart alleen de hash."""
    naam = " ".join(body.naam.split())
    if not naam:
        raise HTTPException(422, {"fout": "Geef het kastje een naam, bijvoorbeeld 'Meldkamer kanaal 1'."})
    sleutel = "porto_" + secrets.token_urlsafe(32)
    kid = uuid.uuid4()
    with pool().connection() as con:
        con.execute("insert into sak.porto_kastje (id, project_id, naam, sleutel_hash, aangemaakt_door)"
                    " values (%s, %s, %s, %s, %s)", (kid, pid, naam, _hash(sleutel), g["id"]))
        _audit(con, g["id"], "porto.kastje", _ip(request), project=str(pid), kastje=str(kid), naam=naam)
    return {"id": str(kid), "naam": naam, "sleutel": sleutel}


@router.post("/api/sak/porto/kastjes/{kid}/intrekken")
def intrekken(kid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        k = con.execute("update sak.porto_kastje set actief = false where id = %s returning project_id", (kid,)).fetchone()
        if k is None:
            raise HTTPException(404, {"fout": "Onbekend kastje."})
        _audit(con, g["id"], "porto.kastje_ingetrokken", _ip(request), project=str(k["project_id"]), kastje=str(kid))
    return overzicht(k["project_id"], g)


@router.get("/api/sak/porto/uitzendingen/{uid}/audio")
def audio(uid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        r = con.execute("select project_id, mime, audio from sak.porto_uitzending where id = %s", (uid,)).fetchone()
        if r is None or r["audio"] is None:
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        # Wie luisterde, staat in het logboek: het kanaal draagt ook EHBO-verkeer.
        _audit(con, g["id"], "porto.afgespeeld", _ip(request), project=str(r["project_id"]), uitzending=str(uid))
    return Response(content=bytes(r["audio"]), media_type=r["mime"],
                    headers={"Cache-Control": "private, no-store"})


class Nalezen(BaseModel):
    tekst: str = Field(min_length=1, max_length=4000)


def _een(con, uid) -> dict:
    r = con.execute(f"select {_KOLOMMEN}{_VAN} where u.id = %s", (uid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Onbekende uitzending."})
    return _rij(r)


@router.put("/api/sak/porto/uitzendingen/{uid}/tekst")
def nalezen(uid: uuid.UUID, body: Nalezen, request: Request, g: dict = Depends(meldkamer)):
    """Een mens las de tekst na (en verbeterde hem misschien). Vanaf nu niet meer goud."""
    tekst = body.tekst.strip()
    with pool().connection() as con:
        r = con.execute("select project_id, tekst from sak.porto_uitzending where id = %s for update", (uid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Onbekende uitzending."})
        _, roep = _woorden(con, r["project_id"])
        con.execute("update sak.porto_uitzending set nagelezen = %s, nagelezen_door = %s, nagelezen_op = now(),"
                    " roepnamen = %s where id = %s", (tekst, g["id"], json.dumps(herken(tekst, roep)), uid))
        _audit(con, g["id"], "porto.nagelezen", _ip(request), project=str(r["project_id"]), uitzending=str(uid),
               veranderd=tekst != (r["tekst"] or ""))
        return _een(con, uid)


@router.post("/api/sak/porto/uitzendingen/{uid}/opnieuw")
def opnieuw(uid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    """Nog een keer laten uitschrijven, bijvoorbeeld na het kiezen van een herkenner."""
    with pool().connection() as con:
        r = con.execute("update sak.porto_uitzending set tekst_stand = 'wacht', pogingen = 0, tekst_fout = null"
                        " where id = %s and audio is not null and nagelezen is null returning project_id", (uid,)).fetchone()
        if r is None:
            raise HTTPException(409, {"fout": "Deze kan niet opnieuw: al nagelezen, of de opname is weg."})
        _audit(con, g["id"], "porto.opnieuw", _ip(request), project=str(r["project_id"]), uitzending=str(uid))
        return _een(con, uid)


# ------------------------------------------------------------------ van het log naar een melding

def bij_meldingen(con, ids) -> dict[str, list[dict]]:
    """Bij welke meldingen elke uitzending hoort: uit het logboek van de melding (actie
    'portolog', met de uitzendingen als id's). Een id, nooit een kopie (regel 3)."""
    ids = [str(i) for i in ids]
    if not ids:
        return {}
    uit: dict[str, list[dict]] = {}
    for r in con.execute(
            "select distinct u.uid, m.id, m.nummer from sak.melding_log l"
            " join sak.melding m on m.id = l.melding_id"
            " cross join lateral jsonb_array_elements_text(coalesce(l.details->'uitzendingen', '[]'::jsonb)) as u(uid)"
            " where l.actie = 'portolog' and u.uid = any(%s) order by m.nummer", (ids,)).fetchall():
        uit.setdefault(r["uid"], []).append({"id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}"})
    return uit


def _regels(con, pid, ids: list[uuid.UUID]) -> list[dict]:
    regels = con.execute("select id, begin_op, coalesce(nagelezen, tekst) as tekst from sak.porto_uitzending"
                         " where project_id = %s and id = any(%s) order by begin_op", (pid, list(ids))).fetchall()
    if len(regels) != len(set(ids)):
        raise HTTPException(404, {"fout": "Niet alle uitzendingen horen bij dit evenement."})
    return regels


class UitLog(BaseModel):
    uitzendingen: list[uuid.UUID] = Field(min_length=1, max_length=30)
    soort: str = Field(min_length=1, max_length=60)
    prioriteit: str | None = Field(default=None, pattern="^P[123]$")
    plek: str = Field(default="", max_length=200)
    tekst: str = Field(default="", max_length=1000)


@router.post("/api/sak/porto/{pid}/melding")
def melding_uit_log(pid: uuid.UUID, body: UitLog, request: Request, g: dict = Depends(meldkamer)):
    """Een melding van gekozen regels uit de portolog (zonder AI). Kanaal Portofoon; het
    logboek draagt de uitzendingen als id's, het geluid blijft in de portolog."""
    from .dashboard import AMSTERDAM, _project
    from .meldkamer import _detail, _log
    from .soorten import lijst, type_van
    from .veld import binnen
    binnen(g, pid)
    with pool().connection() as con:
        pr = _project(con, pid)
        soorten = {x["sleutel"]: x["naam"] for x in lijst(pr["categorieen"])}
        if body.soort not in soorten:
            raise HTTPException(422, {"fout": "Kies een soort uit de lijst."})
        regels = _regels(con, pid, body.uitzendingen)
        t = type_van(pr["categorieen"], body.soort) or ("Overig", "P2")
        prio = body.prioriteit or t[1]
        log = "\n".join(f"{u['begin_op'].astimezone(AMSTERDAM):%H:%M:%S} {u['tekst'] or '(geen tekst)'}" for u in regels)
        tekst = ((body.tekst.strip() + "\n\n" if body.tekst.strip() else "") + "Portolog:\n" + log)[:1900]
        mid = uuid.uuid4()
        con.execute(
            "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
            " type, prioriteit, locatie, tekst, categorie, kanaal)"
            " values (%s, %s, %s, now(), 'medewerker', %s, 'club', %s, %s, %s, %s, %s, %s, 'portofoon')",
            # voorval_tijd = nu, zoals bij een portovoorstel: de tijden staan in de tekst en in de portolog.
            (mid, pr["opdrachtgever_id"], pid, body.soort, g["id"], t[0], prio, " ".join(body.plek.split()),
             f"[{soorten[body.soort]}] {tekst}", body.soort))
        _log(con, mid, g, "binnengekomen", categorie=body.soort, kanaal="portofoon")
        _log(con, mid, g, "portolog", uitzendingen=[str(u["id"]) for u in regels])
        _audit(con, g["id"], "porto.melding", _ip(request), project=str(pid), melding=str(mid), aantal=len(regels))
        return _detail(con, mid)


class Koppel(BaseModel):
    melding: uuid.UUID
    uitzendingen: list[uuid.UUID] = Field(min_length=1, max_length=30)


@router.post("/api/sak/porto/koppel")
def koppel(body: Koppel, request: Request, g: dict = Depends(meldkamer)):
    """Regels uit de portolog bij een bestaande melding hangen. Alleen wat er nog niet bij hing."""
    from .meldkamer import _detail, _log
    from .veld import binnen
    with pool().connection() as con:
        m = con.execute("select id, project_id from sak.melding where id = %s", (body.melding,)).fetchone()
        if m is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        binnen(g, m["project_id"])
        regels = _regels(con, m["project_id"], body.uitzendingen)
        al = {i for i, ms in bij_meldingen(con, [u["id"] for u in regels]).items() if any(x["id"] == str(m["id"]) for x in ms)}
        nieuw = [str(u["id"]) for u in regels if str(u["id"]) not in al]
        if nieuw:
            _log(con, m["id"], g, "portolog", uitzendingen=nieuw)
            _audit(con, g["id"], "porto.gekoppeld", _ip(request), project=str(m["project_id"]), melding=str(m["id"]), aantal=len(nieuw))
        return _detail(con, m["id"])


# ------------------------------------------------------------------ uitschrijven op de achtergrond

def ronde(schrijver=None) -> int:
    """Schrijft de wachtende uitzendingen uit, oudste eerst. `schrijver` is voor de tests."""
    with pool().connection() as con:
        rijen = con.execute("select id, project_id, mime, audio, pogingen from sak.porto_uitzending"
                            " where tekst_stand = 'wacht' and audio is not null order by ontvangen_op limit 5").fetchall()
    if not rijen:
        return 0
    try:
        c = spraak.instelling()
    except spraak.NietIngesteld as e:
        c, fout = None, str(e)
    else:
        fout = None
    for r in rijen:
        with pool().connection() as con:
            woorden, roep = _woorden(con, r["project_id"])
        if c is None and schrijver is None:
            with pool().connection() as con:
                con.execute("update sak.porto_uitzending set tekst_stand = %s, tekst_fout = %s where id = %s",
                            ("mislukt" if fout else "uit", fout, r["id"]))
            continue
        try:
            tekst, door = (schrijver or spraak.schrijf_uit)(bytes(r["audio"]), r["mime"], woorden, c)
        except Exception as e:     # netwerk, sleutel: als stand, nooit als storing van SAK
            p = r["pogingen"] + 1
            with pool().connection() as con:
                con.execute("update sak.porto_uitzending set pogingen = %s, tekst_fout = %s, tekst_stand = %s"
                            " where id = %s", (p, str(e)[:300], "mislukt" if p >= MAX_POGINGEN else "wacht", r["id"]))
            continue
        with pool().connection() as con:
            vol = opslag(con) >= OPSLAG_MAX
            con.execute("update sak.porto_uitzending set tekst = %s, tekst_door = %s, tekst_stand = 'klaar',"
                        " tekst_fout = null, roepnamen = %s, audio = case when %s then null else audio end"
                        " where id = %s and tekst_stand = 'wacht'",
                        (tekst, door, json.dumps(herken(tekst, roep)), vol, r["id"]))
    return len(rijen)


async def lus(stop: asyncio.Event) -> None:
    """Elke seconde: live betekent hier binnen een paar seconden na het loslaten van de zendknop."""
    while not stop.is_set():
        try:
            n = await asyncio.to_thread(ronde)
        except Exception as e:      # nooit de server laten vallen om een uitzending
            print("Uitschrijven mislukt:", repr(e), flush=True)
            n = 0
        if n >= 5:          # een volle rij: meteen door, anders even wachten
            continue
        try:
            await asyncio.wait_for(stop.wait(), timeout=1.0)
        except asyncio.TimeoutError:
            pass
