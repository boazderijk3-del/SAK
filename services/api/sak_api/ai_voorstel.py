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
from typing import Literal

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


def context(con, project_id, zonder=None, gesprek=None) -> tm.Context:
    """Wat het model mag kiezen: de soorten en plekken van het evenement, en de open
    meldingen (voor "hoort bij"). `zonder`: de melding waar het voorstel zelf over gaat."""
    from .ai_leren import instructie, voorbeelden
    # Plekken: wat de meldkamer bij dit evenement zelf als locatie gebruikt, meest gebruikt eerst.
    plekken = [r["locatie"] for r in con.execute(
        "select locatie, count(*) from sak.melding where project_id = %s and locatie <> '' and geanonimiseerd is null"
        " group by locatie order by count(*) desc, locatie limit 40", (project_id,)).fetchall()]
    open_ = con.execute(
        "select nummer, categorie, locatie, tekst, extract(epoch from now() - tijd)::int / 60 as minuten"
        " from sak.melding where project_id = %s and hoort_bij is null and status in ('Nieuw', 'In behandeling')"
        "   and id is distinct from %s and tijd > now() - interval '6 hours' order by tijd desc limit 20",
        (project_id, zonder)).fetchall()
    return tm.Context(
        soorten=soorten(con, project_id), plekken=plekken,
        open_meldingen=[{"nummer": f"M-{r['nummer']:04d}", "soort": r["categorie"] or tm.GEEN,
                         "plek": r["locatie"] or tm.ONBEKEND, "minuten_geleden": r["minuten"],
                         "samenvatting": tm.pseudonimiseer((r["tekst"] or "")[:100])} for r in open_],
        instructie=instructie(con, project_id),
        # Nooit zichzelf als voorbeeld (een eerder ingedeeld stuk van hetzelfde gesprek, of deze melding).
        voorbeelden=[v for v in voorbeelden(con, project_id) if not v["uit"] and v["id"] not in {str(zonder), str(gesprek)}])


def maand_kosten(con) -> float:
    r = con.execute("select coalesce(sum(kosten), 0) as k from sak.ai_voorstel"
                    " where gemaakt >= date_trunc('month', now())").fetchone()
    return float(r["k"])


# Afgehandeld: een nieuw bericht daarna is een nieuw verhaal, geen aanvulling.
AFGEHANDELD = ("Opgelost", "Afgewezen")


def _te_doen(con, project=None) -> list[dict]:
    """WhatsApp-gesprekken met berichten die nog niemand indeelde. Ook een gesprek dat al
    eerder werd ingedeeld (hetzelfde nummer appt opnieuw), met alleen de berichten van
    daarna. Niet: een gesprek dat bij een open melding hoort (dat is aanvulling), of
    iemand van het eigen team (contact: taken en afvinken)."""
    return con.execute(
        "select gs.id, gs.project_id, gs.naam, gs.ingedeeld, gs.kanaal, l.tijd as tot"
        "  from sak.gesprek gs"
        "  join sak.ai_project a on a.project_id = gs.project_id and a.voorstellen"
        "  join lateral (select max(b.tijd) as tijd from sak.gesprek_bericht b"
        "                where b.gesprek_id = gs.id and b.richting = 'in' and b.snelknop is null"
        "                  and b.tijd > coalesce(gs.ingedeeld, '-infinity'::timestamptz)) l on true"
        # Telefoon (telefoon.py): de uitgeschreven zinnen van de beller, net als appjes.
        " where gs.kanaal in ('whatsapp', 'telefoon') and gs.gesloten is null and gs.geanonimiseerd is null"
        "   and (%s::uuid is null or gs.project_id = %s)"
        "   and gs.contact_id is null and gs.melding_id is null and gs.soort is distinct from 'personeel'"
        "   and l.tijd is not null and l.tijd < now() - make_interval(secs => %s) and l.tijd > now() - %s::interval"
        "   and not exists (select 1 from sak.ai_voorstel v where v.gesprek_id = gs.id and v.tot >= l.tijd)"
        " order by l.tijd limit %s", (project, project, WACHT, NIET_OUDER, PER_RONDE)).fetchall()


