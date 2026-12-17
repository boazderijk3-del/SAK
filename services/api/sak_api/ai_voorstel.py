"""AI-voorstel bij binnengekomen WhatsApp-gesprekken (Boaz, 17-12-2026).

"Ik wil dat de ai nu al meldingen voorstelt om toe te wijzen aan personeel."
Eerst in de oefenomgeving: per evenement aan te zetten op Systeem > AI-agent >
Inleren, standaard uit.

Hoe het loopt:
- Een lus kijkt elke paar seconden naar open WhatsApp-gesprekken die nog niet
  zijn ingedeeld. Is het laatste bericht een paar seconden oud (zodat berichten
  in stukjes eerst binnen zijn) en is er voor die stand nog geen voorstel, dan
  vraagt hij het taalmodel van de Systeempagina om een voorstel.
- Het voorstel staat goud in Gesprekken. Een centralist neemt het over (dan
  staat het ingevuld in "Nieuwe melding") of niet. De AI maakt niets aan en
  verstuurt niets; dat doet de meldkamer.
- Lukt het niet (geen sleutel, storing, maandlimiet), dan staat er grijs waarom,
  en deelt de meldkamer in zoals altijd.
- Wat de centralist anders koos dan het voorstel, staat bij het voorstel
  (afwijking): dat is de maat voor hoe goed het werkt, en de bron om de
  werkinstructie bij te schrijven.

Geen verzonnen cijfers: geen zekerheidsscore. Wel per veld het citaat uit het
bericht waarop het voorstel steunt.
"""
import asyncio
import json
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from . import ai_proef as proef
from . import soorten as soorten_mod
from . import taalmodel as tm
from .auth import _audit, _ip
from .db import pool

router = APIRouter()

MAAND_LIMIET = 25.0        # dollar per maand, alle evenementen samen (Boaz 14-12: 25 per maand)
WACHT = 4                  # seconden na het laatste bericht: stukjes eerst laten binnenkomen
MAX_BERICHTEN = 8          # de laatste berichten van het gesprek
NIET_OUDER = "2 hours"     # een gesprek dat al zo lang stil is, krijgt geen voorstel meer
PER_RONDE = 4


def _beheerder():
    from .sleutels import beheerder
    return beheerder


def aan(con, project_id) -> bool:
    r = con.execute("select voorstellen from sak.ai_project where project_id = %s", (project_id,)).fetchone()
    return bool(r and r["voorstellen"])


def _categorieen(con, project_id) -> list:
    r = con.execute("select coalesce(i.categorieen, '[]'::jsonb) as c from ssot.project p"
                    " left join sak.instelling i on i.opdrachtgever_id = p.opdrachtgever_id where p.id = %s",
                    (project_id,)).fetchone()
    return r["c"] if r else []


def soorten(con, project_id) -> list[dict]:
    """De soorten van het evenement, met hun standaardprioriteit en het type in de meldkamer."""
    cat = _categorieen(con, project_id)
    uit = []
    for s in soorten_mod.lijst(cat):
        t = soorten_mod.type_van(cat, s["sleutel"]) or ("Overig", tm.STANDAARD_ZONDER_SOORT)
        uit.append({"sleutel": s["sleutel"], "naam": s["naam"], "type": t[0], "standaard_prioriteit": t[1]})
    return uit


def context(con, project_id) -> tm.Context:
    from .ai_leren import instructie, voorbeelden
    # Plekken: wat de meldkamer bij dit evenement zelf als locatie gebruikt, meest gebruikt eerst.
    plekken = [r["locatie"] for r in con.execute(
        "select locatie, count(*) from sak.melding where project_id = %s and locatie <> '' and geanonimiseerd is null"
        " group by locatie order by count(*) desc, locatie limit 40", (project_id,)).fetchall()]
    open_ = con.execute(
        "select nummer, categorie, locatie, tekst, extract(epoch from now() - tijd)::int / 60 as minuten"
        " from sak.melding where project_id = %s and hoort_bij is null and status in ('Nieuw', 'In behandeling')"
        "   and tijd > now() - interval '6 hours' order by tijd desc limit 20", (project_id,)).fetchall()
    return tm.Context(
        soorten=soorten(con, project_id), plekken=plekken,
        open_meldingen=[{"nummer": f"M-{r['nummer']:04d}", "soort": r["categorie"] or tm.GEEN,
                         "plek": r["locatie"] or tm.ONBEKEND, "minuten_geleden": r["minuten"],
                         "samenvatting": tm.pseudonimiseer((r["tekst"] or "")[:100])} for r in open_],
        instructie=instructie(con, project_id),
        voorbeelden=[v for v in voorbeelden(con, project_id) if not v["uit"]])


