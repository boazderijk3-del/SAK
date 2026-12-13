"""Hulpknoppen op het beginscherm van de medewerkersapp (Boaz, 08-12-2026).

Vijf knoppen, elk een melding van de medewerker op zijn eigen positie:
- rood:     met spoed hulp nodig (P1), het interventieteam rent;
- oranje:   assistentie nodig, het team kan lopen (P2);
- groen:    hulp nodig zonder tijdsdruk (P3);
- sanitair: pauze, wc of eten; de centralist geeft akkoord of laat wachten;
- ehbo:     een ongeval; telt als de categorie EHBO van de opdrachtgever.

Het toestel maakt het id (opnieuw versturen na slecht bereik is dezelfde
melding). Nog een keer op dezelfde knop drukken terwijl de vorige nog open
staat, geeft de open melding terug in plaats van een tweede: in paniek drukt
iemand drie keer.
"""
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .db import pool
from .getikt import getikt
from .meldkamer import _detail, _log, _open, sak_gebruiker
from .opdrachten import personeel_gebruiker
from .berichten import verstuur

router = APIRouter()

# knop -> (type, prioriteit, tekst)
KNOPPEN = {
    "rood": ("Assistentie", "P1", "Met spoed hulp nodig"),
    "oranje": ("Assistentie", "P2", "Assistentie nodig, lopend"),
    "groen": ("Assistentie", "P3", "Hulp nodig, geen haast"),
    "sanitair": ("Sanitair", "P3", "Sanitair"),
    "ehbo": ("Onwel", "P1", "EHBO nodig"),
}
REDENEN = ("Pauze", "WC", "Eten")
# Deze mag de medewerker zelf sluiten; rood en EHBO sluit alleen de meldkamer.
ZELF_SLUITEN = ("oranje", "groen", "sanitair")


# Bij deze knoppen krijgt de teamleider meteen een pushmelding op zijn telefoon:
# hij staat in de buurt, de meldkamer zit achter een scherm.
PUSH_TL = {"rood": "SPOED", "oranje": "Assistentie", "ehbo": "EHBO"}


def _teamleiders(con, plek, ik) -> list:
    """De teamleider(s) van de eigen groep; zonder groep-teamleider die van het project. Nooit jezelf."""
    rijen = con.execute(
        "select gebruiker_id, groep_id from sak.personeel where project_id = %s and rol = 'Teamleider' and actief"
        " and gebruiker_id <> %s", (plek["project_id"], ik)).fetchall()
    eigen = [r["gebruiker_id"] for r in rijen if plek.get("groep_id") and r["groep_id"] == plek["groep_id"]]
    return eigen or [r["gebruiker_id"] for r in rijen]


def _push_tl(wie, knop, naam, post, mid) -> None:
    from . import push
    plaats = f" bij {post}" if post else ""
    push.stuur(wie, f"{PUSH_TL[knop]}: {naam}{plaats}", KNOPPEN[knop][2], tag=f"hulp-{mid}", soort="hulp", ttl=120)


class Hulp(BaseModel):
    id: uuid.UUID
    knop: Literal["rood", "oranje", "groen", "sanitair", "ehbo"]
    reden: Literal["Pauze", "WC", "Eten"] | None = None
    tekst: str = Field(default="", max_length=500)
    # Langs welke weg: de knop in de app, of de Bluetooth-noodknop (Boaz 13-12-2026). Staat als
    # kanaal bij de melding, zodat de meldkamer (en later een overheidsaccount) het ziet.
    via: Literal["app", "noodknop"] = "app"


def _plek(g) -> dict:
    plek = next((p for p in g["plekken"] if p["rol"]), None)
    if plek is None:
        raise HTTPException(403, {"fout": "Je hebt nog geen rol. Wacht tot de centralist je een rol geeft."})
    return plek


def _hulp_uit(con, r) -> dict:
    knop = r["soort"].removeprefix("hulp-")
    antwoord = con.execute(
        "select l.actie, l.tijd, l.details, g.naam from sak.melding_log l left join auth.gebruiker g on g.id = l.door"
        " where l.melding_id = %s and l.actie in ('sanitair.akkoord', 'sanitair.wachten')"
        " order by l.tijd desc, l.id desc limit 1", (r["id"],)).fetchone()
    return {
        "id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "knop": knop, "tijd": r["tijd"].isoformat(),
        "tekst": r["tekst"], "locatie": r["locatie"], "status": r["status"],
        "opgepakt": r["in_behandeling"]["naam"] if r["in_behandeling"] else None,
        "akkoord": None if not antwoord else {
            "akkoord": antwoord["actie"] == "sanitair.akkoord", "naam": antwoord["naam"],
            "tijd": antwoord["tijd"].isoformat(), "tekst": antwoord["details"].get("tekst") or ""},
        "zelfSluiten": knop in ZELF_SLUITEN,
    }


def _mijn(con, g) -> list[dict]:
    rijen = con.execute(
        "select id, nummer, soort, tijd, tekst, locatie, status, in_behandeling from sak.melding"
        " where door = %s and soort like 'hulp-%%'"
        "   and (status in ('Nieuw', 'In behandeling') or tijd > now() - interval '30 minutes')"
        " order by tijd desc limit 20", (g["id"],)).fetchall()
    return [_hulp_uit(con, r) for r in rijen]