def _te_doen_meldingen(con, project=None) -> list[dict]:
    """Meldingen van een meldpagina (veiliguit-veiligthuis.nl, de meldpagina van een club)
    in een evenement met voorstellen aan, van na het aanzetten, nog niet opgepakt."""
    return con.execute(
        "select m.id, m.project_id, m.tijd, m.tekst, m.locatie, m.plaats, m.contact"
        "  from sak.melding m join sak.ai_project a on a.project_id = m.project_id and a.voorstellen"
        " where m.bron = 'publiek' and m.status = 'Nieuw' and m.hoort_bij is null and m.geanonimiseerd is null"
        "   and m.tijd >= a.gewijzigd and m.tijd > now() - %s::interval and (%s::uuid is null or m.project_id = %s)"
        "   and not exists (select 1 from sak.ai_voorstel v where v.melding_id = m.id)"
        " order by m.tijd limit %s", (NIET_OUDER, project, project, PER_RONDE)).fetchall()


def _kort(telefoon) -> str:
    """De laatste negen cijfers: 31612345678, +31 6 1234 5678 en 0612345678 zijn hetzelfde nummer."""
    cijfers = "".join(c for c in str(telefoon or "") if c.isdigit())
    return cijfers[-9:] if len(cijfers) >= 9 else ""


VALS_TERUG = "90 days"


def vals_eerder(con, telefoon) -> int:
    """Hoe vaak de meldkamer een melding of voorstel van dit nummer de laatste tijd afwees
    als valse melding (grap). Een feit uit het logboek, geen score."""
    k = _kort(telefoon)
    if not k:
        return 0
    return con.execute(
        "select (select count(*) from sak.melding m where m.afgewezen->>'reden' = 'vals' and m.tijd > now() - %s::interval"
        "          and right(regexp_replace(coalesce(m.contact->>'telefoon', ''), '[^0-9]', '', 'g'), 9) = %s)"
        "     + (select count(*) from sak.ai_voorstel v join sak.gesprek gs on gs.id = v.gesprek_id"
        "         where v.genegeerd_reden = 'vals' and v.gemaakt > now() - %s::interval and right(gs.telefoon, 9) = %s) as n",
        (VALS_TERUG, k, VALS_TERUG, k)).fetchone()["n"]


def _vals_regel(n: int) -> list[str]:
    """Voor het model: wat de meldkamer eerder over dit nummer besliste. Het model wijst
    zelf niets af; een mens kijkt."""
    if not n:
        return []
    return [f"[Meldkamer: van dit nummer wees de meldkamer eerder {n} melding{'en' if n > 1 else ''} af als vals (grap).]"]


def _klaar(con, vid, **velden) -> None:
    zet = ", ".join(f"{k} = %s" for k in velden)
    r = con.execute(f"update sak.ai_voorstel set {zet} where id = %s returning gesprek_id, melding_id",
                    (*velden.values(), vid)).fetchone()
    _sein_voor(con, r)


def _sein_voor(con, r) -> None:
    """Gesprekken en meldkamer weten dat er iets veranderde."""
    if r and r["gesprek_id"]:
        from .gesprek import _gesprek, _sein
        _sein(con, _gesprek(con, r["gesprek_id"]))
    elif r and r["melding_id"]:
        con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(r["melding_id"]),))


def vraag_voorstel(project_id, bron: str, teksten: list[str], *, kanaal: str, namen: tuple[str, ...] = (),
                   gesprek_id=None, melding_id=None, bericht_ids=(), tot=None, maker=None) -> str:
    """De kern, los van waar de tekst vandaan komt: WhatsApp, een meldpagina, of later
    de portolog (bron 'porto': een stuk log, met de regel-id's als bericht_ids).
    Eerst claimen, dan het model vragen buiten de transactie. Geeft de stand terug."""
    maker = maker or tm.maak
    vid = uuid.uuid4()
    with pool().connection() as con:
        if not con.execute(
                "insert into sak.ai_voorstel (id, bron, gesprek_id, melding_id, project_id, bericht_ids, tot, stand)"
                " values (%s, %s, %s, %s, %s, %s, coalesce(%s, now()), 'bezig') on conflict do nothing returning id",
                (vid, bron, gesprek_id, melding_id, project_id, list(bericht_ids), tot)).fetchone():
            return "al bezig"
        ctx = context(con, project_id, zonder=melding_id, gesprek=gesprek_id)
        over = MAAND_LIMIET - maand_kosten(con)
    with pool().connection() as con:
        if over <= 0:
            _klaar(con, vid, stand="limiet", fout=f"De maandlimiet van ${MAAND_LIMIET:.0f} voor AI-voorstellen is bereikt.")
            return "limiet"
        try:
            model = maker()
        except tm.NietIngesteld as e:
            _klaar(con, vid, stand="uit", fout=f"Het taalmodel is niet ingesteld: {e}")
            return "uit"
    try:
        v, a = tm.voorstel(model, teksten, kanaal, ctx, namen=namen)
    except Exception as e:      # een storing bij de aanbieder mag de meldkamer nooit raken
        v, a = None, tm.Antwoord(None, fout=repr(e)[:300])
    kosten = proef.kosten(model.naam, a) if model.naam in proef.MODELLEN else None
    with pool().connection() as con:
        _klaar(con, vid, stand="klaar" if v else "geen",
               voorstel=json.dumps(v.als_dict()) if v else None, model=model.naam, seconden=a.seconden,
               invoer_tokens=a.invoer_tokens + a.cache_gelezen + a.cache_geschreven, uitvoer_tokens=a.uitvoer_tokens,
               kosten=kosten, fout=(a.fout or "")[:300] if not v else "")
    return "klaar" if v else "geen"


