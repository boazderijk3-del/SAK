"""Gesprekken met melders en publiek (Boaz, 09-12-2026).

"Eveneens moet je live kunnen communiceren als er vragen zijn." En: "via
knoppen in de meldkamer geautomatiseerde berichten sturen, en de berichten
terug automatisch inlezen. En ook binnen kunnen komen als melding, informatie
of bericht."

Twee kanalen, één model (sak.gesprek):
- web: wie meldt via de meldpagina, krijgt een geheime sleutel en kan daarna
  op dezelfde pagina met de beveiliging chatten. Gratis, werkt ook anoniem.
- whatsapp: zie whatsapp.py. Staat klaar; werkt zodra de sleutels er zijn.

De meldkamer ziet elk gesprek bij de melding, stuurt vaste teksten met één
druk (SNEL) of een eigen tekst, en deelt een binnengekomen WhatsApp in als
melding, informatie bij een bestaande melding, of een los bericht.

Wat de melder ziet: alleen "Beveiliging", nooit de naam van wie typt.
Wat de klant ziet: niets (klant.py leest dit niet).
Bewaren: zoals de melding zelf (anonimiseren.py): na de termijn gaan tekst,
nummer en naam eraf.

Geheugen (Boaz, 15-12-2026): een gesprek blijft bestaan zolang het open of
bewaard is, of het evenement nog loopt, en niemand het verwijderde (BESTAAT).
Sluiten haalt het dus niet weg: het staat onder "Gesloten" en schrijft hetzelfde
nummer opnieuw, dan gaat dát gesprek weer open, met alles wat er al in stond.
"""
import hashlib
import json
import secrets
import threading
import time
import uuid
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

from . import ai_voorstel
from .auth import _audit, _ip
from .db import pool
from .ruimte import projecten_filter
from .meldkamer import _detail, _log, sak_gebruiker

router = APIRouter()

# Vaste teksten voor één druk in de meldkamer. Kort, en zonder namen.
SNEL = {
    "komen": {"tekst": "We hebben je melding. De beveiliging komt eraan."},
    "waar": {"tekst": "Waar ben je precies? Bij welke ruimte, ingang of bar?"},
    "signalement": {"tekst": "Hoe ziet de persoon eruit? Kleding, haar, lengte?"},
    # Met antwoordknoppen: het antwoord komt vanzelf terug, ook via WhatsApp (max. 3 knoppen, 20 tekens).
    "veilig": {"tekst": "Ben je nu veilig?", "antwoorden": ["Ja, ik ben veilig", "Nee, kom naar me toe"]},
    "ingang": {"tekst": "Kun je naar de ingang komen? Daar staat iemand van de beveiliging voor je klaar.",
               "antwoorden": ["Ik kom eraan", "Dat lukt niet"]},
    "klaar": {"tekst": "Dank je. We hebben het afgehandeld. Is er nog iets, laat het weten."},
    # Alleen met de hand: voor wie buiten het evenement zit (Boaz, 15-12-2026: 112 hoort
    # bij meldingen van buiten, niet automatisch bij iedereen op het feest).
    "buiten": {"tekst": "Dit is buiten ons evenement, daar kunnen wij niet heen. Bij direct gevaar: bel 112. "
                        "Geen spoed? Bel de politie op 0900-8844."},
}

# Een gesprek bestaat (staat in de meldkamer en neemt nieuwe berichten aan) zolang
# het niet verwijderd of geanonimiseerd is, en open is, bewaard, of het evenement
# nog loopt (ssot.project.status 'Actief'). `gs` = sak.gesprek.
BESTAAT = ("gs.geanonimiseerd is null and gs.verwijderd is null and (gs.gesloten is null or gs.bewaard is not null"
           " or exists (select 1 from ssot.project pr where pr.id = gs.project_id and pr.status = 'Actief'))")

# Hoelang de melder na het afsluiten van de melding nog kan reageren.
NA_AFSLUITEN = timedelta(hours=12)


def token_hash(token: str) -> str:
    return hashlib.sha256(("sak-gesprek:" + token).encode()).hexdigest()


