"""Verdieping bij de hulpknop (Boaz, 10-12-2026). Zie docs/verdieping.md.

Hoe het werkt, in drie stukken:

1. **Referentie.** Eén telefoon met de app ligt stil op een bekende verdieping
   (de post) en stuurt elke 30 s de luchtdruk. Daarmee valt het weer weg: een
   naderend lagedrukgebied verschuift de druk in een paar uur met meer dan een
   verdieping, maar binnen en buiten tegelijk.
2. **Ijken.** Elke barometer heeft een eigen vaste afwijking (tot ±1 hPa, dat
   is ±2,5 verdieping). Die meten we op een moment dat bekend is waar de
   telefoon ligt: bij het inchecken in de app (de ingang), of als beheer zegt
   "iedereen staat nu op verdieping N" (de briefing).
3. **Hulpknop.** Direct na de tik meet de telefoon en stuurt de luchtdruk achter
   de hulpmelding aan (een eigen verzoek: de hulpmelding zelf wacht nooit op een
   sensor). De server rekent de verdieping uit en zet erbij waar die op rust.

Telefoons van personeel sturen alleen bij een ijkmoment en bij een hulpknop een
meting. Er is dus geen spoor van waar iemand de hele avond was.

Geen verzonnen cijfers (architectuur regel 5): de meldkamer ziet een verdieping,
"2 of 3" als het ertussen valt, of "onbekend" met de reden. Geen percentage.
"""
import json
import math
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .getikt import getikt
from .opdrachten import personeel_gebruiker
from .personeelsbeheer import _project, beheer_gebruiker

router = APIRouter()

# Hoogte uit drukverschil (barometrische formule, binnen ~20 °C):
# h = R·T/(M·g) · ln(p1/p2) = 29,27 m/K · 293 K · ln(p1/p2).
SCHAAL_M = 29.27 * 293.0
# Zo dicht bij een hele verdieping noemen we hem zeker (fractie van de verdiepinghoogte).
ZEKER = 0.3
# Een referentiemeting telt tot zo ver van het moment van de hulpknop of het ijken.
REF_VENSTER = timedelta(minutes=3)
# Een ijking is zo lang bruikbaar (één dienst; de afwijking van een barometer is stabiel).
IJK_GELDIG = timedelta(hours=18)
# Na het inchecken telt een meting zo lang als "bij de ingang".
INCHECK_VENSTER = timedelta(minutes=3)
IJKVENSTER = timedelta(minutes=3)
BEWAAR_REF = timedelta(days=2)


def hoogte(p_onder: float, p_boven: float) -> float:
    """Hoeveel meter p_boven hoger ligt dan p_onder."""
    return SCHAAL_M * math.log(p_onder / p_boven)


def bereken(*, hpa: float, ref_hpa: float, ijk: dict, ref_verdieping: int,
            hoogte_m: float, laagste: int, hoogste: int) -> dict:
    """De rekensom, zonder database. `ijk` heeft hpa, ref_hpa en verdieping.

    De afwijking van de telefoon t.o.v. de referentie volgt uit het ijkmoment:
    toen lag hij (ijk.verdieping - ref_verdieping) verdiepingen hoger, maar de
    druk zei iets anders. Dat verschil trekken we er nu weer af."""
    verwacht = (ijk["verdieping"] - ref_verdieping) * hoogte_m
    afwijking = hoogte(ijk["ref_hpa"], ijk["hpa"]) - verwacht
    h = hoogte(ref_hpa, hpa) - afwijking
    f = ref_verdieping + h / hoogte_m
    if f < laagste - 0.5 or f > hoogste + 0.5:
        return {"verdieping": None, "of": None, "zeker": False, "f": f, "h": h,
                "uitleg": f"Meting valt buiten het gebouw ({h:+.1f} m t.o.v. de referentie)"}
    n = min(max(round(f), laagste), hoogste)
    d = f - n
    if abs(d) <= ZEKER:
        return {"verdieping": n, "of": None, "zeker": True, "f": f, "h": h, "uitleg": ""}
    ander = n + (1 if d > 0 else -1)
    if ander < laagste or ander > hoogste:
        return {"verdieping": n, "of": None, "zeker": True, "f": f, "h": h, "uitleg": ""}
    return {"verdieping": n, "of": ander, "zeker": False, "f": f, "h": h,
            "uitleg": "Tussen twee verdiepingen (trap?)"}