@router.get("/api/mobiel/hulp")
def mijn_hulp(g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        return {"hulp": _mijn(con, g)}


@router.post("/api/mobiel/hulp")
def hulp(body: Hulp, g: dict = Depends(personeel_gebruiker)):
    plek = _plek(g)
    if body.via == "noodknop" and body.knop == "sanitair":
        raise HTTPException(422, {"fout": "Sanitair gaat niet via de noodknop."})
    if body.knop == "sanitair" and not body.reden:
        raise HTTPException(422, {"fout": "Kies pauze, wc of eten."})
    soort = f"hulp-{body.knop}"
    with pool().connection() as con:
        # Dezelfde knop staat nog open: geen tweede melding.
        open_ = con.execute(
            "select id from sak.melding where door = %s and soort = %s and status in ('Nieuw', 'In behandeling')"
            " and project_id = %s limit 1", (g["id"], soort, plek["project_id"])).fetchone()
        if open_ is None:
            p = con.execute(
                "select p.opdrachtgever_id, coalesce(i.categorieen, '[]'::jsonb) as categorieen from ssot.project p"
                " left join sak.instelling i on i.opdrachtgever_id = p.opdrachtgever_id where p.id = %s",
                (plek["project_id"],)).fetchone()
            type_, prio, tekst = KNOPPEN[body.knop]
            # Rood, oranje, groen: hulp voor het eigen personeel is een eigen soort (soorten.ASSISTENTIE).
            categorie = None if body.knop in ("sanitair", "ehbo") else "assistentie"
            if body.knop == "ehbo":
                # De EHBO-categorie van de opdrachtgever, zodat hij op het dashboard meetelt.
                cat = next((c for c in p["categorieen"] if c["sleutel"] == "ehbo"), None)
                if cat:
                    categorie, type_, prio = "ehbo", cat["type"], cat["prioriteit"]
            if body.reden:
                tekst = body.reden
            extra = body.tekst.strip()
            tekst = f"{tekst} · {extra}" if extra else tekst
            nieuw = con.execute(
                "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
                " type, prioriteit, locatie, tekst, categorie, kanaal)"
                " values (%s, %s, %s, coalesce(%s, now()), 'medewerker', %s, 'club', %s, %s, %s, %s, %s, %s, %s)"
                " on conflict (id) do nothing returning id",
                # voorval_tijd = de tik op de knop, ook als hij minuten in de wachtrij stond.
                (body.id, p["opdrachtgever_id"], plek["project_id"], getikt(), soort, g["id"], type_, prio,
                 plek["post"] or "", tekst, categorie, body.via)).fetchone()
            if nieuw:
                _log(con, body.id, g, "binnengekomen", knop=body.knop, via=body.via)
                if body.knop in PUSH_TL:
                    wie = _teamleiders(con, plek, g["id"])
                    con.commit()
                    _push_tl(wie, body.knop, g["naam"], plek["post"], body.id)
        return {"hulp": _mijn(con, g)}


@router.post("/api/mobiel/hulp/{mid}/sluiten")
def sluiten(mid: uuid.UUID, g: dict = Depends(personeel_gebruiker)):
    """Terug van pauze, of de hulp is niet meer nodig. Rood en EHBO niet: die
    sluit de meldkamer, want daar is iets ernstigs gebeurd."""
    with pool().connection() as con:
        r = con.execute("select soort, door, status from sak.melding where id = %s for update", (mid,)).fetchone()
        if r is None or r["door"] != g["id"] or not r["soort"].startswith("hulp-"):
            raise HTTPException(404, {"fout": "Deze hulpvraag bestaat niet."})
        knop = r["soort"].removeprefix("hulp-")
        if knop not in ZELF_SLUITEN:
            raise HTTPException(409, {"fout": "Deze sluit de meldkamer. Geef het door via de portofoon."})
        if r["status"] in ("Nieuw", "In behandeling"):
            notitie = "Terug van pauze" if knop == "sanitair" else "Niet meer nodig, volgens de melder"
            con.execute("update sak.melding set status = 'Opgelost',"
                        " opgelost = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'notitie', %s::text)"
                        " where id = %s", (str(g["id"]), g["naam"], notitie, mid))
            _log(con, mid, g, "opgelost", notitie=notitie)
        return {"hulp": _mijn(con, g)}


class Antwoord(BaseModel):
    akkoord: bool
    tekst: str = Field(default="", max_length=300)


@router.post("/api/sak/meldingen/{mid}/sanitair")
def sanitair_antwoord(mid: uuid.UUID, body: Antwoord, g: dict = Depends(sak_gebruiker)):
    """De centralist geeft akkoord op pauze/wc/eten, of laat even wachten. Het
    toestel van de medewerker ziet het meteen, en het staat als bericht aan
    hem in de berichtenlijst."""
    with pool().connection() as con:
        r = _open(con, mid)
        m = con.execute("select soort, door, project_id, tekst from sak.melding where id = %s", (mid,)).fetchone()
        if m["soort"] != "hulp-sanitair":
            raise HTTPException(409, {"fout": "Dit is geen sanitair-verzoek."})
        if r["status"] not in ("Nieuw", "In behandeling"):
            raise HTTPException(409, {"fout": f"Dit verzoek is al {r['status'].lower()}."})
        if r["status"] == "Nieuw":
            con.execute("update sak.melding set status = 'In behandeling',"
                        " in_behandeling = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())"
                        " where id = %s", (str(g["id"]), g["naam"], mid))
            _log(con, mid, g, "in_behandeling")
        extra = body.tekst.strip()
        _log(con, mid, g, "sanitair.akkoord" if body.akkoord else "sanitair.wachten", tekst=extra)
        # Ook als update, zodat het toestel een seintje krijgt (trigger op sak.melding).
        con.execute("update sak.melding set status = status where id = %s", (mid,))
        reden = m["tekst"].split(" · ")[0]
        zin = f"{reden}: akkoord" if body.akkoord else f"{reden}: even wachten"
        verstuur(con, uuid.uuid4(), m["project_id"], g, "persoon", m["door"], f"{zin}{' · ' + extra if extra else ''}", None)
        return _detail(con, mid)