def maand_kosten(con) -> float:
    r = con.execute("select coalesce(sum(kosten), 0) as k from sak.ai_voorstel"
                    " where gemaakt >= date_trunc('month', now())").fetchone()
    return float(r["k"])


def _te_doen(con) -> list[dict]:
    return con.execute(
        "select gs.id, gs.project_id, gs.naam, l.tijd as tot"
        "  from sak.gesprek gs"
        "  join sak.ai_project a on a.project_id = gs.project_id and a.voorstellen"
        "  join lateral (select max(b.tijd) as tijd from sak.gesprek_bericht b"
        "                where b.gesprek_id = gs.id and b.richting = 'in') l on true"
        " where gs.kanaal = 'whatsapp' and gs.soort is null and gs.gesloten is null and gs.geanonimiseerd is null"
        "   and gs.contact_id is null"
        "   and l.tijd is not null and l.tijd < now() - make_interval(secs => %s) and l.tijd > now() - %s::interval"
        "   and not exists (select 1 from sak.ai_voorstel v where v.gesprek_id = gs.id and v.tot >= l.tijd)"
        " order by l.tijd limit %s", (WACHT, NIET_OUDER, PER_RONDE)).fetchall()


def _klaar(con, vid, gid, **velden) -> None:
    from .gesprek import _gesprek, _sein
    zet = ", ".join(f"{k} = %s" for k in velden)
    con.execute(f"update sak.ai_voorstel set {zet} where id = %s", (*velden.values(), vid))
    _sein(con, _gesprek(con, gid))


def maak_voorstel(r: dict, maker=None) -> str:
    """Eén voorstel voor één gesprek. Geeft de stand terug."""
    maker = maker or tm.maak
    vid = uuid.uuid4()
    with pool().connection() as con:
        berichten = con.execute(
            "select id, tekst from (select id, tekst, tijd from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
            " order by tijd desc limit %s) x order by tijd", (r["id"], MAX_BERICHTEN)).fetchall()
        # Eerst claimen: een tweede proces met dezelfde stand slaat hem over.
        if not con.execute("insert into sak.ai_voorstel (id, gesprek_id, project_id, bericht_ids, tot, stand)"
                           " values (%s, %s, %s, %s, %s, 'bezig') on conflict do nothing returning id",
                           (vid, r["id"], r["project_id"], [b["id"] for b in berichten], r["tot"])).fetchone():
            return "al bezig"
        ctx = context(con, r["project_id"])
        over = MAAND_LIMIET - maand_kosten(con)
    with pool().connection() as con:
        if over <= 0:
            _klaar(con, vid, r["id"], stand="limiet",
                   fout=f"De maandlimiet van ${MAAND_LIMIET:.0f} voor AI-voorstellen is bereikt.")
            return "limiet"
        try:
            model = maker()
        except tm.NietIngesteld as e:
            _klaar(con, vid, r["id"], stand="uit", fout=f"Het taalmodel is niet ingesteld: {e}")
            return "uit"
    try:
        v, a = tm.voorstel(model, [b["tekst"] for b in berichten], "whatsapp", ctx,
                           namen=tuple(n for n in [(r["naam"] or "").strip()] if n))
    except Exception as e:      # een storing bij de aanbieder mag de meldkamer nooit raken
        v, a = None, tm.Antwoord(None, fout=repr(e)[:300])
    kosten = proef.kosten(model.naam, a) if model.naam in proef.MODELLEN else None
    with pool().connection() as con:
        _klaar(con, vid, r["id"], stand="klaar" if v else "geen",
               voorstel=json.dumps(v.als_dict()) if v else None, model=model.naam, seconden=a.seconden,
               invoer_tokens=a.invoer_tokens + a.cache_gelezen + a.cache_geschreven, uitvoer_tokens=a.uitvoer_tokens,
               kosten=kosten, fout=(a.fout or "")[:300] if not v else "")
    return "klaar" if v else "geen"