def naam(n: int | None) -> str:
    if n is None:
        return "onbekend"
    return "begane grond" if n == 0 else f"kelder {-n}" if n < 0 else f"{n}e verdieping"


# ================================================================ database

def _instelling(con, pid) -> dict | None:
    return con.execute("select * from sak.verdieping_instelling where project_id = %s", (pid,)).fetchone()


def _ref(con, pid, wie, tijd: datetime) -> dict | None:
    """De meting van DEZE referentietelefoon die het dichtst bij `tijd` ligt, binnen het venster.
    Alleen van hem: een andere telefoon heeft een andere afwijking."""
    if wie is None:
        return None
    return con.execute(
        "select tijd, hpa from sak.luchtdruk_referentie where project_id = %s and gebruiker_id = %s"
        " and tijd between %s and %s order by abs(extract(epoch from tijd - %s)) limit 1",
        (pid, wie, tijd - REF_VENSTER, tijd + REF_VENSTER, tijd)).fetchone()


def _ijk(con, pid, gid, tijd: datetime) -> dict | None:
    return con.execute(
        "select tijd, verdieping, hpa, ref_hpa, ref_gebruiker, ref_verdieping, bron from sak.luchtdruk_ijk"
        " where project_id = %s and gebruiker_id = %s and tijd <= %s and tijd > %s"
        " order by (ref_hpa is not null) desc, tijd desc limit 1",
        (pid, gid, tijd + timedelta(seconds=5), tijd - IJK_GELDIG)).fetchone()


def bepaal(con, pid, gid, tijd: datetime, hpa: float | None, geen_barometer: bool) -> dict:
    """Alles wat de meldkamer bij een hulpmelding laat zien, met de herkomst."""
    inst = _instelling(con, pid)
    herkomst: dict = {"gemeten": tijd.isoformat()}
    if geen_barometer or hpa is None:
        return {"verdieping": None, "of": None, "uitleg": "Deze telefoon heeft geen barometer", "herkomst": herkomst}
    herkomst["hpa"] = round(hpa, 2)
    ijk = _ijk(con, pid, gid, tijd)
    if ijk is None:
        return {"verdieping": None, "of": None, "uitleg": "Telefoon niet geijkt in deze dienst", "herkomst": herkomst}
    herkomst["ijk"] = {"tijd": ijk["tijd"].isoformat(), "verdieping": ijk["verdieping"], "bron": ijk["bron"]}
    if ijk["ref_hpa"] is None:
        return {"verdieping": None, "of": None, "herkomst": herkomst,
                "uitleg": "Bij het ijken gaf de referentietelefoon geen meting"}
    if ijk["ref_gebruiker"] != inst["referentie_gebruiker"] or ijk["ref_verdieping"] != inst["referentie_verdieping"]:
        return {"verdieping": None, "of": None, "herkomst": herkomst,
                "uitleg": "Referentietelefoon gewisseld of verplaatst na het ijken: opnieuw ijken"}
    ref = _ref(con, pid, inst["referentie_gebruiker"], tijd)
    if ref is None:
        return {"verdieping": None, "of": None, "herkomst": herkomst,
                "uitleg": "De referentietelefoon geeft geen meting"}
    herkomst["referentie"] = {"tijd": ref["tijd"].isoformat(), "hpa": round(ref["hpa"], 2)}
    u = bereken(hpa=hpa, ref_hpa=ref["hpa"], ijk=ijk, ref_verdieping=inst["referentie_verdieping"],
                hoogte_m=float(inst["hoogte_m"]), laagste=inst["laagste"], hoogste=inst["hoogste"])
    herkomst["hoogte_m"] = round(u["h"], 1)
    return {"verdieping": u["verdieping"], "of": u["of"], "uitleg": u["uitleg"], "herkomst": herkomst}