def maak_voorstel(r: dict, maker=None) -> str:
    """Eén voorstel voor één WhatsApp-gesprek: de berichten na de laatste indeling."""
    with pool().connection() as con:
        berichten = con.execute(
            "select id, tekst from (select id, tekst, tijd from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
            " and snelknop is null and tijd > coalesce(%s, '-infinity'::timestamptz) order by tijd desc limit %s) x order by tijd",
            (r["id"], r.get("ingedeeld"), MAX_BERICHTEN)).fetchall()
        tel = con.execute("select telefoon from sak.gesprek where id = %s", (r["id"],)).fetchone()["telefoon"]
        vals = vals_eerder(con, tel)
    kanaal = "telefoon (uitgeschreven door een machine, kan fouten bevatten)" if r.get("kanaal") == "telefoon" else "whatsapp"
    return vraag_voorstel(r["project_id"], "whatsapp", [b["tekst"] for b in berichten] + _vals_regel(vals), kanaal=kanaal,
                          namen=tuple(n for n in [(r["naam"] or "").strip()] if n), gesprek_id=r["id"],
                          bericht_ids=[b["id"] for b in berichten], tot=r["tot"], maker=maker)


def maak_voorstel_melding(m: dict, maker=None) -> str:
    """Eén voorstel voor een melding van een meldpagina: soort, plek, prioriteit en of hij
    bij een open melding hoort. De melder koos zelf een knop; de AI leest de tekst."""
    tekst = m["tekst"] or ""
    plek = (m["locatie"] or "").strip()
    teksten = [tekst] + ([f"Plek zoals de melder hem invulde: {plek}"] if plek else [])
    c = m["contact"] or {}
    namen = tuple(n for n in [(c.get("naam") or "").strip()] if n)
    with pool().connection() as con:
        teksten += _vals_regel(vals_eerder(con, c.get("telefoon")))
    return vraag_voorstel(m["project_id"], "meldpagina", teksten, kanaal="meldpagina", namen=namen,
                          melding_id=m["id"], tot=m["tijd"], maker=maker)


# ---------------------------------------------------------------- de portolog (porto.py)

PORTO_STIL = 6             # seconden na de laatste uitzending: het antwoord op de oproep eerst binnen laten komen
PORTO_VENSTER = "3 minutes"
PORTO_MAX = 8


def _te_doen_porto(con, project=None) -> list[dict]:
    """Evenementen met voorstellen én opnemen aan, waar uitgeschreven portoverkeer staat
    van na het laatste portovoorstel, en het kanaal even stil is (ook niets meer in de
    rij om uit te schrijven). Eén voorstel per stuk log, niet per uitzending: een
    oproep en het antwoord daarop horen bij elkaar."""
    return con.execute(
        "select u.project_id, max(u.begin_op) as tot"
        "  from sak.porto_uitzending u"
        "  join sak.ai_project a on a.project_id = u.project_id and a.voorstellen"
        "  join sak.porto_project pp on pp.project_id = u.project_id and pp.aan"
        " where u.tekst_stand = 'klaar' and length(trim(coalesce(u.nagelezen, u.tekst, ''))) > 0"
        "   and u.begin_op >= a.gewijzigd and u.begin_op > now() - %s::interval"
        "   and (%s::uuid is null or u.project_id = %s)"
        "   and u.begin_op > coalesce((select max(v.tot) from sak.ai_voorstel v where v.bron = 'porto'"
        "                              and v.project_id = u.project_id), '-infinity'::timestamptz)"
        " group by u.project_id"
        " having max(u.ontvangen_op) < now() - make_interval(secs => %s)"
        "   and not exists (select 1 from sak.porto_uitzending w where w.project_id = u.project_id"
        "                   and w.tekst_stand = 'wacht' and w.ontvangen_op > now() - interval '2 minutes')"
        " limit %s", (NIET_OUDER, project, project, PORTO_STIL, PER_RONDE)).fetchall()


