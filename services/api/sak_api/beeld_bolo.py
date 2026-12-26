"""BOLO op live beeld (Boaz 26-12-2026): een signalement uitzetten binnen een evenement, waarna AI
op de live camera's meekijkt en een mogelijke treffer in goud aan de meldkamer toont.

- Bouwt op zoeken met AI (beeld_ai.py): dezelfde schakelaar per evenement (standaard uit, de
  beheerder zet hem aan), hetzelfde model van Systeem, hetzelfde maandplafond, dezelfde regels voor
  het model: GEEN gezichtsherkenning, GEEN huidskleur, alleen kleding en kenmerken.
- Een BOLO heeft altijd een eind (hooguit 8 uur) en stopt dan vanzelf.
- De beeldserver (bolo.sh) leest per camera elke `interval_s` seconden één beeld van de live
  stroom, verkleind, en zet het in de objectopslag; SAK stuurt die plaatjes in groepjes naar het
  model. Bekeken zonder treffer: meteen weg.
- Een treffer is goud tot een mens Klopt of Klopt niet zegt. Klopt hangt hem aan de melding van
  de BOLO (of maakt die melding), met de id's: BOLO, treffer en camera.
- Kan de AI niet meekijken (storing, plafond, geen beeld binnen), dan staat dat bij de BOLO met de
  reden. Een BOLO die stil niets doet mag nooit op "niets gevonden" lijken (regel 2).
"""
import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse, RedirectResponse
from pydantic import BaseModel, Field

from . import objectopslag
from . import taalmodel as tm
from .auth import _audit, _ip
from .beeld import _dienst_ok, meldkamer
from .beeld_ai import (MAAND_LIMIET, PER_KEER, SYSTEEM_ZOEK, _haal, _maak, _weg, invoer, kosten, maand_kosten,
                       schat, schema_zoek, stand as ai_stand)
from .db import pool

router = APIRouter()

INTERVAL = 5                         # seconden tussen twee beelden van één camera
MAX_DUUR = timedelta(hours=8)
TE_LAAT = timedelta(seconds=60)      # een live beeld dat dan nog niet bekeken is, zegt niets meer
GEVRAAGD_MAX = timedelta(seconds=30) # zo lang mag de beeldserver over één beeld doen
VOLG_INTERVAL = 2                    # na een mogelijke treffer: zo vaak per camera
VOLG_DUUR = timedelta(minutes=5)     # zo lang na de laatste mogelijke treffer
ZELFDE = timedelta(seconds=60)       # binnen deze tijd op dezelfde camera: dezelfde treffer, geen nieuwe kaart
STIL = timedelta(seconds=45)         # zo lang geen beeld bekeken terwijl er camera's live zijn: rood
REDEN = {"agressor": "agressor opsporen", "vermissing": "vermissing", "incident": "incident"}


def _nu() -> datetime:
    return datetime.now(timezone.utc)


def _camera_s(con, b: dict) -> list[dict]:
    """De camera's waar deze BOLO nu naar kan kijken: live, aan, doet mee met AI."""
    return con.execute(
        "select id, naam, pad, live, gepauzeerd, ai_mee from sak.beeld_bron where project_id = %s and actief"
        " and (%s::uuid[] is null or id = any(%s)) order by naam", (b["project_id"], b["bron_ids"], b["bron_ids"])).fetchall()


def _sluit_af(con) -> None:
    """Verlopen BOLO's dicht; wat er nog openstaat aan beelden gaat mee in opruimen."""
    con.execute("update sak.beeld_bolo set stand = 'verlopen', klaar_op = now() where stand = 'loopt' and tot <= now()")