def positie_uit(r: dict | None) -> dict | None:
    """Voor de meldkamer (lijst en detail)."""
    if not r:
        return None
    v, o = r.get("verdieping"), r.get("of_verdieping")
    tekst = (f"Verdieping {v} of {o}" if v is not None and o is not None
             else f"Verdieping {v}" if v is not None else "Verdieping onbekend")
    iso = lambda t: t if isinstance(t, str) or t is None else t.isoformat()  # noqa: E731  (to_jsonb geeft tekst)
    gps = None
    if r.get("lat") is not None:
        gps = {"lat": r["lat"], "lng": r["lng"], "nauwkeurigheid": r.get("gps_nauwkeurigheid_m"),
               "tijd": iso(r.get("gps_gemeten"))}
    return {"verdieping": v, "of": o, "tekst": tekst, "naam": naam(v), "uitleg": r.get("uitleg") or "",
            "gemeten": iso(r.get("gemeten")), "herkomst": r.get("herkomst") or {},
            # Oude rijen (vóór 033) hebben geen kolom: die bestonden alleen met de verdieping aan.
            "verdiepingAan": r.get("verdieping_aan", True) is not False,
            "gps": gps, "gpsUitleg": r.get("gps_uitleg"), "bron": r.get("bron") or "app"}


# ================================================================ telefoon

def _mijn_projecten(g) -> list:
    return [p["project_id"] for p in g["plekken"]]


@router.get("/api/mobiel/verdieping")
def mijn_verdieping(g: dict = Depends(personeel_gebruiker)):
    """Alleen de app vraagt dit (Chrome kan geen luchtdruk lezen)."""
    with pool().connection() as con:
        uit = []
        for pid in _mijn_projecten(g):
            i = _instelling(con, pid)
            uit.append({"projectId": str(pid), "aan": bool(i and i["aan"]),
                        "referentie": bool(i and i["aan"] and i["referentie_gebruiker"] == g["id"]),
                        "referentieVerdieping": i["referentie_verdieping"] if i else None})
    return {"projecten": uit}


class Druk(BaseModel):
    hpa: float = Field(ge=800, le=1100)


