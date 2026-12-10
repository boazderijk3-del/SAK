"""Rapport onveilige situaties, en de overdracht ervan (Boaz, 09-12-2026).

"Er moet een apart rapport gemaakt kunnen worden met de onveilige situaties die
de beveiliging is tegengekomen. Als je een uitdraai maakt moet je aangeven wat
je ermee gaat doen en aan wie van de ondernemers, festivalorganisatoren of het
verenigingsbestuur je hem geeft. Zodra wij hem hebben overgedragen kunnen wij
altijd terugzien wie wij op de hoogte hebben gebracht van de gevaren."

Een uitdraai kan pas NA het invullen van doel en ontvanger: die worden eerst
vastgelegd, samen met de inhoud zoals hij toen was. Elke situatie in de uitdraai
krijgt in haar logboek de actie "overgedragen" (dezelfde als de losse knop in de
meldkamer), dus het beveiligingsrapport en het klantrapport zien het ook.

De uitdraai gaat naar buiten de beveiliging: geen namen van melders, geen
telefoonnummers of e-mailadressen (geschoond), geen foto's, geen notities.
Alleen voor de meldkamer (beheerder, centralist); elke inzage in audit.log.
"""
import json
import uuid
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .anonimiseren import schoon
from .auth import _audit, _ip
from .dashboard import _project
from . import vingerafdruk
from .db import pool
from .meldkamer import _log, sak_gebruiker

router = APIRouter()

ONVEILIG = "Onveilige situatie"
DOELEN = ["Laten oplossen door de organisatie", "Ter informatie", "Voor de nabespreking / evaluatie",
          "Voor vergunningverlener of brandweer", "Anders"]
AAN_SOORTEN = ["Ondernemer / eigenaar", "Festivalorganisatie", "Verenigingsbestuur", "Anders"]
HOE = ["Op papier overhandigd", "Per e-mail (PDF)", "Mondeling toegelicht met uitdraai", "Anders"]


def _iso(t):
    return t.isoformat() if t else None


def _venster(con, dienst):
    if not dienst:
        return None
    d = con.execute("select id, naam, geopend, gesloten, project_id from sak.dienst where id = %s", (dienst,)).fetchone()
    if not d:
        raise HTTPException(404, {"fout": "Deze dienst bestaat niet."})
    return d


def situaties(con, pid, dienst=None) -> list[dict]:
    p = _project(con, pid)
    waar, args = ["m.project_id = %s", "m.type = %s", "m.hoort_bij is null"], [pid, ONVEILIG]
    if dienst:
        waar.append("m.tijd >= %s and (%s::timestamptz is null or m.tijd <= %s)")
        args += [dienst["geopend"], dienst["gesloten"], dienst["gesloten"]]
    rijen = con.execute(
        f"select m.id, m.nummer, m.tijd, m.locatie, m.tekst, m.status, m.bron, m.opgelost, m.prioriteit"
        f" from sak.melding m where {' and '.join(waar)} order by m.tijd", args).fetchall()
    ids = [r["id"] for r in rijen]
    over = con.execute(
        "select l.melding_id, l.tijd, l.details, g.naam as door from sak.melding_log l join auth.gebruiker g on g.id = l.door"
        " where l.melding_id = any(%s) and l.actie = 'overgedragen' order by l.tijd", (ids,)).fetchall() if ids else []
    # Hoe vaak deze plek als onveilig is gemeld: in dit evenement, en bij alle opdrachten van deze klant.
    plekken = con.execute(
        "select lower(trim(locatie)) as plek, count(*) filter (where project_id = %s) as hier, count(*) as totaal,"
        " count(distinct project_id) as evenementen from sak.melding"
        " where opdrachtgever_id = %s and type = %s and trim(locatie) <> '' and hoort_bij is null group by 1",
        (pid, p["opdrachtgever_id"], ONVEILIG)).fetchall()
    plek = {r["plek"]: r for r in plekken}
    uit = []
    for r in rijen:
        pk = plek.get((r["locatie"] or "").strip().lower())
        opgelost = r["opgelost"] or {}
        uit.append({
            "id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "tijd": _iso(r["tijd"]),
            "locatie": r["locatie"] or "", "omschrijving": schoon(r["tekst"] or ""),
            "gezienDoor": "Bezoeker (meldpagina)" if r["bron"] == "publiek" else "Beveiliging",
            "status": r["status"], "prioriteit": r["prioriteit"],
            "gedaan": schoon(opgelost.get("tekst") or "") if opgelost else "",
            "dezePlek": {"hier": pk["hier"], "totaal": pk["totaal"], "evenementen": pk["evenementen"]} if pk else None,
            "overgedragen": [{"tijd": _iso(o["tijd"]), "aan": o["details"].get("aan"), "door": o["door"],
                              "uitdraai": o["details"].get("uitdraai")}
                             for o in over if o["melding_id"] == r["id"]],
        })
    return uit