def _uit(con, b: dict) -> dict:
    cams = _camera_s(con, b)
    kijkbaar = [c for c in cams if c["live"] and not c["gepauzeerd"] and c["ai_mee"]]
    treffers = con.execute(
        "select t.*, br.naam as bron, u.naam as door, m.nummer from sak.beeld_bolo_treffer t"
        " join sak.beeld_bron br on br.id = t.bron_id left join auth.gebruiker u on u.id = t.oordeel_door"
        " left join sak.melding m on m.id = t.melding_id where t.bolo_id = %s order by t.tijd desc limit 50",
        (b["id"],)).fetchall()
    bekeken = con.execute("select count(*) as n from sak.beeld_bolo_beeld where bolo_id = %s and stand in ('bekeken', 'weg')",
                          (b["id"],)).fetchone()["n"]
    # Waarom de AI nu niet meekijkt, als dat zo is. Leeg = hij kijkt mee.
    waarom = ""
    if b["stand"] == "loopt":
        if b["fout"]:
            waarom = b["fout"]
        elif not kijkbaar:
            waarom = ("Geen van de camera's heeft nu beeld dat mee mag doen met AI."
                      if cams else "Er is geen camera meer die bij deze BOLO hoort.")
        elif (b["laatst_bekeken"] or b["gemaakt"]) < _nu() - STIL:
            waarom = "Er komen geen beelden binnen van de beeldserver."
    elif b["stand"] == "limiet":
        waarom = b["fout"]
    m = con.execute("select nummer from sak.melding where id = %s", (b["melding_id"],)).fetchone() if b["melding_id"] else None
    return {"id": str(b["id"]), "vraag": b["vraag"], "reden": b["reden"], "stand": b["stand"], "waarom": waarom,
            "tot": b["tot"].isoformat(), "gemaakt": b["gemaakt"].isoformat(), "door": b.get("door"),
            "klaarOp": b["klaar_op"].isoformat() if b["klaar_op"] else None,
            "laatstBekeken": b["laatst_bekeken"].isoformat() if b["laatst_bekeken"] else None,
            "model": b["model"], "kosten": round(float(b["kosten"]), 4), "schatting": round(float(b["schatting"]), 4),
            "bekeken": bekeken, "camera_s": len(cams), "kijkt": len(kijkbaar),
            "alleCamera_s": b["bron_ids"] is None,
            "meldingId": str(b["melding_id"]) if b["melding_id"] else None, "meldingNummer": m["nummer"] if m else None,
            "soort": b["soort"], "aanvullingen": b["aanvullingen"],
            "volgt": b["stand"] == "loopt" and b["volgen_tot"] is not None and b["volgen_tot"] > _nu(),
            "volgenTot": b["volgen_tot"].isoformat() if b["volgen_tot"] else None,
            "treffers": [{"id": str(t["id"]), "bronId": str(t["bron_id"]), "bron": t["bron"], "tijd": t["tijd"].isoformat(),
                          "gezienTot": t["gezien_tot"].isoformat() if t["gezien_tot"] else None,
                          "mate": t["mate"], "waarom": t["waarom"], "oordeel": t["oordeel"], "oordeelDoor": t["door"],
                          "meldingId": str(t["melding_id"]) if t["melding_id"] else None, "meldingNummer": t["nummer"]}
                         for t in treffers]}


def lijst(con, pid) -> list[dict]:
    _sluit_af(con)
    rijen = con.execute("select b.*, u.naam as door from sak.beeld_bolo b join auth.gebruiker u on u.id = b.gemaakt_door"
                        " where b.project_id = %s and (b.stand = 'loopt' or b.klaar_op > now() - interval '12 hours')"
                        " order by (b.stand = 'loopt') desc, b.gemaakt desc limit 20", (pid,)).fetchall()
    return [_uit(con, b) for b in rijen]


@router.get("/api/sak/beeld/{pid}/bolo")
def bolo_lijst(pid: uuid.UUID, g: dict = Depends(meldkamer)):
    from .dashboard import _project
    from .soorten import lijst as soorten
    with pool().connection() as con:
        p = _project(con, pid)
        open_ = con.execute("select id, nummer, tekst, locatie from sak.melding where project_id = %s"
                            " and status in ('Nieuw', 'In behandeling') and hoort_bij is null"
                            " order by tijd desc limit 30", (pid,)).fetchall()
        return {"bolo": lijst(con, pid), "ai": ai_stand(con, pid), "interval": INTERVAL,
                "soorten": soorten(p["categorieen"]),
                "meldingen": [{"id": str(m["id"]), "nummer": m["nummer"], "tekst": (m["tekst"] or "")[:80],
                               "locatie": m["locatie"]} for m in open_]}