def nieuw_web(con, project_id, melding_id) -> str:
    """Bij een publieke melding: een gesprek en de sleutel voor de melder."""
    token = secrets.token_urlsafe(24)
    con.execute("insert into sak.gesprek (id, project_id, kanaal, melding_id, soort, token_hash)"
                " values (%s, %s, 'web', %s, 'melding', %s)", (uuid.uuid4(), project_id, melding_id, token_hash(token)))
    return token


def nieuwe_sleutel(con, melding_id) -> str | None:
    token = secrets.token_urlsafe(24)
    r = con.execute("update sak.gesprek set token_hash = %s where melding_id = %s and kanaal = 'web'"
                    " and geanonimiseerd is null returning id", (token_hash(token), melding_id)).fetchone()
    return token if r else None


def _sein(con, gs) -> None:
    """De meldkamer ververst bij elk seintje op 'melding'."""
    if gs["melding_id"]:
        con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(gs["melding_id"]),))
    else:
        con.execute("select pg_notify('melding', json_build_object('gesprek', %s::text)::text)", (str(gs["id"]),))


def push_binnen(gs, tekst: str) -> None:
    """Een nieuw bericht in een gesprek: ook als pushmelding naar de mobiele meldkamer
    (Boaz 17-12-2026). Geen naam of nummer van de afzender, alleen het begin van de tekst."""
    from . import push
    kop = {"whatsapp": "Nieuw WhatsApp-bericht", "telefoon": "Telefoon"}.get(gs["kanaal"], "Nieuw bericht van een melder")
    push.meldkamer(gs["project_id"], kop, tekst[:100], tag=f"gesprek-{gs['id']}", soort="bericht",
                   melding=gs["melding_id"], tab=None if gs["melding_id"] else "gesprekken")


def _berichten(con, gid, voor_melder=False) -> list[dict]:
    rijen = con.execute("select b.*, g.naam from sak.gesprek_bericht b left join auth.gebruiker g on g.id = b.door"
                        " where b.gesprek_id = %s order by b.tijd, b.id", (gid,)).fetchall()
    if voor_melder:
        uit = [{"id": str(r["id"]), "tijd": r["tijd"].isoformat(), "van": "jij" if r["richting"] == "in" else "beveiliging",
                "tekst": r["tekst"], "antwoorden": SNEL.get(r["snelknop"] or "", {}).get("antwoorden", [])}
               for r in rijen if r["status"] != "mislukt"]
        # Antwoordknoppen alleen bij de laatste vraag, en alleen zolang er nog niet op gereageerd is.
        for i, b in enumerate(uit):
            if b["antwoorden"] and (i != len(uit) - 1):
                b["antwoorden"] = []
        return uit
    return [{"id": str(r["id"]), "tijd": r["tijd"].isoformat(), "richting": r["richting"], "door": r["naam"],
             "tekst": r["tekst"], "snelknop": r["snelknop"], "status": r["status"], "fout": r["fout"],
             "automatisch": r["automatisch"],
             # Telefoon: het stukje geluid achter deze regel (af te spelen, telefoon.py).
             **({"fragment": r["extern_id"][9:]} if (r["extern_id"] or "").startswith("telefoon:") else {})} for r in rijen]


