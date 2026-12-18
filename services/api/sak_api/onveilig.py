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
from .opdrachten import personeel_gebruiker as personeel_gebruiker_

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


# Op de lijst staat elke onveilige situatie, langs welke weg hij ook binnenkwam (Boaz
# 15-12-2026): de meldpagina, WhatsApp, de app van het personeel, of geregistreerd door de
# meldkamer (porto, telefoon). Wat de centralist later een onveilige situatie noemt, ook
# (meldkamer.soort_zetten zet het type mee). Een tweede melding die bij een andere onveilige
# situatie is gevoegd, telt daar mee; hoort hij bij een melding van een andere soort, dan
# staat hij zelf op de lijst, anders zou hij stil verdwijnen.
OP_DE_LIJST = ("m.type = %s and (m.hoort_bij is null or exists (select 1 from sak.melding h"
               " where h.id = m.hoort_bij and h.type <> m.type))")


def _gezien_door(r) -> str:
    """Hoe het de beveiliging bereikte. Geen naam: dit gaat ook naar de organisatie."""
    from .soorten import KANALEN
    if r["bron"] == "publiek":
        return "Bezoeker (meldpagina)"
    if r["bron"] == "whatsapp" or r["kanaal"] == "whatsapp":
        return "Via WhatsApp"
    if r["kanaal"] == "app":
        return f"{r['werkplek'] or 'Personeel'} (app)"
    if r["kanaal"] in KANALEN:
        return f"Beveiliging ({KANALEN[r['kanaal']].lower()})"
    return "Beveiliging"