class Nieuw(BaseModel):
    vraag: str = Field(min_length=3, max_length=600)
    reden: Literal["agressor", "vermissing", "incident"]
    minuten: int = Field(ge=10, le=int(MAX_DUUR.total_seconds() // 60))
    bronIds: list[uuid.UUID] | None = Field(default=None, max_length=60)   # None: alle camera's die meedoen met AI
    meldingId: uuid.UUID | None = None
    soort: str | None = Field(default=None, max_length=60)
    alleenSchatting: bool = False


@router.post("/api/sak/beeld/{pid}/bolo")
def bolo_start(pid: uuid.UUID, body: Nieuw, request: Request, g: dict = Depends(meldkamer)):
    from .dashboard import _project
    from .soorten import lijst as soorten
    with pool().connection() as con:
        st = ai_stand(con, pid)
        if not st["aan"]:
            raise HTTPException(409, {"fout": "AI in beeld staat uit voor dit evenement. De beheerder zet het aan (Bediening)."})
        if not st["ingesteld"]:
            raise HTTPException(409, {"fout": f"Het taalmodel is niet ingesteld op Systeem: {st['waarom']}"})
        if objectopslag.instelling() is None:
            raise HTTPException(409, {"fout": "Er is geen objectopslag gekoppeld: de live beelden kunnen nergens heen."})
        if body.bronIds is not None:
            if not body.bronIds:
                raise HTTPException(422, {"fout": "Kies minstens één camera."})
            rijen = con.execute("select id, naam, ai_mee from sak.beeld_bron where project_id = %s and actief and id = any(%s)",
                                (pid, body.bronIds)).fetchall()
            if len(rijen) != len(set(body.bronIds)):
                raise HTTPException(422, {"fout": "Een van die camera's hoort niet (meer) bij dit evenement."})
            niet = sorted(r["naam"] for r in rijen if not r["ai_mee"])
            if niet:
                raise HTTPException(422, {"fout": f"Doet niet mee met AI (Bediening): {', '.join(niet)}."})
            n = len(rijen)
        else:
            n = con.execute("select count(*) as n from sak.beeld_bron where project_id = %s and actief and ai_mee",
                            (pid,)).fetchone()["n"]
            if not n:
                raise HTTPException(422, {"fout": "Er is geen camera die meedoet met AI."})
        if body.meldingId and not con.execute("select 1 from sak.melding where id = %s and project_id = %s",
                                              (body.meldingId, pid)).fetchone():
            raise HTTPException(422, {"fout": "Die melding hoort niet bij dit evenement."})
        soort = None
        if not body.meldingId:
            if not body.soort or body.soort not in {s["sleutel"] for s in soorten(_project(con, pid)["categorieen"])}:
                raise HTTPException(422, {"fout": "Kies bij welke melding de treffers horen, of de soort van een nieuwe melding."})
            soort = body.soort
        beelden = n * body.minuten * 60 // INTERVAL
        schatting = schat(st["model"], beelden)
        over = round(MAAND_LIMIET - st["maandKosten"], 2)
        uit = {"camera_s": n, "beelden": beelden, "schatting": schatting, "model": st["model"], "maandOver": over,
               # Bij het plafond stopt de BOLO vanzelf; zeg vooraf hoe lang dat ongeveer duurt.
               "minutenTotPlafond": int(over / schatting * body.minuten) if 0 < over < schatting else None}
        if body.alleenSchatting:
            return uit
        if over <= 0:
            raise HTTPException(409, {"fout": f"Het plafond van ${MAAND_LIMIET:.0f} per maand voor AI in beeld is bereikt."})
        bid = uuid.uuid4()
        con.execute("insert into sak.beeld_bolo (id, project_id, vraag, reden, bron_ids, interval_s, tot, model, schatting,"
                    " melding_id, soort, gemaakt_door) values (%s, %s, %s, %s, %s, %s, now() + %s, %s, %s, %s, %s, %s)",
                    (bid, pid, body.vraag.strip(), body.reden, body.bronIds, INTERVAL, timedelta(minutes=body.minuten),
                     st["model"], schatting, body.meldingId, soort, g["id"]))
        _audit(con, g["id"], "beeld.bolo_gestart", _ip(request), project=str(pid), bolo=str(bid), reden=body.reden,
               vraag=body.vraag.strip(), minuten=body.minuten, bronnen=[str(b) for b in body.bronIds] if body.bronIds else "alle",
               melding=str(body.meldingId) if body.meldingId else None, schatting=schatting)
        if body.meldingId:
            from .meldkamer import _log
            _log(con, body.meldingId, g, "bolo.gestart", bolo=str(bid), vraag=body.vraag.strip(), minuten=body.minuten)
        b = con.execute("select b.*, u.naam as door from sak.beeld_bolo b join auth.gebruiker u on u.id = b.gemaakt_door"
                        " where b.id = %s", (bid,)).fetchone()
        return {**uit, "bolo": _uit(con, b)}


@router.post("/api/sak/beeld/bolo/{bid}/stoppen")
def bolo_stop(bid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        r = con.execute("update sak.beeld_bolo set stand = 'gestopt', klaar_op = now(), gestopt_door = %s"
                        " where id = %s and stand = 'loopt' returning project_id, melding_id", (g["id"], bid)).fetchone()
        if r is None:
            raise HTTPException(409, {"fout": "Deze BOLO loopt niet (meer)."})
        _audit(con, g["id"], "beeld.bolo_gestopt", _ip(request), project=str(r["project_id"]), bolo=str(bid))
        if r["melding_id"]:
            from .meldkamer import _log
            _log(con, r["melding_id"], g, "bolo.gestopt", bolo=str(bid))
    return {"ok": True}


class Aanvulling(BaseModel):
    tekst: str = Field(min_length=2, max_length=300)


@router.post("/api/sak/beeld/bolo/{bid}/aanvullen")
def bolo_aanvullen(bid: uuid.UUID, body: Aanvulling, request: Request, g: dict = Depends(meldkamer)):
    """Meer informatie binnen (een collega, een melder): het signalement aanvullen terwijl de BOLO loopt.
    Wat er eerst stond blijft staan; de aanvulling staat erbij met tijd en naam, ook in het logboek."""
    import json
    a = {"tijd": _nu().isoformat(), "door": str(g["id"]), "naam": g.get("naam"), "tekst": body.tekst.strip()}
    with pool().connection() as con:
        r = con.execute("update sak.beeld_bolo set aanvullingen = aanvullingen || %s::jsonb where id = %s and stand = 'loopt'"
                        " returning project_id, melding_id", (json.dumps([a]), bid)).fetchone()
        if r is None:
            raise HTTPException(409, {"fout": "Deze BOLO loopt niet (meer)."})
        _audit(con, g["id"], "beeld.bolo_aangevuld", _ip(request), project=str(r["project_id"]), bolo=str(bid), tekst=a["tekst"])
        if r["melding_id"]:
            from .meldkamer import _log
            _log(con, r["melding_id"], g, "bolo.aangevuld", bolo=str(bid), tekst=a["tekst"])
        b = con.execute("select b.*, u.naam as door from sak.beeld_bolo b join auth.gebruiker u on u.id = b.gemaakt_door"
                        " where b.id = %s", (bid,)).fetchone()
        return _uit(con, b)


def signalement(b: dict) -> str:
    """Het signalement zoals het model het krijgt: het begin, en wat er later bij kwam (nieuwste telt)."""
    extra = [f"- {datetime.fromisoformat(x['tijd']).astimezone(_nl()):%H:%M} aangevuld: {x['tekst']}" for x in b["aanvullingen"] or []]
    return b["vraag"] + ("\nLater aangevuld (weegt mee; spreekt het het begin tegen, dan geldt de aanvulling):\n" + "\n".join(extra) if extra else "")


class Oordeel(BaseModel):
    oordeel: Literal["klopt", "klopt niet"]


@router.post("/api/sak/beeld/bolo-treffers/{tid}/oordeel")
def bolo_oordeel(tid: uuid.UUID, body: Oordeel, request: Request, g: dict = Depends(meldkamer)):
    """Klopt: de treffer hoort bij de melding van de BOLO (en maakt die zo nodig). Geeft de melding
    terug, zodat de meldkamer hem meteen opent."""
    from .meldkamer import _log
    with pool().connection() as con:
        t = con.execute("select t.*, br.naam as bron, br.positie, b.project_id, b.melding_id as bolo_melding, b.soort,"
                        " b.vraag, b.id as bolo from sak.beeld_bolo_treffer t join sak.beeld_bolo b on b.id = t.bolo_id"
                        " join sak.beeld_bron br on br.id = t.bron_id where t.id = %s for update of t, b", (tid,)).fetchone()
        if t is None:
            raise HTTPException(404, {"fout": "Onbekende treffer."})
        mid = None
        if body.oordeel == "klopt":
            mid = t["melding_id"] or t["bolo_melding"]
            if mid is None:
                mid = _nieuwe_melding(con, t, g)
                con.execute("update sak.beeld_bolo set melding_id = %s where id = %s", (mid, t["bolo"]))
            if t["melding_id"] is None:
                _log(con, mid, g, "bolo.treffer", bolo=str(t["bolo"]), treffer=str(tid), bron=str(t["bron_id"]),
                     camera=t["bron"], tijd=t["tijd"].isoformat(), waarom=t["waarom"])
        con.execute("update sak.beeld_bolo_treffer set oordeel = %s, oordeel_door = %s, oordeel_op = now(),"
                    " melding_id = coalesce(melding_id, %s) where id = %s", (body.oordeel, g["id"], mid, tid))
        if body.oordeel == "klopt niet":
            # Geen andere mogelijke treffer van de laatste minuten: niet meer volgen.
            con.execute("update sak.beeld_bolo set volgen_tot = null where id = %s and not exists (select 1 from"
                        " sak.beeld_bolo_treffer where bolo_id = %s and oordeel is distinct from 'klopt niet' and tijd > now() - %s)",
                        (t["bolo"], t["bolo"], VOLG_DUUR))
        _audit(con, g["id"], "beeld.bolo_oordeel", _ip(request), project=str(t["project_id"]), bolo=str(t["bolo"]),
               treffer=str(tid), oordeel=body.oordeel, melding=str(mid) if mid else None)
        m = con.execute("select nummer from sak.melding where id = %s", (mid,)).fetchone() if mid else None
    return {"ok": True, "meldingId": str(mid) if mid else None, "meldingNummer": m["nummer"] if m else None}


def _nieuwe_melding(con, t: dict, g: dict) -> uuid.UUID:
    from .dashboard import _project
    from .meldkamer import _log
    from .soorten import lijst as soorten, type_van
    pr = _project(con, t["project_id"])
    s = next((x for x in soorten(pr["categorieen"]) if x["sleutel"] == t["soort"]), None)
    if s is None:
        raise HTTPException(422, {"fout": "De soort van deze BOLO bestaat niet meer. Koppel de treffer aan een melding."})
    ty = type_van(pr["categorieen"], s["sleutel"]) or ("Overig", "P2")
    mid = uuid.uuid4()
    tekst = f"[{s['naam']}] BOLO: {t['vraag']}\nGezien op camera {t['bron']} om {t['tijd'].astimezone(_nl()):%H:%M:%S}."
    con.execute(
        "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
        " type, prioriteit, locatie, tekst, categorie, kanaal)"
        " values (%s, %s, %s, now(), 'medewerker', %s, 'club', %s, %s, %s, %s, %s, %s, 'camerabeelden')",
        (mid, pr["opdrachtgever_id"], t["project_id"], s["sleutel"], g["id"], ty[0], ty[1], (t["positie"] or t["bron"])[:200],
         tekst[:1900], s["sleutel"]))
    _log(con, mid, g, "binnengekomen", categorie=s["sleutel"], kanaal="camerabeelden", bolo=str(t["bolo"]))
    return mid


def _nl():
    from .beeld import _NL
    return _NL


@router.get("/api/sak/beeld/bolo-treffers/{tid}/beeld")
def bolo_treffer_beeld(tid: uuid.UUID, g: dict = Depends(meldkamer)):
    s3 = objectopslag.instelling()
    with pool().connection() as con:
        r = con.execute("select b.sleutel, b.stand from sak.beeld_bolo_treffer t join sak.beeld_bolo_beeld b"
                        " on b.id = t.beeld_id where t.id = %s", (tid,)).fetchone()
    if r is None or r["stand"] == "weg" or s3 is None:
        raise HTTPException(404, {"fout": "Dit beeld is er niet (meer)."})
    return RedirectResponse(objectopslag.link(s3, "GET", r["sleutel"], 300), status_code=302)


# ------------------------------------------------------------------ de beeldserver (bolo.sh)

@router.get("/api/beeld/boloklus", response_class=PlainTextResponse)
def boloklus(dienst: str | None = None):
    """Platte tekst, per regel "beeld <id> <pad> <uploadlink>": van deze camera's nu één live beeld.
    Of: "niets". Per camera hooguit één beeld per `interval_s`, ook als er meer BOLO's lopen."""
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    s3 = objectopslag.instelling()
    if s3 is None:
        return "niets\n"
    regels = []
    with pool().connection() as con:
        _sluit_af(con)
        con.execute("update sak.beeld_bolo_beeld set stand = 'mislukt', fout = 'de beeldserver leverde het niet'"
                    " where stand = 'gevraagd' and tijd < now() - %s", (GEVRAAGD_MAX,))
        rijen = con.execute(
            "select distinct on (br.id) b.id as bolo_id, b.project_id, br.id as bron_id, br.pad from sak.beeld_bolo b"
            " join sak.beeld_bron br on br.project_id = b.project_id and br.actief and br.live and not br.gepauzeerd and br.ai_mee"
            "  and (b.bron_ids is null or br.id = any(b.bron_ids))"
            " join sak.beeld_project bp on bp.project_id = b.project_id and bp.aan and bp.ai_aan"
            " where b.stand = 'loopt' and not exists (select 1 from sak.beeld_bolo_beeld x where x.bron_id = br.id"
            "  and x.tijd > now() - make_interval(secs => case when b.volgen_tot > now() then %s else b.interval_s end)"
            "  and x.stand <> 'mislukt')"
            # Loopt het model achter, dan geen nieuwe beelden: liever een gat dan een stapel oude beelden.
            " and (select count(*) from sak.beeld_bolo_beeld y where y.bolo_id = b.id and y.stand in ('gevraagd', 'binnen')) < 40"
            " order by br.id, b.gemaakt", (VOLG_INTERVAL,)).fetchall()
        for r in rijen:
            iid = uuid.uuid4()
            sleutel = f"bolo/{r['project_id']}/{r['bolo_id']}/{iid}.jpg"
            con.execute("insert into sak.beeld_bolo_beeld (id, bolo_id, bron_id, sleutel) values (%s, %s, %s, %s)",
                        (iid, r["bolo_id"], r["bron_id"], sleutel))
            regels.append(f"beeld {iid} {r['pad']} {objectopslag.link(s3, 'PUT', sleutel, 120)}")
    return ("\n".join(regels) + "\n") if regels else "niets\n"


class Binnen(BaseModel):
    fout: str = Field(default="", max_length=300)


@router.post("/api/beeld/boloklus/{iid}")
def boloklus_binnen(iid: uuid.UUID, body: Binnen, dienst: str | None = None):
    """De beeldserver zette het beeld in de opslag (fout leeg), of het lukte niet (fout = waarom)."""
    if not _dienst_ok(dienst):
        raise HTTPException(401, {"fout": "Onbekende mediadienst."})
    with pool().connection() as con:
        con.execute("update sak.beeld_bolo_beeld set stand = %s, fout = %s where id = %s and stand = 'gevraagd'",
                    ("mislukt" if body.fout else "binnen", body.fout, iid))
    return {"ok": True}


# ------------------------------------------------------------------ kijken (in de API, op de achtergrond)

def _zet_fout(con, bid, fout: str) -> None:
    con.execute("update sak.beeld_bolo set fout = %s, fout_op = case when %s = '' then null else coalesce(fout_op, now()) end"
                " where id = %s", (fout[:300], fout, bid))


def ronde(model: tm.Taalmodel | None = None, haal=None, verwijderaar=None) -> int:
    """Eén groepje live beelden van één BOLO bekijken. Geeft het aantal bekeken beelden."""
    s3 = objectopslag.instelling()
    if s3 is None and haal is None:
        return 0
    haal = haal or (lambda k: _haal(s3, k))
    opruim: list[str] = []
    with pool().connection() as con:
        _sluit_af(con)
        # Te oud of de BOLO is voorbij: niet meer bekijken, en weg uit de opslag.
        opruim += [r["sleutel"] for r in con.execute(
            "update sak.beeld_bolo_beeld x set stand = 'weg' from sak.beeld_bolo b where b.id = x.bolo_id"
            " and x.stand in ('binnen', 'mislukt', 'gevraagd') and (x.tijd < now() - %s or b.stand <> 'loopt')"
            " returning x.sleutel", (TE_LAAT,)).fetchall()]
        b = con.execute("select b.* from sak.beeld_bolo b where b.stand = 'loopt' and exists (select 1 from sak.beeld_bolo_beeld x"
                        " where x.bolo_id = b.id and x.stand = 'binnen') order by b.laatst_bekeken nulls first limit 1"
                        " for update skip locked").fetchone()
        if b is None:
            if opruim and (s3 is not None or verwijderaar is not None):
                con.commit()
                _weg(s3, opruim, verwijderaar)
            return 0
        if MAAND_LIMIET - maand_kosten(con) <= 0:
            con.execute("update sak.beeld_bolo set stand = 'limiet', klaar_op = now(), fout = %s where id = %s",
                        (f"Het plafond van ${MAAND_LIMIET:.0f} per maand voor AI in beeld is bereikt: de AI kijkt niet meer mee.",
                         b["id"]))
            return 0
        beelden = con.execute("select x.*, br.naam from sak.beeld_bolo_beeld x join sak.beeld_bron br on br.id = x.bron_id"
                              " where x.bolo_id = %s and x.stand = 'binnen' order by x.tijd limit %s",
                              (b["id"], PER_KEER)).fetchall()
        con.execute("update sak.beeld_bolo_beeld set stand = 'bekeken' where id = any(%s)", ([x["id"] for x in beelden],))
    if opruim and (s3 is not None or verwijderaar is not None):
        _weg(s3, opruim, verwijderaar)
    plaatjes = [haal(x["sleutel"]) for x in beelden]
    wel = [(dict(x, nr=i), p) for i, (x, p) in enumerate(zip(beelden, plaatjes), start=1) if p]
    mis = [x for x, p in zip(beelden, plaatjes) if not p]
    a, fout = None, ""
    # Volgen: wat er eerder gezien is (en niet "klopt niet") helpt het model dezelfde persoon terug te
    # vinden: het beschrijft kleding en plek, nooit een gezicht.
    with pool().connection() as con:
        eerder = con.execute("select t.waarom, t.tijd, t.oordeel, br.naam from sak.beeld_bolo_treffer t join sak.beeld_bron br"
                             " on br.id = t.bron_id where t.bolo_id = %s and t.oordeel is distinct from 'klopt niet'"
                             " and t.waarom <> '' order by (t.oordeel = 'klopt') desc nulls last, t.tijd desc limit 3",
                             (b["id"],)).fetchall()
    spoor = ("\n\nEerder mogelijk gezien (zoek dezelfde persoon, ook als die nu van kant of houding verandert):\n"
             + "\n".join(f"- {e['naam']} {e['tijd'].astimezone(_nl()):%H:%M:%S}{' (bevestigd door de meldkamer)' if e['oordeel'] == 'klopt' else ''}: {e['waarom']}"
                          for e in eerder)) if eerder else ""
    if wel:
        try:
            model = model or _maak()
            z = {"soort": "zoek", "reden": f"BOLO, {REDEN[b['reden']]}, live beeld", "vraag": signalement(b) + spoor}
            a = model.vraag(SYSTEEM_ZOEK, invoer(z, [x for x, _ in wel], [p for _, p in wel]), schema_zoek())
            if a.ruw is None:
                fout = f"Het taalmodel: {a.fout or 'geen antwoord'}"
        except Exception as e:
            fout = f"Het taalmodel: {e}"
    elif mis:
        fout = "De live beelden zijn niet te lezen uit de opslag."
    treffer_ids: set = set()
    nog = False
    with pool().connection() as con:
        if a is not None:
            con.execute("update sak.beeld_bolo set kosten = kosten + %s where id = %s",
                        (kosten(getattr(model, "naam", b["model"]), a), b["id"]))
        if a is not None and a.ruw is not None:
            nrs = {x["nr"]: x for x, _ in wel}
            for t in a.ruw.get("beelden", []):
                x = nrs.get(t.get("nr"))
                if x and t.get("past") in ("sterk", "mogelijk"):
                    # Dezelfde camera, net al gezien: geen nieuwe kaart, wel "nog steeds gezien" (volgen).
                    # Net "klopt niet" gezegd op deze camera: niet meteen weer dezelfde persoon voorleggen.
                    al = con.execute(
                        "select id, oordeel from sak.beeld_bolo_treffer where bolo_id = %s and bron_id = %s and ("
                        " (oordeel is distinct from 'klopt niet' and coalesce(gezien_tot, tijd) > %s - %s)"
                        " or (oordeel = 'klopt niet' and oordeel_op > now() - %s)) order by tijd desc limit 1",
                        (b["id"], x["bron_id"], x["tijd"], ZELFDE, ZELFDE)).fetchone()
                    if al is not None:
                        if al["oordeel"] != "klopt niet":
                            con.execute("update sak.beeld_bolo_treffer set gezien_tot = greatest(coalesce(gezien_tot, tijd), %s)"
                                        " where id = %s", (x["tijd"], al["id"]))
                            nog = True
                        continue
                    con.execute("insert into sak.beeld_bolo_treffer (id, bolo_id, beeld_id, bron_id, tijd, mate, waarom)"
                                " values (%s, %s, %s, %s, %s, %s, %s) on conflict (beeld_id) do nothing",
                                (uuid.uuid4(), b["id"], x["id"], x["bron_id"], x["tijd"], t["past"], str(t.get("waarom", ""))[:400]))
                    treffer_ids.add(x["id"])
            if treffer_ids or nog:
                con.execute("update sak.beeld_bolo set volgen_tot = now() + %s where id = %s", (VOLG_DUUR, b["id"]))
            con.execute("update sak.beeld_bolo set laatst_bekeken = now() where id = %s", (b["id"],))
        _zet_fout(con, b["id"], fout)
        weg = [x["sleutel"] for x in beelden if x["id"] not in treffer_ids]
        con.execute("update sak.beeld_bolo_beeld set stand = 'weg' where id = any(%s)",
                    ([x["id"] for x in beelden if x["id"] not in treffer_ids],))
    if s3 is not None or verwijderaar is not None:
        # Bekeken zonder treffer, of niet te lezen: meteen weg (niet bewaren wat niets is).
        _weg(s3, weg, verwijderaar)
    return len(beelden)


def opruimen(con, s3, verwijderaar=None) -> None:
    """Plaatjes van treffers blijven zo lang als het beeld van het evenement (bewaartermijn), bij
    een melding zo lang als beeld bij een melding. Daarna weg."""
    rijen = con.execute(
        "select x.id, x.sleutel from sak.beeld_bolo_beeld x join sak.beeld_bolo b on b.id = x.bolo_id"
        " join sak.beeld_bolo_treffer t on t.beeld_id = x.id"
        " left join sak.beeld_project bp on bp.project_id = b.project_id where x.stand = 'bekeken'"
        " and x.tijd < now() - make_interval(days => case when t.melding_id is null then coalesce(bp.bewaar_dagen, 90)"
        " else coalesce(bp.melding_dagen, 90) end) limit 500").fetchall()
    # En wat om wat voor reden ook bleef hangen (een herstart midden in een ronde).
    rijen += con.execute(
        "select x.id, x.sleutel from sak.beeld_bolo_beeld x where x.stand in ('gevraagd', 'binnen', 'mislukt', 'bekeken')"
        " and x.tijd < now() - interval '10 minutes' and not exists (select 1 from sak.beeld_bolo_treffer t where t.beeld_id = x.id)"
        " limit 500").fetchall()
    for r in rijen:
        try:
            (verwijderaar or (lambda k: objectopslag.verwijder(s3, k)))(r["sleutel"])
        except Exception as e:
            print("BOLO-beeld verwijderen mislukt:", repr(e), flush=True)
            continue
        con.execute("update sak.beeld_bolo_beeld set stand = 'weg' where id = %s", (r["id"],))


async def lus(stop: asyncio.Event) -> None:
    while not stop.is_set():
        bezig = 0
        try:
            bezig = await asyncio.to_thread(ronde)
        except Exception as e:      # nooit de server laten vallen om een BOLO
            print("BOLO mislukt:", repr(e), flush=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=0.3 if bezig else 1.5)
        except asyncio.TimeoutError:
            pass