def _uit(con, gs, met_berichten=True) -> dict:
    from . import whatsapp
    nu = con.execute("select now() as t").fetchone()["t"]
    ongelezen = con.execute(
        "select count(*) as n from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
        " and tijd > coalesce(%s, '-infinity'::timestamptz)", (gs["id"], gs["gelezen_tot"])).fetchone()["n"]
    if gs["kanaal"] == "telefoon":
        # Een gemist gesprek zonder voicemail heeft geen regels, maar is wel nieuw.
        ongelezen += con.execute("select count(*) as n from sak.telefoon_oproep where gesprek_id = %s"
                                 " and begin_op > coalesce(%s, '-infinity'::timestamptz)",
                                 (gs["id"], gs["gelezen_tot"])).fetchone()["n"]
    d = {"id": str(gs["id"]), "kanaal": gs["kanaal"], "meldingId": str(gs["melding_id"]) if gs["melding_id"] else None,
         "projectId": str(gs["project_id"]) if gs.get("project_id") else None,
         "soort": gs["soort"], "naam": gs["naam"], "gemaakt": gs["gemaakt"].isoformat(),
         "laatstIn": gs["laatst_in"].isoformat() if gs["laatst_in"] else None,
         "gesloten": gs["gesloten"].isoformat() if gs["gesloten"] else None, "ongelezen": ongelezen,
         "bewaard": gs["bewaard"].isoformat() if gs.get("bewaard") else None,
         "verwijderd": gs["verwijderd"].isoformat() if gs.get("verwijderd") else None,
         "heropend": gs["heropend"].isoformat() if gs.get("heropend") else None,
         # Alleen de laatste cijfers: het hele nummer hoort niet op elk scherm.
         "telefoon": ("…" + gs["telefoon"][-4:]) if gs["telefoon"] else None}
    if gs["kanaal"] == "whatsapp":
        d["venster"] = whatsapp.venster(gs, nu, con)
    if gs["kanaal"] == "telefoon":
        from . import telefoon
        d["oproepen"] = telefoon.oproepen(con, gs["id"])
    if gs.get("contact_id"):
        from .whatsapp_taken import contact_kort
        d["contact"] = contact_kort(con, gs["contact_id"])
    # Ook bij een gesprek dat eerder als los bericht werd ingedeeld: berichten van daarna
    # krijgen weer een voorstel. Niet bij een gesprek dat bij een melding hoort.
    if gs["kanaal"] in ("whatsapp", "telefoon") and gs["melding_id"] is None and not gs.get("contact_id"):
        d["ai"] = ai_voorstel.laatste(con, gs)
    if met_berichten:
        d["berichten"] = _berichten(con, gs["id"])
        if gs["telefoon"]:
            d["eerder"] = eerder(con, gs)
        if gs.get("contact_id"):
            from .whatsapp_taken import taken_in_gesprek
            d["taken"] = taken_in_gesprek(con, gs["id"])
    return d


def eerder(con, gs) -> list[dict]:
    """Eerdere gesprekken met hetzelfde nummer die nog bestaan (bv. bewaard bij
    een vorig evenement): het geheugen van de meldkamer over deze persoon."""
    rijen = con.execute(
        "select gs.*, pr.naam as evenement from sak.gesprek gs join ssot.project pr on pr.id = gs.project_id"
        f" where gs.telefoon = %s and gs.kanaal = %s and gs.id <> %s and gs.gemaakt < %s and {BESTAAT}"
        " order by gs.gemaakt desc limit 3", (gs["telefoon"], gs["kanaal"], gs["id"], gs["gemaakt"])).fetchall()
    return [{"id": str(r["id"]), "evenement": r["evenement"], "gemaakt": r["gemaakt"].isoformat(),
             "bewaard": r["bewaard"] is not None, "berichten": _berichten(con, r["id"])} for r in rijen]


def heropen_voor_nummer(con, telefoon: str, project):
    """Geen open gesprek met dit nummer: het laatste gesloten gesprek in dit
    evenement dat nog bestaat, gaat weer open. Geen = None (dan een nieuw gesprek)."""
    gs = con.execute(f"select gs.* from sak.gesprek gs where gs.kanaal = 'whatsapp' and gs.telefoon = %s"
                     f" and gs.project_id = %s and {BESTAAT} order by gs.gemaakt desc limit 1 for update",
                     (telefoon, project)).fetchone()
    if gs is None or _afgehandeld(con, gs):
        return None     # bij een afgehandelde melding: een nieuw gesprek (het oude staat bij "Eerder")
    if gs["gesloten"] is not None:
        _heropen(con, gs, None)
    return _gesprek(con, gs["id"])


def _afgehandeld(con, gs) -> bool:
    if not gs["melding_id"]:
        return False
    r = con.execute("select coalesce(h.status, m.status) as status from sak.melding m"
                    " left join sak.melding h on h.id = m.hoort_bij where m.id = %s", (gs["melding_id"],)).fetchone()
    return bool(r and r["status"] in ai_voorstel.AFGEHANDELD)