@router.post("/api/mobiel/luchtdruk/referentie")
def referentie(body: Druk, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        pids = [r["project_id"] for r in con.execute(
            "select project_id from sak.verdieping_instelling where aan and referentie_gebruiker = %s"
            " and project_id = any(%s)", (g["id"], _mijn_projecten(g))).fetchall()]
        if not pids:
            raise HTTPException(403, {"fout": "Deze telefoon is niet de referentie."})
        for pid in pids:
            con.execute("insert into sak.luchtdruk_referentie (project_id, gebruiker_id, hpa) values (%s, %s, %s)",
                        (pid, g["id"], body.hpa))
            con.execute("delete from sak.luchtdruk_referentie where project_id = %s and tijd < now() - %s",
                        (pid, BEWAAR_REF))
    return {"ok": True}


class Ijk(BaseModel):
    hpa: float = Field(ge=800, le=1100)
    bron: Literal["inchecken", "beheer"]


@router.post("/api/mobiel/luchtdruk/ijk")
def ijken(body: Ijk, g: dict = Depends(personeel_gebruiker)):
    """Een meting op een moment dat bekend is waar de telefoon ligt."""
    with pool().connection() as con:
        nu = con.execute("select now() as t").fetchone()["t"]
        for pid in _mijn_projecten(g):
            i = _instelling(con, pid)
            if not i or not i["aan"]:
                continue
            if body.bron == "inchecken":
                scan = con.execute("select max(tijd) as t from sak.incheck where project_id = %s and gebruiker_id = %s"
                                   " and soort in ('aangemeld', 'ingecheckt')", (pid, g["id"])).fetchone()["t"]
                if scan is None or nu - scan > INCHECK_VENSTER:
                    continue
                verdieping = i["ingang_verdieping"]
            else:
                v = con.execute("select verdieping from sak.ijkvenster where project_id = %s and open_tot > now()",
                                (pid,)).fetchone()
                if v is None:
                    continue
                verdieping = v["verdieping"]
            ref = _ref(con, pid, i["referentie_gebruiker"], nu)
            con.execute("insert into sak.luchtdruk_ijk (project_id, gebruiker_id, verdieping, hpa, ref_hpa, ref_gebruiker,"
                        " ref_verdieping, bron) values (%s, %s, %s, %s, %s, %s, %s, %s)",
                        (pid, g["id"], verdieping, body.hpa, ref["hpa"] if ref else None, i["referentie_gebruiker"],
                         i["referentie_verdieping"], body.bron))
            return {"geijkt": ref is not None, "verdieping": verdieping,
                    "uitleg": "" if ref else "De referentietelefoon geeft geen meting: ijken telt niet."}
    return {"geijkt": False, "verdieping": None, "uitleg": "Geen ijkmoment open."}


class Gps(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    nauwkeurigheid: float = Field(ge=0, le=100_000)   # meter, straal zoals het toestel hem geeft
    tijd: datetime                                     # wanneer het toestel de plek bepaalde


# Waarom een telefoon geen plek meestuurt, in woorden voor de centralist.
GPS_FOUT = {
    "geen-toestemming": "Geen GPS: locatie staat op de telefoon niet aan voor SAK",
    "geen-fix": "Geen GPS: de telefoon vond binnen de tijd geen plek",
    "geen-gps": "Geen GPS: deze telefoon of browser kan geen plek bepalen",
}


class Positie(BaseModel):
    hpa: float | None = Field(default=None, ge=800, le=1100)
    geenBarometer: bool = False
    gps: Gps | None = None
    gpsFout: Literal["geen-toestemming", "geen-fix", "geen-gps"] | None = None
    bron: Literal["app", "browser", "noodknop"] = "app"


@router.post("/api/mobiel/hulp/{mid}/positie")
def hulp_positie(mid: uuid.UUID, body: Positie, g: dict = Depends(personeel_gebruiker)):
    """De meting die direct na een hulpknop volgt: verdieping (als die aan staat)
    en GPS (altijd, Boaz 13-12-2026). Eén keer: opnieuw versturen (slecht bereik)
    verandert niets aan wat er al staat."""
    with pool().connection() as con:
        m = con.execute("select project_id, door, soort from sak.melding where id = %s", (mid,)).fetchone()
        if m is None or m["door"] != g["id"] or not m["soort"].startswith("hulp-"):
            raise HTTPException(404, {"fout": "Deze hulpvraag bestaat niet."})
        i = _instelling(con, m["project_id"])
        aan = bool(i and i["aan"])
        heeft_gps = body.gps is not None or body.gpsFout is not None
        if not aan and not heeft_gps:
            return {"positie": None}
        tijd = getikt() or con.execute("select now() as t").fetchone()["t"]
        if aan:
            p = bepaal(con, m["project_id"], g["id"], tijd, body.hpa, body.geenBarometer)
        else:
            # Zonder referentie zegt een luchtdruk niets over de verdieping: niet bewaren.
            p = {"verdieping": None, "of": None, "uitleg": "", "herkomst": {"gemeten": tijd.isoformat()}}
        gps = body.gps
        gps_uitleg = None if gps else GPS_FOUT.get(body.gpsFout or "") if heeft_gps else None
        nieuw = con.execute(
            "insert into sak.hulp_positie (melding_id, gemeten, hpa, verdieping, of_verdieping, uitleg, herkomst,"
            " verdieping_aan, lat, lng, gps_nauwkeurigheid_m, gps_gemeten, gps_uitleg, bron)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
            " on conflict (melding_id) do nothing returning melding_id",
            (mid, tijd, body.hpa if aan else None, p["verdieping"], p["of"], p["uitleg"], json.dumps(p["herkomst"]),
             aan, gps.lat if gps else None, gps.lng if gps else None, gps.nauwkeurigheid if gps else None,
             gps.tijd if gps else None, gps_uitleg, body.bron)).fetchone()
        if nieuw:
            details = {"verdieping": p["verdieping"], "of": p["of"], "uitleg": p["uitleg"], **p["herkomst"],
                       "bron": body.bron}
            if gps:
                details["gps"] = {"lat": gps.lat, "lng": gps.lng, "nauwkeurigheid": gps.nauwkeurigheid,
                                  "tijd": gps.tijd.isoformat()}
            elif gps_uitleg:
                details["gps"] = {"uitleg": gps_uitleg}
            con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, %s, %s)",
                        (mid, g["id"], "positie.bepaald", json.dumps(details, default=str)))
            con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(mid),))
        r = con.execute("select * from sak.hulp_positie where melding_id = %s", (mid,)).fetchone()
    return {"positie": positie_uit(r)}


