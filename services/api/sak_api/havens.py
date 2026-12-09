"""Veilige havens (Boaz 09-12-2026): aangesloten horeca waar je altijd kunt
aankloppen. Er staat altijd een portier, en meestal iemand met EHBO.

Op de openbare kaart staat een haven ALLEEN als hij nu open is: een gesloten
zaak tonen als veilige plek is gevaarlijk. De beheerder voert ze in.
"""
import json
import threading
import time as klok
import uuid
from datetime import datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .contact import _beheerder
from .dashboard import AMSTERDAM, DAGEN, schone_openingstijden
from .db import pool

router = APIRouter()
BEWAAR = 60
_cache: dict[str, tuple[float, dict]] = {}
_slot = threading.Lock()


def open_tot(tijden: dict, nu: datetime) -> datetime | None:
    """Tot wanneer is hij open, of None als hij nu dicht is. Een dichttijd vóór
    de opentijd loopt door na middernacht (vr 22:00 tot 04:00 = za 04:00)."""
    lokaal = nu.astimezone(AMSTERDAM)
    for terug in (1, 0):  # gisteravond die nog doorloopt, dan vandaag
        dag = lokaal.date() - timedelta(days=terug)
        t = tijden.get(DAGEN[dag.weekday()])
        if not t:
            continue
        op = datetime.combine(dag, time.fromisoformat(t["open"]), AMSTERDAM)
        di = datetime.combine(dag, time.fromisoformat(t["dicht"]), AMSTERDAM)
        if di <= op:
            di += timedelta(days=1)
        if op <= lokaal < di:
            return di
    return None


@router.get("/api/kaart/havens")
def open_havens(response: Response):
    """Openbaar: alleen havens die NU open zijn. Geen ids van interne records."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Cache-Control"] = f"public, max-age={BEWAAR}"
    nu_m = klok.monotonic()
    with _slot:
        hit = _cache.get("open")
        if hit and nu_m - hit[0] < BEWAAR:
            return hit[1]
    nu = datetime.now(timezone.utc)
    with pool().connection() as con:
        rijen = con.execute("select naam, adres, lat, lng, ehbo, openingstijden from sak.veilige_haven"
                            " where actief order by naam").fetchall()
    havens = []
    for r in rijen:
        tot = open_tot(r["openingstijden"], nu)
        if tot:
            # Elke dag open gelijk aan dicht: dag en nacht open. "Open tot 00:00" zou misleiden.
            tijden = r["openingstijden"]
            heel = len(tijden) == 7 and all(t["open"] == t["dicht"] for t in tijden.values())
            havens.append({"naam": r["naam"], "adres": r["adres"], "lat": r["lat"], "lng": r["lng"],
                           "portier": True, "ehbo": r["ehbo"], "openTot": None if heel else tot.strftime("%H:%M")})
    d = {"havens": havens, "ververst": nu.replace(microsecond=0).isoformat()}
    with _slot:
        _cache["open"] = (nu_m, d)
    return d


class Haven(BaseModel):
    naam: str = Field(max_length=100)
    adres: str = Field(max_length=200)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    ehbo: bool = False
    openingstijden: dict[str, dict[str, str]] = Field(default_factory=dict)
    actief: bool = True


def _schoon(h: Haven) -> tuple:
    if len(h.naam.strip()) < 2 or len(h.adres.strip()) < 2:
        raise HTTPException(422, {"fout": "Vul naam en adres in."})
    tijden = schone_openingstijden(h.openingstijden)
    if not tijden:
        raise HTTPException(422, {"fout": "Vul de openingstijden in van minstens één dag: alleen dan staat hij op de kaart."})
    return h.naam.strip(), h.adres.strip(), h.lat, h.lng, h.ehbo, json.dumps(tijden), h.actief


def _lijst(con) -> dict:
    nu = datetime.now(timezone.utc)
    rijen = con.execute("select * from sak.veilige_haven order by actief desc, naam").fetchall()
    return {"havens": [{
        "id": str(r["id"]), "naam": r["naam"], "adres": r["adres"], "lat": r["lat"], "lng": r["lng"],
        "ehbo": r["ehbo"], "openingstijden": r["openingstijden"], "actief": r["actief"],
        "nuOpen": bool(r["actief"] and open_tot(r["openingstijden"], nu)),
    } for r in rijen]}


@router.get("/api/sak/havens")
def havens(g: dict = Depends(_beheerder)):
    with pool().connection() as con:
        return _lijst(con)


@router.post("/api/sak/havens")
def nieuw(h: Haven, request: Request, g: dict = Depends(_beheerder)):
    v = _schoon(h)
    with pool().connection() as con:
        hid = con.execute("insert into sak.veilige_haven (naam, adres, lat, lng, ehbo, openingstijden, actief)"
                          " values (%s, %s, %s, %s, %s, %s, %s) returning id", v).fetchone()["id"]
        _audit(con, g["id"], "haven.nieuw", _ip(request), haven=str(hid), naam=v[0])
    _cache.clear()
    with pool().connection() as con:
        return _lijst(con)


@router.put("/api/sak/havens/{hid}")
def wijzig(hid: uuid.UUID, h: Haven, request: Request, g: dict = Depends(_beheerder)):
    v = _schoon(h)
    with pool().connection() as con:
        r = con.execute("update sak.veilige_haven set naam = %s, adres = %s, lat = %s, lng = %s, ehbo = %s,"
                        " openingstijden = %s, actief = %s, gewijzigd = now() where id = %s returning id", (*v, hid)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze veilige haven bestaat niet."})
        _audit(con, g["id"], "haven.gewijzigd", _ip(request), haven=str(hid), naam=v[0], actief=v[6])
    _cache.clear()
    with pool().connection() as con:
        return _lijst(con)