def sluit_na_afhandeling(con, gs) -> bool:
    """Een nieuw WhatsApp-bericht in een open gesprek waarvan de melding is afgehandeld:
    dat gesprek sluiten, zodat het bericht een nieuw gesprek begint. Geeft True als dat gebeurde."""
    if gs["contact_id"] or not _afgehandeld(con, gs):
        return False
    con.execute("update sak.gesprek set gesloten = now() where id = %s", (gs["id"],))
    con.execute("insert into audit.log (actie, details) values ('gesprek.gesloten', %s)",
                (json.dumps({"gesprek": str(gs["id"]), "door": "nieuw bericht na afhandeling"}),))
    _sein(con, gs)
    return True


def _heropen(con, gs, g) -> None:
    con.execute("update sak.gesprek set gesloten = null, gesloten_door = null, heropend = now() where id = %s", (gs["id"],))
    con.execute("insert into audit.log (gebruiker_id, actie, details) values (%s, 'gesprek.heropend', %s)",
                (g["id"] if g else None, json.dumps({"gesprek": str(gs["id"]), "door": "meldkamer" if g else "nieuw bericht"})))
    if gs["melding_id"]:
        con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, 'gesprek.heropend', %s)",
                    (gs["melding_id"], g["id"] if g else None, json.dumps({"gesprek": str(gs["id"]), "kanaal": gs["kanaal"]})))


def bij_melding(con, mid) -> list[dict]:
    """Voor het detail van een melding (en zo ook het beveiligersrapport)."""
    return [_uit(con, gs) for gs in con.execute(
        "select * from sak.gesprek where melding_id = %s order by gemaakt", (mid,)).fetchall()]


# Rate limit voor de melder: per gesprek, in het geheugen (zoals publiek.py).
_tel: dict[str, list[float]] = {}
_slot = threading.Lock()


def _te_vaak(sleutel: str, max_=30, venster=600) -> bool:
    nu = time.monotonic()
    with _slot:
        lijst = [t for t in _tel.get(sleutel, []) if nu - t < venster]
        te = len(lijst) >= max_
        if not te:
            lijst.append(nu)
        _tel[sleutel] = lijst
        return te


# ---------------------------------------------------------------- melder (web, zonder login)

def _web_gesprek(con, sleutel: str | None):
    if not sleutel or len(sleutel) > 100:
        raise HTTPException(404, {"fout": "Dit gesprek bestaat niet (meer)."})
    gs = con.execute("select gs.*, m.nummer, m.status as mstatus, m.opgelost, m.afgewezen from sak.gesprek gs"
                     " left join sak.melding m on m.id = gs.melding_id"
                     " where gs.token_hash = %s and gs.kanaal = 'web' and gs.geanonimiseerd is null",
                     (token_hash(sleutel),)).fetchone()
    if gs is None:
        raise HTTPException(404, {"fout": "Dit gesprek bestaat niet (meer)."})
    return gs


def _dicht(con, gs) -> bool:
    if gs["gesloten"]:
        return True
    eind = (gs["opgelost"] or gs["afgewezen"] or {}).get("tijd")
    if eind:
        from datetime import datetime
        return datetime.fromisoformat(eind) < con.execute("select now() as t").fetchone()["t"] - NA_AFSLUITEN
    return False


STATUS_MELDER = {"Nieuw": "Ontvangen", "In behandeling": "De beveiliging is ermee bezig",
                 "Opgelost": "Afgehandeld", "Afgewezen": "Afgehandeld"}


@router.get("/api/publiek/gesprek")
def melder_lezen(x_gesprek: str | None = Header(default=None)):
    with pool().connection() as con:
        return _melder_ziet(con, x_gesprek)


def _melder_ziet(con, x_gesprek) -> dict:
    gs = _web_gesprek(con, x_gesprek)
    return {"nummer": f"M-{gs['nummer']:04d}" if gs["nummer"] else None,
            "status": STATUS_MELDER.get(gs["mstatus"], "Ontvangen"), "open": not _dicht(con, gs),
            "berichten": _berichten(con, gs["id"], voor_melder=True)}


class MelderBericht(BaseModel):
    id: uuid.UUID
    tekst: str = Field(min_length=1, max_length=2000)