def _porto_regels(con, project_id, tot) -> list[dict]:
    return con.execute(
        "select * from (select id, begin_op, kanaal, coalesce(nagelezen, tekst) as tekst, roepnamen"
        "  from sak.porto_uitzending u where project_id = %s and tekst_stand = 'klaar'"
        "   and length(trim(coalesce(nagelezen, tekst, ''))) > 0 and begin_op <= %s"
        # Wat de meldkamer zelf al bij een melding hing (porto.py), krijgt geen voorstel meer.
        "   and not exists (select 1 from sak.melding_log l where l.actie = 'portolog'"
        "                   and coalesce(l.details->'uitzendingen', '[]'::jsonb) ? u.id::text)"
        "   and begin_op > %s::timestamptz - %s::interval"
        "   and begin_op > coalesce((select max(v.tot) from sak.ai_voorstel v where v.bron = 'porto' and v.project_id = %s),"
        "                           '-infinity'::timestamptz)"
        "  order by begin_op desc limit %s) x order by begin_op",
        (project_id, tot, tot, PORTO_VENSTER, project_id, PORTO_MAX)).fetchall()


def maak_voorstel_porto(r: dict, maker=None) -> str:
    """Eén voorstel voor een stuk portolog. Elke regel met zijn tijd, zodat het model
    oproep en antwoord uit elkaar houdt. De uitzendingen gaan mee als id's."""
    from .dashboard import AMSTERDAM
    with pool().connection() as con:
        regels = _porto_regels(con, r["project_id"], r["tot"])
    if not regels:
        return "leeg"
    teksten = [f"{x['begin_op'].astimezone(AMSTERDAM):%H:%M:%S}{' kanaal ' + x['kanaal'] if x['kanaal'] else ''}: {x['tekst']}"
               for x in regels]
    return vraag_voorstel(r["project_id"], "porto", teksten, kanaal="portolog",
                          bericht_ids=[x["id"] for x in regels], tot=r["tot"], maker=maker)


def ronde(maker=None, project=None) -> int:
    """`project`: alleen dat evenement (voor de tests)."""
    with pool().connection() as con:
        rijen = _te_doen(con, project)
        meldingen = _te_doen_meldingen(con, project)
        porto = _te_doen_porto(con, project)
    for r in rijen:
        maak_voorstel(r, maker)
    for m in meldingen:
        maak_voorstel_melding(m, maker)
    for p in porto:
        maak_voorstel_porto(p, maker)
    return len(rijen) + len(meldingen) + len(porto)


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

def _uit(con, r, project_id, soortnamen=None) -> dict:
    nieuwer = False
    if r["gesprek_id"]:
        nieuwer = con.execute("select exists(select 1 from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
                              " and snelknop is null and tijd > %s) as n", (r["gesprek_id"], r["tot"])).fetchone()["n"]
    v = r["voorstel"]
    if v:
        namen = soortnamen if soortnamen is not None else {s["sleutel"]: s for s in soorten(con, project_id)}
        s = namen.get(v["soort"])
        v = v | {"soort_naam": s["naam"] if s else None, "type": s["type"] if s else None}
        if v["dubbel"] != tm.GEEN:
            m = con.execute("select id from sak.melding where project_id = %s and nummer = %s",
                            (project_id, int(v["dubbel"][2:]))).fetchone()
            v["dubbel_id"] = str(m["id"]) if m else None
    if r["gesprek_id"]:
        tel = (con.execute("select telefoon from sak.gesprek where id = %s", (r["gesprek_id"],)).fetchone() or {}).get("telefoon")
    elif r["melding_id"]:
        tel = (con.execute("select contact->>'telefoon' as t from sak.melding where id = %s", (r["melding_id"],)).fetchone() or {}).get("t")
    else:
        tel = None
    return {"id": str(r["id"]), "bron": r["bron"], "stand": r["stand"], "eerderVals": vals_eerder(con, tel),
            "genegeerdReden": r["genegeerd_reden"], "voorstel": v, "fout": r["fout"], "model": r["model"],
            "gemaakt": r["gemaakt"].isoformat(), "gebruikt": r["gebruikt"].isoformat() if r["gebruikt"] else None,
            "genegeerd": r["genegeerd"].isoformat() if r["genegeerd"] else None,
            "gesprekId": str(r["gesprek_id"]) if r["gesprek_id"] else None,
            "meldingId": str(r["melding_id"]) if r["melding_id"] else None,
            "berichten": len(r["bericht_ids"]), "verouderd": nieuwer,
            "uitzendingen": _uitzendingen(con, r["bericht_ids"]) if r["bron"] == "porto" else None}