def ronde(maker=None) -> int:
    with pool().connection() as con:
        rijen = _te_doen(con)
    for r in rijen:
        maak_voorstel(r, maker)
    return len(rijen)


async def lus(stop: asyncio.Event) -> None:
    """Elke paar seconden. Los van de postbode: een traag model houdt de updates niet op."""
    while not stop.is_set():
        try:
            await asyncio.to_thread(ronde)
        except Exception as e:      # nooit de server laten vallen om een voorstel
            print("AI-voorstel mislukt:", repr(e), flush=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=3.0)
        except asyncio.TimeoutError:
            pass


# ---------------------------------------------------------------- voor de meldkamer

def laatste(con, gs) -> dict | None:
    """Het nieuwste voorstel bij een gesprek, voor Gesprekken."""
    r = con.execute("select * from sak.ai_voorstel where gesprek_id = %s order by gemaakt desc limit 1",
                    (gs["id"],)).fetchone()
    if not r:
        return None
    nieuwer = con.execute("select exists(select 1 from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
                          " and tijd > %s) as n", (gs["id"], r["tot"])).fetchone()["n"]
    v = r["voorstel"]
    if v:
        namen = {s["sleutel"]: s for s in soorten(con, gs["project_id"])}
        s = namen.get(v["soort"])
        v = v | {"soort_naam": s["naam"] if s else None, "type": s["type"] if s else None}
        if v["dubbel"] != tm.GEEN:
            m = con.execute("select id from sak.melding where project_id = %s and nummer = %s",
                            (gs["project_id"], int(v["dubbel"][2:]))).fetchone()
            v["dubbel_id"] = str(m["id"]) if m else None
    return {"id": str(r["id"]), "stand": r["stand"], "voorstel": v, "fout": r["fout"], "model": r["model"],
            "gemaakt": r["gemaakt"].isoformat(), "gebruikt": r["gebruikt"].isoformat() if r["gebruikt"] else None,
            "berichten": len(r["bericht_ids"]), "verouderd": nieuwer}


def gebruikt(con, vid: uuid.UUID | None, gid, g, gekozen: dict) -> str | None:
    """De centralist deelde in met dit voorstel in beeld. Wat hij anders koos, gaat mee."""
    if vid is None:
        return None
    r = con.execute("select voorstel from sak.ai_voorstel where id = %s and gesprek_id = %s and stand = 'klaar'",
                    (vid, gid)).fetchone()
    if not r:
        return None
    v = r["voorstel"]
    afwijking = {k: {"voorstel": v.get(k), "gekozen": w} for k, w in gekozen.items()
                 if w is not None and w != v.get(k)}
    con.execute("update sak.ai_voorstel set gebruikt = now(), gebruikt_door = %s, afwijking = %s where id = %s",
                (g["id"], json.dumps(afwijking), vid))
    return str(vid)


# ---------------------------------------------------------------- Systeem: aan of uit per evenement

@router.get("/api/sak/systeem/ai/voorstellen")
def lees(project: uuid.UUID, g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        tel = con.execute(
            "select count(*) filter (where stand = 'klaar') as klaar, count(*) filter (where gebruikt is not null) as gebruikt,"
            " count(*) filter (where gebruikt is not null and afwijking = '{}'::jsonb) as zonder_wijziging"
            " from sak.ai_voorstel where project_id = %s", (project,)).fetchone()
        return {"aan": aan(con, project), "maandKosten": round(maand_kosten(con), 4), "maandLimiet": MAAND_LIMIET,
                "klaar": tel["klaar"], "gebruikt": tel["gebruikt"], "zonderWijziging": tel["zonder_wijziging"]}


class Aan(BaseModel):
    project: uuid.UUID
    aan: bool


@router.put("/api/sak/systeem/ai/voorstellen")
def zet(body: Aan, request: Request, g: dict = Depends(_beheerder())):
    from .veld import binnen
    binnen(g, body.project)
    with pool().connection() as con:
        if not con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone():
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        con.execute("insert into sak.ai_project (project_id, voorstellen, door) values (%s, %s, %s)"
                    " on conflict (project_id) do update set voorstellen = excluded.voorstellen, gewijzigd = now(), door = excluded.door",
                    (body.project, body.aan, g["id"]))
        _audit(con, g["id"], "systeem.ai_voorstellen", _ip(request), project=str(body.project), aan=body.aan)
    return lees(body.project, g)