# ================================================================ beheer

def _beheer_uit(con, pid) -> dict:
    i = _instelling(con, pid) or {"aan": False, "laagste": 0, "hoogste": 4, "hoogte_m": 3.5, "referentie_gebruiker": None,
                                  "referentie_verdieping": 0, "ingang_verdieping": 0}
    ref_naam = None
    if i["referentie_gebruiker"]:
        ref_naam = con.execute("select naam from auth.gebruiker where id = %s", (i["referentie_gebruiker"],)).fetchone()["naam"]
    laatste = con.execute("select tijd, hpa, now() as nu from sak.luchtdruk_referentie where project_id = %s"
                          " and gebruiker_id = %s order by tijd desc limit 1", (pid, i["referentie_gebruiker"])).fetchone()
    venster = con.execute("select verdieping, open_tot from sak.ijkvenster where project_id = %s and open_tot > now()",
                          (pid,)).fetchone()
    ijk = con.execute(
        "select distinct on (gebruiker_id) gebruiker_id, tijd, verdieping, bron,"
        "   ref_hpa is not null and ref_gebruiker is not distinct from %s and ref_verdieping = %s as bruikbaar"
        " from sak.luchtdruk_ijk where project_id = %s and tijd > now() - %s"
        " order by gebruiker_id, (ref_hpa is not null) desc, tijd desc",
        (i["referentie_gebruiker"], i["referentie_verdieping"], pid, IJK_GELDIG)).fetchall()
    return {
        "aan": i["aan"], "laagste": i["laagste"], "hoogste": i["hoogste"], "hoogteM": float(i["hoogte_m"]),
        "referentieGebruiker": str(i["referentie_gebruiker"]) if i["referentie_gebruiker"] else None,
        "referentieNaam": ref_naam, "referentieVerdieping": i["referentie_verdieping"],
        "ingangVerdieping": i["ingang_verdieping"],
        "laatsteReferentie": ({"tijd": laatste["tijd"].isoformat(), "hpa": round(laatste["hpa"], 2),
                               "secondenGeleden": int((laatste["nu"] - laatste["tijd"]).total_seconds())}
                              if laatste else None),
        "ijkvenster": ({"verdieping": venster["verdieping"], "openTot": venster["open_tot"].isoformat()}
                       if venster else None),
        "geijkt": {str(r["gebruiker_id"]): {"tijd": r["tijd"].isoformat(), "verdieping": r["verdieping"],
                                            "bron": r["bron"], "bruikbaar": r["bruikbaar"]} for r in ijk},
    }