def _uitzendingen(con, ids) -> list[dict]:
    """De regels van de portolog waarop een portovoorstel steunt: id's, met de tekst zoals
    hij nu is (ook als iemand hem intussen nalas)."""
    return [{"id": str(u["id"]), "begin": u["begin_op"].isoformat(), "tekst": u["tekst"], "nagelezen": u["nagelezen"] is not None,
             "roepnamen": [x["roepnaam"] for x in u["roepnamen"]]}
            for u in con.execute("select id, begin_op, coalesce(nagelezen, tekst) as tekst, nagelezen, roepnamen"
                                 " from sak.porto_uitzending where id = any(%s) order by begin_op", (list(ids),)).fetchall()]


def laatste(con, gs) -> dict | None:
    """Het nieuwste voorstel bij een gesprek, voor Gesprekken. Alleen voor berichten van
    na de laatste indeling: een oud voorstel hoort bij een oude stand."""
    r = con.execute("select * from sak.ai_voorstel where gesprek_id = %s and tot > coalesce(%s, '-infinity'::timestamptz)"
                    " order by gemaakt desc limit 1", (gs["id"], gs.get("ingedeeld"))).fetchone()
    return _uit(con, r, gs["project_id"]) if r else None


def bij_melding(con, mid, project_id) -> dict | None:
    """Het voorstel bij een melding van een meldpagina, voor het detail in de meldkamer."""
    r = con.execute("select * from sak.ai_voorstel where melding_id = %s", (mid,)).fetchone()
    return _uit(con, r, project_id) if r else None


def gebruikt(con, vid: uuid.UUID | None, gid, g, gekozen: dict) -> str | None:
    """De centralist deelde in met dit voorstel in beeld. Wat hij anders koos, gaat mee."""
    if vid is None:
        return None
    r = con.execute("select voorstel from sak.ai_voorstel where id = %s and gesprek_id = %s and stand = 'klaar'",
                    (vid, gid)).fetchone()
    if not r:
        return None
    _afwijking(con, vid, r["voorstel"], g, gekozen)
    return str(vid)


def _afwijking(con, vid, v: dict, g, gekozen: dict) -> None:
    afwijking = {k: {"voorstel": v.get(k), "gekozen": w} for k, w in gekozen.items()
                 if w is not None and w != v.get(k)}
    con.execute("update sak.ai_voorstel set gebruikt = now(), gebruikt_door = %s, afwijking = %s where id = %s",
                (g["id"], json.dumps(afwijking), vid))


# ---------------------------------------------------------------- de meldkamer: alle open voorstellen

def _sak_gebruiker():
    from .meldkamer import sak_gebruiker
    return sak_gebruiker