@router.post("/api/publiek/gesprek")
def melder_schrijven(body: MelderBericht, x_gesprek: str | None = Header(default=None)):
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst iets."})
    with pool().connection() as con:
        gs = _web_gesprek(con, x_gesprek)
        if con.execute("select 1 from sak.gesprek_bericht where id = %s", (body.id,)).fetchone():
            return _melder_ziet(con, x_gesprek)       # opnieuw verstuurd: hetzelfde bericht
        if _dicht(con, gs):
            raise HTTPException(409, {"fout": "Dit gesprek is gesloten. Is er iets nieuws? Doe dan een nieuwe melding."})
        if _te_vaak(str(gs["id"])):
            raise HTTPException(429, {"fout": "Even rustig aan: probeer het over een paar minuten opnieuw, of loop naar de beveiliging."})
        con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status) values (%s, %s, 'in', %s, 'ontvangen')",
                    (body.id, gs["id"], tekst))
        con.execute("update sak.gesprek set laatst_in = now() where id = %s", (gs["id"],))
        push_binnen(gs, tekst)
        if gs["melding_id"]:
            # Het logboek draagt alleen het id; de tekst staat in het gesprek (regel 3).
            con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'gesprek.in', %s)",
                        (gs["melding_id"], json.dumps({"gesprek": str(gs["id"]), "bericht": str(body.id), "kanaal": "web"})))
        _sein(con, gs)
    return melder_lezen(x_gesprek)


# ---------------------------------------------------------------- meldkamer

def _gesprek(con, gid, lock=False):
    gs = con.execute("select * from sak.gesprek where id = %s" + (" for update" if lock else ""), (gid,)).fetchone()
    if gs is None:
        raise HTTPException(404, {"fout": "Dit gesprek bestaat niet."})
    return gs


def _laatste_in(con, gid) -> dict | None:
    """Het laatste binnengekomen bericht, kort: de meldkamer laat er een nieuw
    bericht mee opvallen (geluid, kaartje met de tekst) zonder elk gesprek op te halen."""
    r = con.execute("select id, tijd, tekst from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
                    " order by tijd desc, id desc limit 1", (gid,)).fetchone()
    if not r:
        return None
    tekst = r["tekst"] or ""
    return {"id": str(r["id"]), "tijd": r["tijd"].isoformat(), "tekst": tekst[:140] + ("…" if len(tekst) > 140 else "")}


@router.get("/api/sak/gesprekken")
def gesprekken(project: uuid.UUID | None = None, g: dict = Depends(sak_gebruiker)):
    """Elk gesprek dat nog bestaat (BESTAAT). Bovenaan wat open is en nog ingedeeld
    moet worden (WhatsApp zonder melding); gesloten gesprekken onderaan."""
    from . import whatsapp
    with pool().connection() as con:
        rijen = con.execute(
            "select gs.*, greatest((select max(tijd) from sak.gesprek_bericht b where b.gesprek_id = gs.id),"
            " (select max(begin_op) from sak.telefoon_oproep o where o.gesprek_id = gs.id)) as laatst"
            f" from sak.gesprek gs where {BESTAAT}"
            " and (%s::uuid is null or gs.project_id = %s)"
            " and (%s::uuid[] is null or gs.project_id = any(%s))"   # de eigen ruimte (ruimte.py)
            " and (gs.kanaal in ('whatsapp', 'telefoon') or exists (select 1 from sak.gesprek_bericht b where b.gesprek_id = gs.id))"
            " order by gs.gesloten is not null, gs.soort is not null, laatst desc nulls last limit 500",
            (project, project, projecten_filter(g), projecten_filter(g))).fetchall()
        return {"gesprekken": [_uit(con, r, met_berichten=False) | {"laatst": r["laatst"].isoformat() if r["laatst"] else None,
                                                                     "laatsteIn": _laatste_in(con, r["id"])}
                               for r in rijen],
                "snel": [{"sleutel": k, **v} for k, v in SNEL.items()],
                # Voor "Nieuwe melding": de soorten van dit evenement (ook voor het AI-voorstel).
                "soorten": ai_voorstel.soorten(con, project) if project else [],
                "whatsapp": whatsapp.stand(con)}