def _kort(r) -> dict:
    return {"id": str(r["id"]), "nummer": f"OV-{r['nummer']:04d}", "tijd": _iso(r["tijd"]), "door": r["door_naam"],
            "doel": r["doel"], "toelichting": r["toelichting"], "aan": {"naam": r["aan_naam"], "functie": r["aan_functie"],
            "soort": r["aan_soort"], "organisatie": r["organisatie"]}, "hoe": r["hoe"],
            "aantal": len(r["melding_ids"]), "ontvangen": _iso(r["ontvangen"]), "ontvangenDoor": r["ontv_naam"],
            "ontvangenNotitie": r["ontvangen_notitie"]}


VELDEN = ("select o.*, a.naam as door_naam, b.naam as ontv_naam from sak.overdracht o"
          " join auth.gebruiker a on a.id = o.door left join auth.gebruiker b on b.id = o.ontvangen_door")


@router.get("/api/sak/onveilig/{pid}")
def overzicht(pid: uuid.UUID, request: Request, dienst: uuid.UUID | None = None, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        p = _project(con, pid)
        d = _venster(con, dienst)
        lijst = situaties(con, pid, d)
        overdrachten = [_kort(r) for r in con.execute(f"{VELDEN} where o.project_id = %s order by o.tijd desc", (pid,)).fetchall()]
        diensten = con.execute("select id, naam, geopend, gesloten from sak.dienst where project_id = %s order by geopend desc limit 50",
                               (pid,)).fetchall()
        _audit(con, g["id"], "onveilig.bekeken", _ip(request), project=str(pid))
    return {"project": {"id": str(p["id"]), "naam": p["naam"], "opdrachtgever": p["onaam"]},
            "situaties": lijst, "overdrachten": overdrachten,
            "diensten": [{"id": str(x["id"]), "naam": x["naam"], "geopend": _iso(x["geopend"]), "gesloten": _iso(x["gesloten"])}
                         for x in diensten],
            "keuzes": {"doelen": DOELEN, "aanSoorten": AAN_SOORTEN, "hoe": HOE}}


class Uitdraai(BaseModel):
    id: uuid.UUID
    meldingen: list[uuid.UUID] = Field(min_length=1, max_length=500)
    doel: str
    toelichting: str = Field(default="", max_length=1000)
    aanNaam: str = Field(max_length=100)
    aanFunctie: str = Field(default="", max_length=100)
    aanSoort: str
    organisatie: str = Field(default="", max_length=200)
    hoe: str
    dienst: uuid.UUID | None = None


@router.post("/api/sak/onveilig/{pid}/overdrachten")
def uitdraaien(pid: uuid.UUID, body: Uitdraai, request: Request, g: dict = Depends(sak_gebruiker)):
    """Eerst vastleggen wat ermee gebeurt en aan wie, dan pas de uitdraai."""
    naam = body.aanNaam.strip()
    if len(naam) < 2:
        raise HTTPException(422, {"fout": "Aan wie geef je het rapport? Vul een naam in."})
    if body.doel not in DOELEN or body.aanSoort not in AAN_SOORTEN or body.hoe not in HOE:
        raise HTTPException(422, {"fout": "Kies wat ermee gebeurt, aan wie en hoe."})
    if "Anders" in (body.doel, body.aanSoort, body.hoe) and not body.toelichting.strip():
        raise HTTPException(422, {"fout": "Bij 'Anders': licht toe wat je bedoelt."})
    with pool().connection() as con:
        oud = con.execute(f"{VELDEN} where o.id = %s", (body.id,)).fetchone()
        if oud:   # opnieuw versturen (dubbele klik, slechte verbinding): dezelfde uitdraai
            return {**_kort(oud), "inhoud": oud["inhoud"]}
        p = _project(con, pid)
        d = _venster(con, body.dienst)
        gekozen = {str(m) for m in body.meldingen}
        lijst = [s for s in situaties(con, pid) if s["id"] in gekozen]
        if len(lijst) != len(gekozen):
            raise HTTPException(422, {"fout": "Een van de gekozen meldingen is geen onveilige situatie van deze opdracht."})
        nr = con.execute("select nextval('sak.overdracht_nummer') as n").fetchone()["n"]
        aan = {"naam": naam, "functie": body.aanFunctie.strip(), "soort": body.aanSoort, "organisatie": body.organisatie.strip()}
        plekken = Counter(s["locatie"].strip() for s in lijst if s["locatie"].strip())
        inhoud = {
            "project": {"id": str(p["id"]), "naam": p["naam"], "opdrachtgever": p["onaam"], "info": p["info"] or {}},
            "dienst": {"id": str(d["id"]), "naam": d["naam"], "geopend": _iso(d["geopend"]), "gesloten": _iso(d["gesloten"])} if d else None,
            "situaties": lijst,
            "plekken": [{"locatie": k, "aantal": v} for k, v in plekken.most_common() if v >= 2],
        }
        con.execute(
            "insert into sak.overdracht (id, nummer, project_id, door, doel, toelichting, aan_naam, aan_functie, aan_soort,"
            " organisatie, hoe, melding_ids, inhoud) values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (body.id, nr, pid, g["id"], body.doel, body.toelichting.strip(), naam, aan["functie"], body.aanSoort,
             aan["organisatie"], body.hoe, [uuid.UUID(s["id"]) for s in lijst], json.dumps(inhoud)))
        tekst = naam + (f" ({', '.join(x for x in (aan['functie'], aan['organisatie']) if x)})" if aan["functie"] or aan["organisatie"] else "")
        for s in lijst:
            _log(con, uuid.UUID(s["id"]), g, "overgedragen", aan=tekst, notitie=body.doel, uitdraai=str(body.id),
                 nummer=f"OV-{nr:04d}", hoe=body.hoe)
            con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (s["id"],))
        _audit(con, g["id"], "onveilig.overgedragen", _ip(request), project=str(pid), overdracht=str(body.id),
               aan=tekst, soort=body.aanSoort, doel=body.doel, meldingen=len(lijst))
        r = con.execute(f"{VELDEN} where o.id = %s", (body.id,)).fetchone()
    return {**_kort(r), "inhoud": r["inhoud"]}