@router.get("/api/sak/ai/voorstellen")
def open_voorstellen(project: uuid.UUID, g: dict = Depends(_sak_gebruiker())):
    """Bovenaan de meldingenlijst: wat de AI voorstelt en nog niemand oppakte. Alleen
    voorstellen die een melding (of een aanvulling) zijn; een los bericht of routine
    blijft in Gesprekken. Staan de voorstellen uit, dan zegt de lijst dat."""
    from .veld import binnen
    binnen(g, project)
    with pool().connection() as con:
        rijen = con.execute(
            "select v.*, gs.naam as gesprek_naam, gs.telefoon, m.nummer as melding_nummer"
            "  from sak.ai_voorstel v"
            "  left join sak.gesprek gs on gs.id = v.gesprek_id"
            "  left join sak.melding m on m.id = v.melding_id"
            " where v.project_id = %s and v.stand = 'klaar' and v.gebruikt is null and v.genegeerd is null"
            "   and v.gemaakt > now() - %s::interval"
            # WhatsApp: elk voorstel, ook "geen melding" (een mens beslist; Boaz 19-12-2026 zag
            # in de mobiele meldkamer niets terwijl de AI een los bericht had gezien).
            "   and (v.gesprek_id is not null or v.voorstel->>'indeling' in ('melding', 'informatie'))"
            "   and (v.gesprek_id is null or (gs.gesloten is null and gs.melding_id is null and gs.geanonimiseerd is null"
            "        and v.tot > coalesce(gs.ingedeeld, '-infinity'::timestamptz)"
            "        and v.id = (select x.id from sak.ai_voorstel x where x.gesprek_id = v.gesprek_id order by x.gemaakt desc limit 1)))"
            "   and (v.melding_id is null or (m.status = 'Nieuw' and m.hoort_bij is null))"
            # Portoverkeer is alleen voor de meldkamer (porto.py), niet voor een teamleider als meldkamer.
            "   and (v.bron <> 'porto' or %s)"
            " order by v.gemaakt desc limit 20",
            (project, NIET_OUDER, g.get("sakRol") in ("beheerder", "centralist"))).fetchall()
        namen = {s["sleutel"]: s for s in soorten(con, project)}
        uit = []
        for r in rijen:
            d = _uit(con, r, project, namen)
            if d["verouderd"]:
                continue        # er komt zo een nieuw voorstel
            d["wie"] = (r["gesprek_naam"] or "").strip() or (("…" + r["telefoon"][-4:]) if r["telefoon"] else None)
            if r["bron"] == "porto":
                d["wie"] = ", ".join(dict.fromkeys(n for u in d["uitzendingen"] for n in u["roepnamen"])) or None
            d["melding"] = f"M-{r['melding_nummer']:04d}" if r["melding_nummer"] else None
            uit.append(d)
        bezig = con.execute("select count(*) as n from sak.ai_voorstel where project_id = %s and stand = 'bezig'"
                            " and gemaakt > now() - interval '2 minutes'", (project,)).fetchone()["n"]
        # Een storing ziet er nooit uit als leegte: wat de AI de laatste tijd niet kon, met de reden.
        mislukt = con.execute(
            "select v.id, v.bron, v.stand, v.fout, v.gemaakt, v.gesprek_id, v.melding_id, gs.naam, gs.telefoon, m.nummer"
            "  from sak.ai_voorstel v left join sak.gesprek gs on gs.id = v.gesprek_id left join sak.melding m on m.id = v.melding_id"
            " where v.project_id = %s and v.stand in ('geen', 'uit', 'limiet') and v.genegeerd is null and v.gebruikt is null"
            "   and v.gemaakt > now() - interval '30 minutes'"
            "   and (v.gesprek_id is null or (gs.gesloten is null and gs.melding_id is null"
            "        and v.id = (select x.id from sak.ai_voorstel x where x.gesprek_id = v.gesprek_id order by x.gemaakt desc limit 1)))"
            "   and (v.melding_id is null or m.status = 'Nieuw')"
            " order by v.gemaakt desc limit 5", (project,)).fetchall()
        wa = con.execute("select w.project_id, p.naam from sak.whatsapp w left join ssot.project p on p.id = w.project_id"
                         " where w.id = 1").fetchone()
        return {"aan": aan(con, project), "voorstellen": uit, "bezig": bezig, "soorten": list(namen.values()),
                "mislukt": [{"id": str(r["id"]), "bron": r["bron"], "stand": r["stand"], "fout": r["fout"],
                             "gemaakt": r["gemaakt"].isoformat(),
                             "gesprekId": str(r["gesprek_id"]) if r["gesprek_id"] else None,
                             "meldingId": str(r["melding_id"]) if r["melding_id"] else None,
                             "wie": (r["naam"] or "").strip() or (("…" + r["telefoon"][-4:]) if r["telefoon"] else None),
                             "melding": f"M-{r['nummer']:04d}" if r["nummer"] else None} for r in mislukt],
                # Aan welk evenement het WhatsApp-nummer hangt; alleen daar komen appjes binnen.
                "whatsapp": {"projectId": str(wa["project_id"]), "naam": wa["naam"]} if wa and wa["project_id"] else None}


class Overnemen(BaseModel):
    """Per veld: true = zoals voorgesteld, false = laten zoals het is, of een eigen waarde
    (ter plekke aangepast; Boaz 18-12-2026: "om de ai eventueel te verbeteren")."""
    soort: bool | str = True
    prioriteit: bool | Literal["P1", "P2", "P3"] = True
    plek: bool | str = True