@router.get("/api/sak/gesprekken/{gid}")
def gesprek(gid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return _uit(con, _gesprek(con, gid))


class Uit(BaseModel):
    id: uuid.UUID
    tekst: str = Field(default="", max_length=2000)
    snelknop: str | None = None


@router.post("/api/sak/gesprekken/{gid}/berichten")
def sturen(gid: uuid.UUID, body: Uit, request: Request, g: dict = Depends(sak_gebruiker)):
    from . import whatsapp
    if body.snelknop is not None and body.snelknop not in SNEL:
        raise HTTPException(422, {"fout": "Onbekende vaste tekst."})
    tekst = (SNEL[body.snelknop]["tekst"] if body.snelknop else body.tekst).strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst iets."})
    verzend = None
    with pool().connection() as con:
        gs = _gesprek(con, gid, lock=True)
        if con.execute("select 1 from sak.gesprek_bericht where id = %s", (body.id,)).fetchone():
            return _uit(con, gs)
        if gs["gesloten"] or gs["geanonimiseerd"]:
            raise HTTPException(409, {"fout": "Dit gesprek is gesloten."})
        if gs["kanaal"] == "telefoon":
            raise HTTPException(409, {"fout": "Een beller kun je niet schrijven. Bel terug vanaf de meldkamertelefoon."})
        if gs["kanaal"] == "whatsapp":
            antwoorden = SNEL.get(body.snelknop or "", {}).get("antwoorden", [])
            # Na 24 uur stilte (of nog nooit): het gesprek-sjabloon met de naam van het evenement,
            # zodat de ontvanger weet wie er appt. Met antwoordknoppen: het gewone sjabloon (genummerd lijstje).
            ev = con.execute("select naam from ssot.project where id = %s", (gs["project_id"],)).fetchone()
            verzend = whatsapp.klaarzetten(con, gs, tekst, antwoorden,
                                           voorkeur=None if antwoorden else whatsapp.GESPREK_SJABLOON,
                                           params=None if antwoorden else [(ev or {}).get("naam") or "het evenement", tekst])
        con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, door, tekst, snelknop, status)"
                    " values (%s, %s, 'uit', %s, %s, %s, %s)",
                    (body.id, gid, g["id"], tekst, body.snelknop, "wacht" if verzend else "verstuurd"))
        # Wie antwoordt, heeft gelezen.
        con.execute("update sak.gesprek set gelezen_tot = now() where id = %s", (gid,))
        if gs["melding_id"]:
            _log(con, gs["melding_id"], g, "gesprek.uit", gesprek=str(gid), bericht=str(body.id), kanaal=gs["kanaal"],
                 **({"snelknop": body.snelknop} if body.snelknop else {}))
        _sein(con, gs)
    if verzend:
        whatsapp.verstuur_later(body.id, verzend)
    with pool().connection() as con:
        return _uit(con, _gesprek(con, gid))