def situaties(con, pid, dienst=None) -> list[dict]:
    from . import werkplekken
    p = _project(con, pid)
    waar, args = ["m.project_id = %s", OP_DE_LIJST], [pid, ONVEILIG]
    if dienst:
        waar.append("m.tijd >= %s and (%s::timestamptz is null or m.tijd <= %s)")
        args += [dienst["geopend"], dienst["gesloten"], dienst["gesloten"]]
    rijen = con.execute(
        f"select m.id, m.nummer, m.tijd, m.locatie, m.tekst, m.status, m.bron, m.kanaal, m.opgelost, m.prioriteit,"
        f" pe.rol, (select count(*) from sak.melding k where k.hoort_bij = m.id) as erbij"
        f" from sak.melding m left join sak.personeel pe on pe.gebruiker_id = m.door and pe.project_id = m.project_id"
        f" where {' and '.join(waar)} order by m.tijd", args).fetchall()
    rijen = [{**r, "werkplek": (werkplekken.van_rol(r["rol"]) or {}).get("naam")} for r in rijen]
    ids = [r["id"] for r in rijen]
    over = con.execute(
        "select l.melding_id, l.tijd, l.details, g.naam as door from sak.melding_log l join auth.gebruiker g on g.id = l.door"
        " where l.melding_id = any(%s) and l.actie = 'overgedragen' order by l.tijd", (ids,)).fetchall() if ids else []
    # Hoe vaak deze plek als onveilig is gemeld: in dit evenement, en bij alle opdrachten van deze klant.
    plekken = con.execute(
        "select lower(trim(locatie)) as plek, count(*) filter (where project_id = %s) as hier, count(*) as totaal,"
        " count(distinct project_id) as evenementen from sak.melding m"
        f" where opdrachtgever_id = %s and {OP_DE_LIJST} and trim(locatie) <> '' group by 1",
        (pid, p["opdrachtgever_id"], ONVEILIG)).fetchall()
    plek = {r["plek"]: r for r in plekken}
    uit = []
    for r in rijen:
        pk = plek.get((r["locatie"] or "").strip().lower())
        opgelost = r["opgelost"] or {}
        uit.append({
            "id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "tijd": _iso(r["tijd"]),
            "locatie": r["locatie"] or "", "omschrijving": schoon(_zonder_kop(r["tekst"] or "")),
            "gezienDoor": _gezien_door(r),
            "status": r["status"], "prioriteit": r["prioriteit"], "vakerGemeld": r["erbij"],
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
            if oud["project_id"] != pid:
                raise HTTPException(409, {"fout": "Deze uitdraai hoort bij een ander evenement."})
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


# ---------------------------------------------------------------- de telefoon van het personeel
# Melden en afvinken (Boaz 15-12-2026; specs/SAK Mobiel "Onveilige situaties · afvinken").
# Wat het personeel ziet: plek, wat, foto's en hoe lang geleden. Geen melder, geen contact.

def _mag_onveilig(g) -> list:
    from . import werkplekken
    projecten = [p["project_id"] for p in g["plekken"] if werkplekken.mag(p, "onveilig")]
    if not projecten:
        raise HTTPException(403, {"fout": "Geef een onveilige situatie door aan de meldkamer of je teamleider."})
    return projecten


def _mag_melden(g) -> list:
    """Melden mag iedereen die in een project werkt, ook zonder rol en ook extern (Boaz
    17-12-2026: "alle beveiligers en personeel moeten onveilige situaties kunnen melden").
    De lijst zien en afvinken blijft bij het recht onveilig (werkplekken.py)."""
    return [p["project_id"] for p in g["plekken"]]


class NieuwOnveilig(BaseModel):
    id: uuid.UUID                         # van het toestel: twee keer versturen is één melding
    project: uuid.UUID | None = None
    locatie: str = Field(default="", max_length=200)
    tekst: str = Field(default="", max_length=2000)
    fotos: list[str] = Field(default_factory=list, max_length=4)


def _open_lijst(con, projecten) -> list[dict]:
    rijen = con.execute(
        "select m.id, m.nummer, m.tijd, m.locatie, m.tekst, m.foto_ids, m.status from sak.melding m"
        f" where m.project_id = any(%s) and {OP_DE_LIJST} and m.status in ('Nieuw', 'In behandeling')"
        " order by m.tijd desc limit 100", (projecten, ONVEILIG)).fetchall()
    return [{"id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "tijd": _iso(r["tijd"]), "locatie": r["locatie"] or "",
             "omschrijving": schoon(_zonder_kop(r["tekst"] or "")),
             "fotos": [f"/api/mobiel/onveilig/{r['id']}/fotos/{f}" for f in (r["foto_ids"] or [])]} for r in rijen]


def _zonder_kop(tekst: str) -> str:
    """"[Onveilige situatie] glas bij de bar" -> "glas bij de bar": de kop staat al boven de kaart."""
    return tekst[len(ONVEILIG) + 3:].strip() if tekst.startswith(f"[{ONVEILIG}]") else tekst


@router.get("/api/mobiel/onveilig")
def mobiel_lijst(g: dict = Depends(personeel_gebruiker_)):
    with pool().connection() as con:
        return {"situaties": _open_lijst(con, _mag_onveilig(g))}


@router.post("/api/mobiel/onveilig")
def mobiel_melden(body: NieuwOnveilig, g: dict = Depends(personeel_gebruiker_)):
    import base64
    import binascii
    from . import opslag, soorten, werkplekken
    projecten = _mag_melden(g)
    if not projecten:
        raise HTTPException(403, {"fout": "Je werkt nu niet in een project."})
    project = body.project or projecten[0]
    if project not in projecten:
        raise HTTPException(403, {"fout": "Je werkt niet in dit project."})
    tekst, plek = body.tekst.strip(), body.locatie.strip()
    if not (tekst or body.fotos):
        raise HTTPException(422, {"fout": "Schrijf op wat er onveilig is, of maak een foto."})
    if not plek:
        raise HTTPException(422, {"fout": "Waar is het? Vul de plek in."})
    with pool().connection() as con:
        al = con.execute("select 1 from sak.melding where id = %s", (body.id,)).fetchone()
        if not al:
            p = con.execute("select p.opdrachtgever_id, coalesce(i.categorieen, '[]'::jsonb) as categorieen from ssot.project p"
                            " left join sak.instelling i on i.opdrachtgever_id = p.opdrachtgever_id where p.id = %s",
                            (project,)).fetchone()
            try:
                fids = [opslag.bewaar(con, base64.b64decode(f.split(",", 1)[-1], validate=True), door=g["id"]) for f in body.fotos]
            except (binascii.Error, ValueError):
                raise HTTPException(422, {"fout": "Een foto kon niet worden gelezen."})
            cat = soorten.onveilig(p["categorieen"])
            nieuw = con.execute(
                "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
                " type, prioriteit, locatie, tekst, foto_ids, categorie, kanaal)"
                " values (%s, %s, %s, now(), 'medewerker', %s, 'club', %s, %s, %s, %s, %s, %s, %s, 'app')"
                " on conflict (id) do nothing returning id",
                (body.id, p["opdrachtgever_id"], project, cat["sleutel"], g["id"], ONVEILIG, cat.get("prioriteit") or "P2",
                 plek, f"[{ONVEILIG}] " + (tekst or "(alleen foto)"), fids, cat["sleutel"])).fetchone()
            if nieuw:
                _log(con, body.id, g, "binnengekomen", via="app")
                from . import push
                push.meldkamer_melding(con, body.id)
        r = con.execute("select nummer from sak.melding where id = %s", (body.id,)).fetchone()
        zien = [p["project_id"] for p in g["plekken"] if werkplekken.mag(p, "onveilig")]
        return {"nummer": f"M-{r['nummer']:04d}", "situaties": _open_lijst(con, zien) if zien else []}


class Afvinken(BaseModel):
    notitie: str = Field(default="", max_length=500)


@router.post("/api/mobiel/onveilig/{mid}/opgelost")
def mobiel_opgelost(mid: uuid.UUID, body: Afvinken, g: dict = Depends(personeel_gebruiker_)):
    """Afvinken op de telefoon. Twee keer tikken (slecht bereik) is één keer opgelost; heeft
    een ander hem al opgelost, dan zegt de app dat. De meldkamer kan hem heropenen."""
    projecten = _mag_onveilig(g)
    notitie = body.notitie.strip() or "Opgelost door het personeel (app)"
    with pool().connection() as con:
        r = con.execute(f"select m.status, m.opgelost from sak.melding m where m.id = %s and m.project_id = any(%s)"
                        f" and {OP_DE_LIJST} for update of m", (mid, projecten, ONVEILIG)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze onveilige situatie bestaat niet (meer)."})
        if r["status"] == "Opgelost":
            if (r["opgelost"] or {}).get("id") != str(g["id"]):
                raise HTTPException(409, {"fout": f"Al opgelost door {(r['opgelost'] or {}).get('naam') or 'een ander'}."})
        elif r["status"] not in ("Nieuw", "In behandeling"):
            raise HTTPException(409, {"fout": f"Deze melding is {r['status'].lower()}."})
        else:
            con.execute("update sak.melding set status = 'Opgelost',"
                        " in_behandeling = coalesce(in_behandeling, jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())),"
                        " opgelost = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'notitie', %s::text)"
                        " where id = %s", (str(g["id"]), g["naam"], str(g["id"]), g["naam"], notitie, mid))
            _log(con, mid, g, "opgelost", notitie=notitie, via="app")
        return {"situaties": _open_lijst(con, projecten)}


@router.get("/api/mobiel/onveilig/{mid}/fotos/{fid}")
def mobiel_foto(mid: uuid.UUID, fid: uuid.UUID, g: dict = Depends(personeel_gebruiker_)):
    from fastapi import Response
    from . import opslag
    with pool().connection() as con:
        hoort = con.execute(f"select 1 from sak.melding m where m.id = %s and %s = any(m.foto_ids) and m.project_id = any(%s)"
                            f" and {OP_DE_LIJST}", (mid, fid, _mag_onveilig(g), ONVEILIG)).fetchone()
        r = opslag.haal(con, fid, alleen_publiek=False) if hoort else None
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})