@router.post("/api/sak/ai/voorstellen/{vid}/overnemen")
def overnemen(vid: uuid.UUID, body: Overnemen, g: dict = Depends(_sak_gebruiker())):
    """Een voorstel bij een melding van een meldpagina overnemen: soort, prioriteit en plek
    van de melding worden zoals voorgesteld. Het logboek houdt bij wat het was, met het
    voorstel erbij. (Een WhatsApp-voorstel neemt de meldkamer over met Indelen.)"""
    from .meldkamer import _detail, _log
    from .soorten import lijst, type_van
    from .veld import binnen
    with pool().connection() as con:
        v = con.execute("select * from sak.ai_voorstel where id = %s for update", (vid,)).fetchone()
        if v is not None and v["bron"] == "porto":
            return _porto_overnemen(con, v, body, g)
        if v is None or v["melding_id"] is None:
            raise HTTPException(404, {"fout": "Dit voorstel bestaat niet."})
        binnen(g, v["project_id"])
        if v["stand"] != "klaar" or not v["voorstel"]:
            raise HTTPException(409, {"fout": "Er is geen voorstel om over te nemen."})
        if v["gebruikt"] is not None:
            raise HTTPException(409, {"fout": "Dit voorstel is al overgenomen."})
        m = con.execute("select m.*, coalesce(i.categorieen, '[]'::jsonb) as categorieen from sak.melding m"
                        " left join sak.instelling i on i.opdrachtgever_id = m.opdrachtgever_id"
                        " where m.id = %s for update of m", (v["melding_id"],)).fetchone()
        p = v["voorstel"]
        mid, bron = m["id"], {"ai_voorstel": str(vid)}
        kies = lambda keuze, voorgesteld, nu: voorgesteld if keuze is True else nu if keuze is False else keuze
        soort = kies(body.soort, p["soort"] if p["soort"] != tm.GEEN else m["categorie"], m["categorie"])
        prio = kies(body.prioriteit, p["prioriteit"], m["prioriteit"])
        plek = kies(body.plek, p["plek"] if p["plek"] != tm.ONBEKEND else m["locatie"], m["locatie"])
        plek = (plek or "").strip()[:200]
        if soort != m["categorie"]:
            if soort not in {s["sleutel"] for s in lijst(m["categorieen"])}:
                raise HTTPException(422, {"fout": "Kies een soort uit de lijst."})
            t = type_van(m["categorieen"], soort)
            nieuw_type = t[0] if t else m["type"]
            con.execute("update sak.melding set categorie = %s, type = %s where id = %s", (soort, nieuw_type, mid))
            extra = {"type_van": m["type"], "type_naar": nieuw_type} if nieuw_type != m["type"] else {}
            _log(con, mid, g, "soort", van=m["categorie"], naar=soort, **extra, **bron)
        if prio != m["prioriteit"]:
            con.execute("update sak.melding set prioriteit = %s where id = %s", (prio, mid))
            _log(con, mid, g, "prioriteit", van=m["prioriteit"], naar=prio, **bron)
        if plek and plek != m["locatie"]:
            con.execute("update sak.melding set locatie = %s where id = %s", (plek, mid))
            _log(con, mid, g, "locatie", van=m["locatie"], naar=plek, **bron)
        # Wat anders is dan voorgesteld, staat bij het voorstel: de maat, en de les voor de werkinstructie.
        _afwijking(con, vid, p, g, {"soort": soort or tm.GEEN, "prioriteit": prio, "plek": plek or tm.ONBEKEND})
        return _detail(con, mid)