@router.post("/api/sak/gesprekken/{gid}/gelezen")
def gelezen(gid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        gs = _gesprek(con, gid)
        con.execute("update sak.gesprek set gelezen_tot = now() where id = %s", (gid,))
        _sein(con, gs)
        return _uit(con, _gesprek(con, gid))


class Indelen(BaseModel):
    soort: Literal["melding", "informatie", "bericht"]
    melding: uuid.UUID | None = None           # bij informatie: bij welke melding
    type: str = Field(default="Overig", max_length=60)
    prioriteit: Literal["P1", "P2", "P3"] = "P2"
    locatie: str = Field(default="", max_length=200)
    categorie: str | None = Field(default=None, max_length=80)   # de soort (sleutel), bv. uit het AI-voorstel
    ai_voorstel: uuid.UUID | None = None                         # het voorstel dat in beeld was


@router.post("/api/sak/gesprekken/{gid}/indelen")
def indelen(gid: uuid.UUID, body: Indelen, request: Request, g: dict = Depends(sak_gebruiker)):
    """Een binnengekomen gesprek indelen:
    - melding: er komt een nieuwe melding van (bron whatsapp), met de eerste berichten als tekst;
    - informatie: hoort bij een bestaande melding (body.melding);
    - bericht: een vraag of opmerking, geen voorval. Blijft in de lijst tot iemand hem sluit."""
    with pool().connection() as con:
        gs = _gesprek(con, gid, lock=True)
        if gs["melding_id"]:
            raise HTTPException(409, {"fout": "Dit gesprek hoort al bij een melding."})
        if body.soort == "melding":
            eerste = con.execute("select tekst, tijd from sak.gesprek_bericht where gesprek_id = %s and richting = 'in'"
                                 " and snelknop is distinct from 'telefoon:geen-tekst' order by tijd limit 5", (gid,)).fetchall()
            voorval = eerste[0]["tijd"] if eerste else con.execute("select now() as t").fetchone()["t"]
            kop = "[Telefoon]" if gs["kanaal"] == "telefoon" else "[WhatsApp]"
            tekst = kop + " " + " / ".join(r["tekst"] for r in eerste)[:3900] if eerste else kop
            bron = "telefoon" if gs["kanaal"] == "telefoon" else "whatsapp"
            p = con.execute("select opdrachtgever_id from ssot.project where id = %s", (gs["project_id"],)).fetchone()
            mid = uuid.uuid4()
            # Een onveilige situatie krijgt ook de soort, zodat hij meteen op de lijst onveilige
            # situaties staat en niet als "Nog geen soort" blijft hangen (Boaz 15-12-2026).
            from . import soorten
            categorie = None
            soort_type = body.type.strip() or "Overig"
            if body.categorie:
                i = con.execute("select categorieen from sak.instelling where opdrachtgever_id = %s",
                                (p["opdrachtgever_id"],)).fetchone()
                cat = (i or {}).get("categorieen") or []
                if body.categorie not in {s["sleutel"] for s in soorten.lijst(cat)}:
                    raise HTTPException(422, {"fout": "Kies een soort uit de lijst."})
                categorie = body.categorie
                soort_type = (soorten.type_van(cat, categorie) or (soort_type,))[0]
            elif body.type.strip() == soorten.ONVEILIG:
                i = con.execute("select categorieen from sak.instelling where opdrachtgever_id = %s",
                                (p["opdrachtgever_id"],)).fetchone()
                categorie = soorten.onveilig((i or {}).get("categorieen") or [])["sleutel"]
            contact = {"anon": False, "naam": gs["naam"], "telefoon": "+" + gs["telefoon"]} if gs["telefoon"] else {"anon": True}
            con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit,"
                        " locatie, tekst, contact, verifieerbaar, kanaal, categorie) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                        (mid, p["opdrachtgever_id"], gs["project_id"], voorval, bron, bron, soort_type, body.prioriteit,
                         body.locatie.strip(), tekst, json.dumps(contact), bool(gs["telefoon"]), bron, categorie))
            # Met het AI-voorstel in beeld: het voorstel weet wat de centralist anders koos (ai_voorstel.py).
            vid = ai_voorstel.gebruikt(con, body.ai_voorstel, gid, g, {
                "indeling": "melding", "soort": categorie or "geen", "plek": body.locatie.strip() or "onbekend",
                "prioriteit": body.prioriteit})
            con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, 'binnengekomen', %s)",
                        (mid, g["id"], json.dumps({"bron": bron, "gesprek": str(gid), **({"ai_voorstel": vid} if vid else {})})))
            con.execute("update sak.gesprek set soort = 'melding', melding_id = %s, ingedeeld = now() where id = %s", (mid, gid))
        elif body.soort == "informatie":
            if body.melding is None or not con.execute("select 1 from sak.melding where id = %s and project_id = %s",
                                                       (body.melding, gs["project_id"])).fetchone():
                raise HTTPException(422, {"fout": "Kies bij welke melding deze informatie hoort."})
            con.execute("update sak.gesprek set soort = 'informatie', melding_id = %s, ingedeeld = now() where id = %s", (body.melding, gid))
            nr = con.execute("select nummer from sak.melding where id = %s", (body.melding,)).fetchone()["nummer"]
            vid = ai_voorstel.gebruikt(con, body.ai_voorstel, gid, g, {"indeling": "informatie", "dubbel": f"M-{nr:04d}"})
            _log(con, body.melding, g, "gesprek.gekoppeld", gesprek=str(gid), kanaal=gs["kanaal"], **({"ai_voorstel": vid} if vid else {}))
        else:
            con.execute("update sak.gesprek set soort = 'bericht', ingedeeld = now() where id = %s", (gid,))
            ai_voorstel.gebruikt(con, body.ai_voorstel, gid, g, {"indeling": "bericht"})
        _audit(con, g["id"], "gesprek.ingedeeld", _ip(request), gesprek=str(gid), soort=body.soort)
        gs = _gesprek(con, gid)
        _sein(con, gs)
        return _uit(con, gs) | ({"melding": _detail(con, gs["melding_id"])} if gs["melding_id"] else {})