@router.get("/api/sak/onveilig/overdrachten/{oid}")
def uitdraai(oid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = con.execute(f"{VELDEN} where o.id = %s", (oid,)).fetchone()
        if not r:
            raise HTTPException(404, {"fout": "Deze overdracht bestaat niet."})
        u = vingerafdruk.stempel({**_kort(r), "inhoud": r["inhoud"]}, "overdracht onveilige situaties")
        _audit(con, g["id"], "onveilig.uitdraai_bekeken", _ip(request), overdracht=str(oid), sha256=u["vingerafdruk"]["sha256"])
    return u


class Ontvangen(BaseModel):
    notitie: str = Field(default="", max_length=500)


@router.post("/api/sak/onveilig/overdrachten/{oid}/ontvangen")
def ontvangen(oid: uuid.UUID, body: Ontvangen, request: Request, g: dict = Depends(sak_gebruiker)):
    """De ontvanger heeft getekend of bevestigd. Eén keer; daarna staat het vast."""
    with pool().connection() as con:
        r = con.execute("select ontvangen from sak.overdracht where id = %s for update", (oid,)).fetchone()
        if not r:
            raise HTTPException(404, {"fout": "Deze overdracht bestaat niet."})
        if r["ontvangen"]:
            raise HTTPException(409, {"fout": "De ontvangst is al vastgelegd."})
        con.execute("update sak.overdracht set ontvangen = now(), ontvangen_door = %s, ontvangen_notitie = %s where id = %s",
                    (g["id"], body.notitie.strip(), oid))
        _audit(con, g["id"], "onveilig.ontvangen", _ip(request), overdracht=str(oid))
        r = con.execute(f"{VELDEN} where o.id = %s", (oid,)).fetchone()
    return {**_kort(r), "inhoud": r["inhoud"]}