def _porto_overnemen(con, v, body: Overnemen, g: dict) -> dict:
    """Een voorstel uit de portolog wordt een nieuwe melding (kanaal Portofoon). De melding
    draagt de uitzendingen als id's in haar logboek, geen kopie van de audio; de tekst is
    de samenvatting met de regels erbij, zoals ze er nu staan."""
    from .meldkamer import _detail, _log
    from .veld import binnen
    binnen(g, v["project_id"])
    if g.get("sakRol") not in ("beheerder", "centralist"):
        raise HTTPException(403, {"fout": "Het portoverkeer is alleen voor de meldkamer."})
    if v["stand"] != "klaar" or not v["voorstel"]:
        raise HTTPException(409, {"fout": "Er is geen voorstel om over te nemen."})
    if v["gebruikt"] is not None:
        raise HTTPException(409, {"fout": "Dit voorstel is al overgenomen."})
    p = v["voorstel"]
    kies = lambda keuze, voorgesteld: voorgesteld if keuze is True else None if keuze is False else keuze
    soort = kies(body.soort, p["soort"] if p["soort"] != tm.GEEN else None)
    if not soort:
        raise HTTPException(422, {"fout": "Kies eerst een soort (Pas aan): de AI wist het niet."})
    plek = (kies(body.plek, p["plek"] if p["plek"] != tm.ONBEKEND else (p.get("plek_detail") or "")) or "").strip()[:200]
    regels = _uitzendingen(con, v["bericht_ids"])
    tekst = (p.get("samenvatting") or "").strip()
    log = "\n".join(f"{u['begin'][11:19]} {u['tekst']}" for u in regels)
    tekst = (tekst + ("\n\nPortolog:\n" + log if log else ""))[:1900]
    from .dashboard import _project
    from .soorten import lijst, type_van
    pr = _project(con, v["project_id"])
    if soort not in {x["sleutel"] for x in lijst(pr["categorieen"])}:
        raise HTTPException(422, {"fout": "Kies een soort uit de lijst."})
    t = type_van(pr["categorieen"], soort) or ("Overig", "P2")
    prio = kies(body.prioriteit, p["prioriteit"]) or t[1]
    naam = next(x["naam"] for x in lijst(pr["categorieen"]) if x["sleutel"] == soort)
    mid = uuid.uuid4()
    con.execute(
        "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
        " type, prioriteit, locatie, tekst, categorie, kanaal)"
        " values (%s, %s, %s, now(), 'medewerker', %s, 'club', %s, %s, %s, %s, %s, %s, 'portofoon')",
        # voorval_tijd = nu: een eerdere tijd leest de meldkamer als "stond in de wachtrij van de telefoon";
        # de tijden van de uitzendingen staan in de tekst en in Portoverkeer.
        (mid, pr["opdrachtgever_id"], v["project_id"], soort, g["id"], t[0], prio, plek,
         f"[{naam}] {tekst}".strip(), soort))
    _log(con, mid, g, "binnengekomen", categorie=soort, kanaal="portofoon", ai_voorstel=str(v["id"]))
    _log(con, mid, g, "portolog", ai_voorstel=str(v["id"]), uitzendingen=[u["id"] for u in regels])
    con.execute("update sak.ai_voorstel set melding_id = %s where id = %s", (mid, v["id"]))
    _afwijking(con, v["id"], p, g, {"soort": soort, "prioriteit": prio, "plek": plek or tm.ONBEKEND})
    return _detail(con, mid)


class Negeren(BaseModel):
    reden: Literal["niet_nodig", "vals"] = "niet_nodig"


@router.post("/api/sak/ai/voorstellen/{vid}/negeren")
def negeren(vid: uuid.UUID, request: Request, body: Negeren | None = None, g: dict = Depends(_sak_gebruiker())):
    """"Niet nodig" of "Valse melding": het voorstel gaat uit de lijst. Bij vals van een
    meldpagina wordt de melding zelf afgewezen als vals; bij WhatsApp blijft het gesprek
    staan (antwoorden kan), als los bericht ingedeeld. Een vals telt daarna als
    waarschuwing bij dat nummer en als voorbeeld voor het model."""
    from .veld import binnen
    reden = (body or Negeren()).reden
    with pool().connection() as con:
        v = con.execute("select * from sak.ai_voorstel where id = %s for update", (vid,)).fetchone()
        if v is None:
            raise HTTPException(404, {"fout": "Dit voorstel bestaat niet."})
        binnen(g, v["project_id"])
        if v["genegeerd"] is not None or v["gebruikt"] is not None:
            return {"ok": True}
        con.execute("update sak.ai_voorstel set genegeerd = now(), genegeerd_door = %s, genegeerd_reden = %s where id = %s",
                    (g["id"], reden, vid))
        if reden == "vals" and v["melding_id"]:
            from .meldkamer import _log
            m = con.execute("select status from sak.melding where id = %s for update", (v["melding_id"],)).fetchone()
            if m and m["status"] in ("Nieuw", "In behandeling"):
                con.execute("update sak.melding set status = 'Afgewezen', afgewezen = jsonb_build_object("
                            "'id', %s::text, 'naam', %s::text, 'tijd', now(), 'reden', 'vals') where id = %s",
                            (str(g["id"]), g["naam"], v["melding_id"]))
                _log(con, v["melding_id"], g, "afgewezen", reden="vals", ai_voorstel=str(vid))
        if reden == "vals" and v["gesprek_id"]:
            con.execute("update sak.gesprek set soort = 'bericht', ingedeeld = now() where id = %s and melding_id is null",
                        (v["gesprek_id"],))
            _audit(con, g["id"], "gesprek.vals", _ip(request), gesprek=str(v["gesprek_id"]), ai_voorstel=str(vid))
        _sein_voor(con, v)
        return {"ok": True}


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