@router.post("/api/sak/gesprekken/{gid}/sluiten")
def sluiten(gid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        gs = _gesprek(con, gid, lock=True)
        if gs["gesloten"] is None:
            con.execute("update sak.gesprek set gesloten = now(), gesloten_door = %s where id = %s", (g["id"], gid))
            _audit(con, g["id"], "gesprek.gesloten", _ip(request), gesprek=str(gid))
        gs = _gesprek(con, gid)
        _sein(con, gs)
        return _uit(con, gs)


@router.post("/api/sak/gesprekken/{gid}/heropenen")
def heropenen(gid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """Een gesloten gesprek weer open zetten, om terug te schrijven."""
    with pool().connection() as con:
        gs = _gesprek(con, gid, lock=True)
        if gs["geanonimiseerd"] or gs["verwijderd"]:
            raise HTTPException(409, {"fout": "Dit gesprek is verwijderd."})
        if gs["kanaal"] == "whatsapp" and gs["gesloten"] is not None and con.execute(
                "select 1 from sak.gesprek where kanaal = 'whatsapp' and telefoon = %s and gesloten is null"
                " and geanonimiseerd is null and id <> %s", (gs["telefoon"], gid)).fetchone():
            raise HTTPException(409, {"fout": "Met dit nummer staat al een ander gesprek open. Schrijf daar."})
        if gs["gesloten"] is not None:
            _heropen(con, gs, g)
        gs = _gesprek(con, gid)
        _sein(con, gs)
        return _uit(con, gs)


class Bewaren(BaseModel):
    aan: bool = True


@router.post("/api/sak/gesprekken/{gid}/bewaren")
def bewaren(gid: uuid.UUID, body: Bewaren, request: Request, g: dict = Depends(sak_gebruiker)):
    """Vastzetten: het gesprek blijft in de meldkamer, ook als het gesloten is en
    het evenement voorbij. De bewaartermijn (anonimiseren) blijft gelden."""
    with pool().connection() as con:
        gs = _gesprek(con, gid, lock=True)
        if gs["geanonimiseerd"] or gs["verwijderd"]:
            raise HTTPException(409, {"fout": "Dit gesprek is verwijderd."})
        if body.aan and gs["bewaard"] is None:
            con.execute("update sak.gesprek set bewaard = now(), bewaard_door = %s where id = %s", (g["id"], gid))
        elif not body.aan and gs["bewaard"] is not None:
            con.execute("update sak.gesprek set bewaard = null, bewaard_door = null where id = %s", (gid,))
        else:
            return _uit(con, gs)
        _audit(con, g["id"], "gesprek.bewaard" if body.aan else "gesprek.niet_bewaard", _ip(request), gesprek=str(gid))
        gs = _gesprek(con, gid)
        _sein(con, gs)
        return _uit(con, gs)


@router.post("/api/sak/gesprekken/{gid}/verwijderen")
def verwijderen(gid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """Weg uit de meldkamer. De berichten blijven staan voor het rapport en de
    bewaartermijn (append-only); een nieuw bericht van dit nummer begint een nieuw
    gesprek. Een gesprek bij een melding hoort bij die melding en blijft."""
    with pool().connection() as con:
        gs = _gesprek(con, gid, lock=True)
        if gs["melding_id"]:
            raise HTTPException(409, {"fout": "Dit gesprek hoort bij een melding en blijft daarbij staan."})
        if gs["verwijderd"] is None:
            con.execute("update sak.gesprek set verwijderd = now(), verwijderd_door = %s, bewaard = null, bewaard_door = null,"
                        " gesloten = coalesce(gesloten, now()), gesloten_door = coalesce(gesloten_door, %s) where id = %s",
                        (g["id"], g["id"], gid))
            _audit(con, g["id"], "gesprek.verwijderd", _ip(request), gesprek=str(gid))
        gs = _gesprek(con, gid)
        _sein(con, gs)
        return _uit(con, gs)