@router.get("/api/sak/beheer/{pid}/verdieping")
def beheer_verdieping(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        _project(con, pid)
        return _beheer_uit(con, pid)


class Instelling(BaseModel):
    aan: bool
    laagste: int = Field(ge=-5, le=60)
    hoogste: int = Field(ge=-5, le=60)
    hoogteM: float = Field(ge=2, le=8)
    referentieGebruiker: uuid.UUID | None = None
    referentieVerdieping: int = Field(ge=-5, le=60)
    ingangVerdieping: int = Field(ge=-5, le=60)


@router.post("/api/sak/beheer/{pid}/verdieping")
def zet_verdieping(pid: uuid.UUID, body: Instelling, request: Request, g: dict = Depends(beheer_gebruiker)):
    if body.laagste > body.hoogste:
        raise HTTPException(422, {"fout": "De laagste verdieping ligt boven de hoogste."})
    for n in (body.referentieVerdieping, body.ingangVerdieping):
        if not body.laagste <= n <= body.hoogste:
            raise HTTPException(422, {"fout": "Referentie en ingang moeten in het gebouw liggen."})
    with pool().connection() as con:
        _project(con, pid)
        if body.referentieGebruiker and not con.execute(
                "select 1 from sak.personeel where project_id = %s and gebruiker_id = %s and actief",
                (pid, body.referentieGebruiker)).fetchone():
            raise HTTPException(422, {"fout": "De referentietelefoon moet van iemand in dit project zijn."})
        con.execute(
            "insert into sak.verdieping_instelling (project_id, aan, laagste, hoogste, hoogte_m, referentie_gebruiker,"
            " referentie_verdieping, ingang_verdieping) values (%s, %s, %s, %s, %s, %s, %s, %s)"
            " on conflict (project_id) do update set aan = excluded.aan, laagste = excluded.laagste,"
            " hoogste = excluded.hoogste, hoogte_m = excluded.hoogte_m, referentie_gebruiker = excluded.referentie_gebruiker,"
            " referentie_verdieping = excluded.referentie_verdieping, ingang_verdieping = excluded.ingang_verdieping,"
            " gewijzigd = now()",
            (pid, body.aan, body.laagste, body.hoogste, body.hoogteM, body.referentieGebruiker,
             body.referentieVerdieping, body.ingangVerdieping))
        _audit(con, g["id"], "beheer.verdieping", _ip(request), project=str(pid), **body.model_dump(mode="json"))
        # De referentietelefoon hoort het meteen (hij gaat meten of stopt).
        con.execute("select pg_notify('opdracht', json_build_object('verdieping', %s::text, 'project', %s::text)::text)",
                    (str(pid), str(pid)))
        return _beheer_uit(con, pid)


class IjkNu(BaseModel):
    verdieping: int = Field(ge=-5, le=60)


@router.post("/api/sak/beheer/{pid}/verdieping/ijk")
def ijk_nu(pid: uuid.UUID, body: IjkNu, request: Request, g: dict = Depends(beheer_gebruiker)):
    """"Iedereen staat nu op verdieping N" (de briefing). Elke telefoon met de app
    open meet en ijkt zich; beheer ziet per persoon of het lukte."""
    with pool().connection() as con:
        _project(con, pid)
        i = _instelling(con, pid)
        if not i or not i["aan"]:
            raise HTTPException(409, {"fout": "Zet de verdieping eerst aan."})
        if not i["laagste"] <= body.verdieping <= i["hoogste"]:
            raise HTTPException(422, {"fout": "Die verdieping ligt niet in het gebouw."})
        con.execute(
            "insert into sak.ijkvenster (project_id, verdieping, open_tot, door) values (%s, %s, now() + %s, %s)"
            " on conflict (project_id) do update set verdieping = excluded.verdieping, open_tot = excluded.open_tot,"
            " door = excluded.door", (pid, body.verdieping, IJKVENSTER, g["id"]))
        _audit(con, g["id"], "beheer.verdieping.ijk", _ip(request), project=str(pid), verdieping=body.verdieping)
        con.execute("select pg_notify('opdracht', json_build_object('ijk', %s::text, 'project', %s::text)::text)",
                    (str(pid), str(pid)))
        return _beheer_uit(con, pid)
