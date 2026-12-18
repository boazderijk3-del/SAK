"""Meldkamer: meldingen bekijken, in behandeling nemen, afhandelen.

Elke handeling staat op naam van de ingelogde gebruiker, in het logboek van de
melding (sak.melding_log). Dat vervangt de operatorkeuze uit het prototype
(acceptatietest M1): met eigen accounts weten we al wie het is.
"""
import asyncio
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import opslag
from .auth import huidige_gebruiker
from . import omroep
from .db import pool

router = APIRouter(prefix="/api/sak")


def sak_gebruiker(request: Request, sak_sessie: str | None = Cookie(default=None)) -> dict:
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    rol = sak_rol(g)
    if rol not in MELDKAMER:
        # Teamleider of hoofd beveiliging als meldkamer (veld.py): alleen de witte
        # lijst, alleen de eigen evenementen.
        from . import veld
        mag = veld.projecten(g["id"])
        if mag:
            g["routeProjecten"] = veld.toegang(request, mag)
            rollen = set(mag.values())
            g["sakRol"] = ("hoofd beveiliging" if "hoofd" in rollen else "teamleider" if "teamleider" in rollen
                           else "service")
            g["veldProjecten"] = mag
            return g
    if not rol:
        raise HTTPException(403, {"fout": "Je hebt geen rol in SAK."})
    # Personeel gebruikt /api/mobiel en ziet nooit contactgegevens van een melder (08-…).
    if rol == "personeel":
        raise HTTPException(403, {"fout": "De meldkamer is niet voor personeelsaccounts."})
    if rol not in MELDKAMER:
        raise HTTPException(403, {"fout": "Je rol geeft geen toegang tot de meldkamer."})
    g["sakRol"] = rol
    # Elke centralist en beheerder zit in één ruimte (ruimte.py): de witte lijst
    # daar zegt per route hoe de ruimte te vinden is, en weigert de rest.
    from . import ruimte
    ruimte.zet(request, g)
    return g


# Rollen op het account (auth.gebruiker.rollen->sak). De centralist is de
# waarheid en overrulet alles in de aansturing; de beheerder kan daarnaast
# centralisten en beheerders aanmaken.
MELDKAMER = ("beheerder", "centralist")


def sak_rol(g: dict) -> str | None:
    if g.get("superadmin"):
        return "beheerder"   # de superadmin is beheerder, plus de ruimtes (ruimte.py)
    rol = ((g.get("rollen") or {}).get("sak") or "").lower() or None
    # "meldkamer" is de rol van vóór beheer (de migratie maakte er beheerder van);
    # komt hij toch nog voor, dan is het een centralist.
    return "centralist" if rol == "meldkamer" else rol


@router.get("/projecten")
def projecten(g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        rijen = con.execute(
            "select o.id as oid, o.naam as onaam, p.id as pid, p.naam as pnaam, p.slug as pslug, o.slug as oslug"
            " from ssot.opdrachtgever o join ssot.project p on p.opdrachtgever_id = o.id"
            " where p.status = 'Actief' order by o.naam, p.naam").fetchall()
    uit: dict = {}
    mag = g.get("routeProjecten")
    for r in rijen:
        if mag is not None and r["pid"] not in mag:
            continue
        o = uit.setdefault(str(r["oid"]), {"id": str(r["oid"]), "naam": r["onaam"], "projecten": []})
        o["projecten"].append({"id": str(r["pid"]), "naam": r["pnaam"], "pad": f"/{r['oslug']}/{r['pslug']}"})
    # In welke ruimte je zit (ruimte.py): de schermen tonen er Systeem en de noodtoegang mee.
    ruimte = None if g.get("ruimte") is None else {
        "naam": g["ruimteNaam"], "hoofd": g["hoofdruimte"], "superadmin": bool(g.get("superadmin")),
        "systeem": bool(g.get("superadmin") or (g["hoofdruimte"] and g["sakRol"] == "beheerder")),
        "noodtoegang": g.get("noodtoegang")}
    return {"opdrachtgevers": list(uit.values()), "ruimte": ruimte}


LIJST_VELDEN = """
  m.id, m.nummer, m.tijd, m.voorval_tijd, m.bron, m.soort, m.plaats, m.geo_lat, m.geo_lng,
  m.type, m.prioriteit, m.locatie, m.tekst, m.status, m.contact, m.project_id,
  m.in_behandeling, m.opgelost, m.afgewezen, m.verifieerbaar, m.bevestigd, cardinality(m.foto_ids) as fotos,
  m.afloop, m.door, m.categorie, m.kanaal, m.hoort_bij, m.standaardtaak_id, g.naam as door_naam,
  (select c->>'naam' from sak.instelling i, jsonb_array_elements(i.categorieen) c
    where i.opdrachtgever_id = m.opdrachtgever_id and c->>'sleutel' = m.categorie limit 1) as categorie_naam,
  (select h.nummer from sak.melding h where h.id = m.hoort_bij) as hoort_bij_nummer,
  (select count(*) from sak.melding k where k.hoort_bij = m.id) as erbij,
  (select count(*) from sak.gesprek_bericht gb join sak.gesprek gs on gs.id = gb.gesprek_id
    where gs.melding_id = m.id and gb.richting = 'in' and gb.tijd > coalesce(gs.gelezen_tot, '-infinity'::timestamptz)) as ongelezen,
  (select to_jsonb(hp) from sak.hulp_positie hp where hp.melding_id = m.id) as positie,
  (select vi.aan from sak.verdieping_instelling vi where vi.project_id = m.project_id) as verdieping_aan,
  now() as nu
"""


def _rij(r: dict) -> dict:
    c = r["contact"] or {"anon": True}
    return {
        "id": str(r["id"]), "nummer": f"M-{r['nummer']:04d}", "tijd": r["tijd"].isoformat(),
        "voorvalTijd": r["voorval_tijd"].isoformat(), "bron": r["bron"], "soort": r["soort"],
        "plaats": r["plaats"],
        "geo": {"lat": r["geo_lat"], "lng": r["geo_lng"]} if r["geo_lat"] is not None else None,
        "type": r["type"], "prioriteit": r["prioriteit"], "locatie": r["locatie"], "tekst": r["tekst"],
        "status": r["status"], "projectId": str(r["project_id"]), "fotos": r["fotos"],
        # Soort en kanaal (audit punt 4).
        "categorie": r.get("categorie"),
        "categorieNaam": r.get("categorie_naam") or _soortnaam(r.get("categorie")),
        "kanaal": r.get("kanaal"), "kanaalNaam": _kanaalnaam(r.get("kanaal")),
        # Samenvoegen (audit punt 3): hoe vaak dit gemeld is (zichzelf + wat erbij hoort), en waar hij bij hoort.
        "aantal": 1 + (r.get("erbij") or 0),
        "hoortBij": {"id": str(r["hoort_bij"]), "nummer": f"M-{r['hoort_bij_nummer']:04d}"} if r.get("hoort_bij") else None,
        "door": r["door_naam"], "doorId": str(r["door"]) if r.get("door") else None,
        # Uit een standaardtaak (standaardtaken.py): herkomst, regel 3.
        "standaardtaakId": str(r["standaardtaak_id"]) if r.get("standaardtaak_id") else None,
        # Het telefoonnummer staat in de lijst niet: alleen in het detail.
        "melder": None if c.get("anon") else c.get("naam") or "onbekend",
        "inBehandeling": r["in_behandeling"], "opgelost": r["opgelost"], "afgewezen": r["afgewezen"],
        "verifieerbaar": r["verifieerbaar"], "bevestigd": r["bevestigd"],
        "afloop": r.get("afloop"), "afloopNaam": _afloop_naam(r.get("afloop")),
        # Berichten van de melder die de meldkamer nog niet las (gesprek.py).
        "ongelezen": r.get("ongelezen", 0),
        # Verdieping bij een hulpknop (verdieping.py).
        "positie": _positie(r),
    }


def _positie(r: dict) -> dict | None:
    from .verdieping import positie_uit
    if r.get("positie"):
        return positie_uit(r["positie"])
    # Staat het aan en is het een hulpknop, dan is "niets" ook een antwoord (regel 1 en 2).
    if not r.get("verdieping_aan") or not (r.get("soort") or "").startswith("hulp-") or r.get("bron") != "medewerker":
        return None
    wacht = r.get("nu") is not None and (r["nu"] - r["tijd"]).total_seconds() < 30
    return {"verdieping": None, "of": None, "tekst": "Verdieping: wacht op meting" if wacht else "Verdieping onbekend",
            "naam": "onbekend", "uitleg": "" if wacht else "Geen meting ontvangen: telefoon zonder de app, of geen bereik",
            "gemeten": None, "herkomst": {}}


def _soortnaam(k):
    from .soorten import naam
    return naam([], k)


def _kanaalnaam(k):
    from .soorten import KANALEN
    return KANALEN.get(k) if k else None


def _afloop_naam(k):
    from .afloop import naam
    return naam(k)


@router.get("/afloop")
def afloop_keuzes(g: dict = Depends(sak_gebruiker)):
    from .afloop import lijst
    return {"afloop": lijst()}


@router.get("/meldingen")
def meldingen(project: uuid.UUID | None = None, opdrachtgever: uuid.UUID | None = None,
              g: dict = Depends(sak_gebruiker)):
    waar, args = [], []
    if project:
        waar.append("m.project_id = %s"); args.append(project)
    if opdrachtgever:
        waar.append("m.opdrachtgever_id = %s"); args.append(opdrachtgever)
    if g.get("routeProjecten") is not None:   # de eigen ruimte (ruimte.py)
        waar.append("m.project_id = any(%s)"); args.append(list(g["routeProjecten"]))
    sql = (f"select {LIJST_VELDEN} from sak.melding m left join auth.gebruiker g on g.id = m.door"
           + (" where " + " and ".join(waar) if waar else "")
           + " order by m.tijd desc limit 500")
    with pool().connection() as con:
        return {"meldingen": [_rij(r) for r in con.execute(sql, args).fetchall()]}


def _detail(con, mid: uuid.UUID) -> dict:
    r = con.execute(f"select {LIJST_VELDEN}, m.foto_ids from sak.melding m"
                    " left join auth.gebruiker g on g.id = m.door where m.id = %s", (mid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
    d = _rij(r)
    d["contact"] = r["contact"]
    d["fotoIds"] = [str(f) for f in r["foto_ids"]]
    d["logboek"] = [
        {"tijd": l["tijd"].isoformat(), "actie": l["actie"], "door": l["naam"], "details": l["details"]}
        for l in con.execute("select l.tijd, l.actie, l.details, g.naam from sak.melding_log l"
                             " left join auth.gebruiker g on g.id = l.door"
                             " where l.melding_id = %s order by l.tijd, l.id", (mid,)).fetchall()]
    from .opdrachten import opdrachten_bij   # hier: opdrachten importeert meldkamer
    d["opdrachten"] = opdrachten_bij(con, mid)
    from .verslag import verslagen_bij
    d["verslagen"] = verslagen_bij(con, mid)
    from .gesprek import bij_melding
    d["gesprekken"] = bij_melding(con, mid)
    from .whatsapp_taken import taken_bij
    d["whatsappTaken"] = taken_bij(con, mid)
    inc = con.execute("select i.id, i.jaar, i.nummer, i.titel from sak.incident_melding im"
                      " join sak.incident i on i.id = im.incident_id where im.melding_id = %s", (mid,)).fetchone()
    d["incident"] = ({"id": str(inc["id"]), "nummer": f"INC-{inc['jaar']}-{inc['nummer']:04d}", "titel": inc["titel"]}
                     if inc else None)
    # Wat erbij is gevoegd (dubbel gemeld): eigen meldingen met eigen id, tekst en melder.
    d["erbij"] = [_rij(x) for x in con.execute(
        f"select {LIJST_VELDEN} from sak.melding m left join auth.gebruiker g on g.id = m.door"
        " where m.hoort_bij = %s order by m.tijd", (mid,)).fetchall()]
    # Een melding van een meldpagina kan een AI-voorstel hebben (ai_voorstel.py, 18-12-2026).
    if r["bron"] == "publiek":
        from .ai_voorstel import bij_melding as ai_bij_melding
        d["ai"] = ai_bij_melding(con, mid, r["project_id"])
    d["serverTijd"] = con.execute("select now() as t").fetchone()["t"].isoformat()
    return d


@router.get("/meldingen/{mid}")
def melding(mid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return _detail(con, mid)


def _log(con, mid, g, actie, **details):
    # Tikte iemand dit op de telefoon en wachtte het (slecht bereik), dan staat
    # de tiktijd erbij; de logtijd zelf blijft de ontvangst (getikt.py).
    from .getikt import getikt, wachtte
    if wachtte() and "getikt" not in details:
        details["getikt"] = getikt().isoformat()
    con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, %s, %s)",
                (mid, g["id"], actie, json.dumps(details)))


def _open(con, mid) -> dict:
    # for update: twee centralisten die tegelijk drukken, krijgen niet allebei gelijk.
    r = con.execute("select status, in_behandeling from sak.melding where id = %s for update", (mid,)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
    return r


def _bezet(r):
    con_fout = {"fout": f"Deze melding is al {r['status'].lower()}."}
    raise HTTPException(409, con_fout)


def _wie(g):
    return {"id": str(g["id"]), "naam": g["naam"], "tijd": None}


@router.post("/meldingen/{mid}/behandelen")
def behandelen(mid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = _open(con, mid)
        if r["status"] != "Nieuw":
            if r["in_behandeling"]:
                raise HTTPException(409, {"fout": f"Al in behandeling bij {r['in_behandeling']['naam']}."})
            _bezet(r)
        con.execute("update sak.melding set status = 'In behandeling',"
                    " in_behandeling = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())"
                    " where id = %s", (str(g["id"]), g["naam"], mid))
        _log(con, mid, g, "in_behandeling")
        return _detail(con, mid)


class Oplossen(BaseModel):
    notitie: str = Field(default="", max_length=2000)
    afloop: str | None = None     # afloop.AFLOOP


@router.post("/meldingen/{mid}/oplossen")
def oplossen(mid: uuid.UUID, body: Oplossen, g: dict = Depends(sak_gebruiker)):
    from .afloop import AFLOOP
    notitie = body.notitie.strip()
    if body.afloop is not None and body.afloop not in AFLOOP:
        raise HTTPException(422, {"fout": "Kies hoe het afliep."})
    # Boaz: er is niet altijd iets extra's gedaan, dus afsluiten mag zonder
    # toelichting en zonder afloop. Dan blijft de notitie leeg (niets verzonnen);
    # informatie kan daarna nog als notitie bij, of de melding gaat weer open.
    if not notitie and body.afloop:
        notitie = AFLOOP[body.afloop]
    with pool().connection() as con:
        r = _open(con, mid)
        if r["status"] not in ("Nieuw", "In behandeling"):
            _bezet(r)
        # Oplossen zonder eerst aannemen: dan is het ook meteen aangenomen,
        # zoals in het prototype. Het logboek laat zien dat het in één keer ging.
        con.execute("update sak.melding set status = 'Opgelost', afloop = %s,"
                    " in_behandeling = coalesce(in_behandeling, jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())),"
                    " opgelost = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'notitie', %s::text)"
                    " where id = %s", (body.afloop, str(g["id"]), g["naam"], str(g["id"]), g["naam"], notitie, mid))
        _log(con, mid, g, "opgelost", notitie=notitie, **({"afloop": body.afloop} if body.afloop else {}))
        return _detail(con, mid)


class Heropenen(BaseModel):
    reden: str = Field(default="", max_length=500)


@router.post("/meldingen/{mid}/heropenen")
def heropenen(mid: uuid.UUID, body: Heropenen, g: dict = Depends(sak_gebruiker)):
    """Een opgeloste melding weer openzetten, bv. als een medewerker hem te snel
    afsloot. Centralist is waarheid. Wat er eerder stond, blijft in het logboek."""
    reden = body.reden.strip()    # mag leeg: het logboek toont wie en wanneer
    with pool().connection() as con:
        r = _open(con, mid)
        if r["status"] != "Opgelost":
            raise HTTPException(409, {"fout": "Alleen een opgeloste melding kan weer open."})
        con.execute("update sak.melding set status = 'In behandeling', opgelost = null, afloop = null,"
                    " in_behandeling = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())"
                    " where id = %s", (str(g["id"]), g["naam"], mid))
        _log(con, mid, g, "heropend", reden=reden)
        return _detail(con, mid)


class Afwijzen(BaseModel):
    # "vals": een valse melding of grap (Boaz 18-12-2026). Telt als waarschuwing bij het
    # nummer en als voorbeeld voor het AI-voorstel (ai_voorstel.py, ai_leren.py).
    reden: Literal["geen", "vals"] = "geen"


@router.post("/meldingen/{mid}/afwijzen")
def afwijzen(mid: uuid.UUID, body: Afwijzen | None = None, g: dict = Depends(sak_gebruiker)):
    reden = (body or Afwijzen()).reden
    with pool().connection() as con:
        r = _open(con, mid)
        if r["status"] not in ("Nieuw", "In behandeling"):
            _bezet(r)
        bron = con.execute("select bron from sak.melding where id = %s", (mid,)).fetchone()["bron"]
        if bron not in ("publiek", "whatsapp"):
            raise HTTPException(409, {"fout": "Alleen een publieke melding kan worden afgewezen."})
        con.execute("update sak.melding set status = 'Afgewezen',"
                    " afgewezen = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'reden', %s::text)"
                    " where id = %s", (str(g["id"]), g["naam"], reden, mid))
        _log(con, mid, g, "afgewezen", **({"reden": "vals"} if reden == "vals" else {}))
        return _detail(con, mid)


@router.post("/meldingen/{mid}/bevestigen")
def bevestigen(mid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """Niveau 3 op de meldkaart: iemand van ons heeft het gecheckt en het klopt.
    Alleen voor publieke meldingen die niet zijn afgewezen."""
    with pool().connection() as con:
        r = con.execute("select bron, status, bevestigd from sak.melding where id = %s for update", (mid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        if r["bron"] != "publiek":
            raise HTTPException(409, {"fout": "Alleen een publieke melding kan worden bevestigd."})
        if r["status"] == "Afgewezen":
            raise HTTPException(409, {"fout": "Een afgewezen melding kan niet worden bevestigd."})
        if r["bevestigd"] is None:
            con.execute("update sak.melding set bevestigd = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())"
                        " where id = %s", (str(g["id"]), g["naam"], mid))
            _log(con, mid, g, "bevestigd")
        return _detail(con, mid)


class Notitie(BaseModel):
    tekst: str = Field(min_length=1, max_length=2000)
    # Herkomst: langs welke weg kwam deze informatie binnen (verslag.VIA).
    via: str = Field(default="", max_length=40)


@router.post("/meldingen/{mid}/notities")
def notitie(mid: uuid.UUID, body: Notitie, g: dict = Depends(sak_gebruiker)):
    """Extra informatie bij een melding. Alleen toevoegen, nooit wijzigen: het
    logboek is append-only, dus een correctie is een nieuwe notitie."""
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst iets op."})
    from .verslag import VIA
    if body.via not in VIA:
        raise HTTPException(422, {"fout": "Kies hoe deze informatie binnenkwam."})
    with pool().connection() as con:
        _open(con, mid)
        _log(con, mid, g, "notitie", tekst=tekst, via=body.via)
        # Ook een seintje voor andere schermen (tweede monitor, andere centralist).
        con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(mid),))
        return _detail(con, mid)


@router.get("/meldingen/{mid}/fotos/{fid}")
def foto(mid: uuid.UUID, fid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        hoort = con.execute("select 1 from sak.melding where id = %s and %s = any(foto_ids)", (mid, fid)).fetchone()
        r = opslag.haal(con, fid, alleen_publiek=False) if hoort else None
        if r is not None:
            # Herkomst: wie heeft deze foto bekeken, en wanneer.
            from .auth import _audit, _ip
            _audit(con, g["id"], "melding.foto_bekeken", _ip(request), melding=str(mid), foto=str(fid))
    if r is None:
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(r[1], media_type=r[0], headers={"Cache-Control": "private, max-age=3600"})


# ---------------------------------------------------------------- soort (audit punt 4)

class Soort(BaseModel):
    categorie: str = Field(min_length=1, max_length=60)


@router.post("/meldingen/{mid}/soort")
def soort_zetten(mid: uuid.UUID, body: Soort, g: dict = Depends(sak_gebruiker)):
    """Elke melding heeft een soort. Een WhatsApp-melding of een verkeerd gekozen knop
    zet de centralist hier goed; het logboek houdt bij wat het was."""
    from .soorten import lijst, type_van
    with pool().connection() as con:
        r = con.execute("select m.categorie, m.type, coalesce(i.categorieen, '[]'::jsonb) as categorieen from sak.melding m"
                        " left join sak.instelling i on i.opdrachtgever_id = m.opdrachtgever_id"
                        " where m.id = %s for update of m", (mid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        if body.categorie not in {s["sleutel"] for s in lijst(r["categorieen"])}:
            raise HTTPException(422, {"fout": "Onbekende soort voor deze opdrachtgever."})
        if body.categorie != r["categorie"]:
            # Het type gaat mee: een WhatsApp-melding die de centralist een onveilige situatie
            # noemt, staat daarna ook op de lijst onveilige situaties (Boaz 15-12-2026).
            t = type_van(r["categorieen"], body.categorie)
            nieuw_type = t[0] if t else r["type"]
            con.execute("update sak.melding set categorie = %s, type = %s where id = %s", (body.categorie, nieuw_type, mid))
            extra = {"type_van": r["type"], "type_naar": nieuw_type} if nieuw_type != r["type"] else {}
            _log(con, mid, g, "soort", van=r["categorie"], naar=body.categorie, **extra)
        return _detail(con, mid)


@router.get("/meldingen/{mid}/soorten")
def soorten_keuze(mid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    from .soorten import lijst
    with pool().connection() as con:
        r = con.execute("select coalesce(i.categorieen, '[]'::jsonb) as categorieen from sak.melding m"
                        " left join sak.instelling i on i.opdrachtgever_id = m.opdrachtgever_id where m.id = %s", (mid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        return {"soorten": lijst(r["categorieen"])}


# ---------------------------------------------------------------- samenvoegen (audit punt 3)
# Zoals een meldkamersysteem (CAD) een tweede beller aan een lopend incident
# koppelt: de melding blijft bestaan met eigen id, tijd, melder en foto's, maar
# hoort bij de eerste. De eerste telt hoe vaak het gemeld is; de cijfers tellen
# de rest niet. Ongedaan maken kan: Losmaken.

PRIO = ("P1", "P2", "P3")
OPEN = ("Nieuw", "In behandeling")


class Samenvoegen(BaseModel):
    bij: uuid.UUID


@router.post("/meldingen/{mid}/samenvoegen")
def samenvoegen(mid: uuid.UUID, body: Samenvoegen, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        rijen = {r["id"]: r for r in con.execute(
            "select id, nummer, project_id, status, prioriteit, hoort_bij from sak.melding where id = any(%s)"
            " order by id for update", ([mid, body.bij],)).fetchall()}
        m, bij = rijen.get(mid), rijen.get(body.bij)
        if m is None or bij is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        if mid == body.bij:
            raise HTTPException(422, {"fout": "Een melding kan niet bij zichzelf horen."})
        if m["project_id"] != bij["project_id"]:
            raise HTTPException(422, {"fout": "Alleen meldingen van hetzelfde evenement horen bij elkaar."})
        if m["hoort_bij"]:
            raise HTTPException(409, {"fout": "Deze melding hoort al bij een andere."})
        if bij["hoort_bij"]:
            raise HTTPException(409, {"fout": "Die melding hoort zelf al bij een andere: voeg hem daar bij."})
        if m["status"] not in OPEN or bij["status"] not in OPEN:
            raise HTTPException(409, {"fout": "Alleen open meldingen kun je samenvoegen."})
        # Wat al bij deze melding hoorde, gaat mee naar de nieuwe.
        meegaand = con.execute("update sak.melding set hoort_bij = %s where hoort_bij = %s returning id",
                               (body.bij, mid)).fetchall()
        con.execute("update sak.melding set status = 'Samengevoegd', hoort_bij = %s where id = %s", (body.bij, mid))
        nummer = lambda r: f"M-{r['nummer']:04d}"
        _log(con, mid, g, "samengevoegd", bij=str(body.bij), nummer=nummer(bij), was=m["status"])
        _log(con, body.bij, g, "erbij", melding=str(mid), nummer=nummer(m), mee=len(meegaand))
        for x in meegaand:
            _log(con, x["id"], g, "samengevoegd", bij=str(body.bij), nummer=nummer(bij), via=nummer(m))
        # De hoogste prioriteit wint, zoals bij een tweede beller met erger nieuws.
        if PRIO.index(m["prioriteit"]) < PRIO.index(bij["prioriteit"]):
            con.execute("update sak.melding set prioriteit = %s where id = %s", (m["prioriteit"], body.bij))
            _log(con, body.bij, g, "prioriteit", van=bij["prioriteit"], naar=m["prioriteit"], door_melding=nummer(m))
        return _detail(con, body.bij)


@router.post("/meldingen/{mid}/losmaken")
def losmaken(mid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = con.execute("select m.hoort_bij, m.in_behandeling, h.nummer from sak.melding m"
                        " left join sak.melding h on h.id = m.hoort_bij where m.id = %s for update of m", (mid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        if r["hoort_bij"] is None:
            raise HTTPException(409, {"fout": "Deze melding hoort nergens bij."})
        terug = "In behandeling" if r["in_behandeling"] else "Nieuw"
        con.execute("update sak.melding set status = %s, hoort_bij = null where id = %s", (terug, mid))
        eigen = con.execute("select nummer from sak.melding where id = %s", (mid,)).fetchone()["nummer"]
        _log(con, mid, g, "losgemaakt", van=f"M-{r['nummer']:04d}")
        _log(con, r["hoort_bij"], g, "eraf", melding=str(mid), nummer=f"M-{eigen:04d}")
        return _detail(con, mid)


@router.get("/meldingen/{mid}/dubbel")
def dubbel(mid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """Open meldingen die over hetzelfde kunnen gaan: zelfde evenement, binnen een uur.
    Eerst dezelfde plek, dan dezelfde soort, dan het dichtst in tijd. Een voorstel met
    de reden erbij, geen score: de centralist beslist."""
    with pool().connection() as con:
        m = con.execute("select project_id, tijd, locatie, categorie, type from sak.melding where id = %s", (mid,)).fetchone()
        if m is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        rijen = con.execute(
            f"select {LIJST_VELDEN} from sak.melding m left join auth.gebruiker g on g.id = m.door"
            " where m.project_id = %s and m.id <> %s and m.hoort_bij is null and m.status in ('Nieuw', 'In behandeling')"
            "   and m.type <> 'Taak' and m.soort <> 'hulp-sanitair' and abs(extract(epoch from m.tijd - %s)) <= 3600"
            " order by (lower(trim(m.locatie)) = lower(trim(%s::text)) and trim(%s::text) <> '') desc,"
            "   (m.categorie is not distinct from %s::text and %s::text is not null) desc, (m.type = %s) desc,"
            "   abs(extract(epoch from m.tijd - %s)) limit 6",
            (m["project_id"], mid, m["tijd"], m["locatie"], m["locatie"], m["categorie"], m["categorie"], m["type"], m["tijd"])).fetchall()
    uit = []
    for r in rijen:
        d = _rij(r)
        redenen = []
        if m["locatie"].strip() and r["locatie"].strip().lower() == m["locatie"].strip().lower():
            redenen.append("zelfde plek")
        if m["categorie"] and r["categorie"] == m["categorie"]:
            redenen.append("zelfde soort")
        elif r["type"] == m["type"]:
            redenen.append("zelfde type")
        verschil = round((r["tijd"] - m["tijd"]).total_seconds() / 60)
        redenen.append("zelfde minuut" if verschil == 0 else f"{abs(verschil)} min {'later' if verschil > 0 else 'eerder'}")
        uit.append({**d, "redenen": redenen})
    return {"kandidaten": uit}


HARTSLAG = 10  # seconden


@router.get("/stroom")
async def stroom(request: Request, g: dict = Depends(sak_gebruiker)):
    """Server-sent events: elke nieuwe of gewijzigde melding, plus een hartslag.

    De hartslag is er zodat het scherm een dode verbinding ZIET. Zonder kan
    een meldkamer een lege lijst tonen terwijl de verbinding al een uur weg is
    (architectuur.md §7)."""
    # Eén gedeelde luisteraar per proces (omroep.py), geen verbinding per scherm.
    voor_mij = None
    if g.get("routeProjecten") is not None:
        # Vanuit het veld: alleen seintjes van de eigen evenementen (veld.py).
        with pool().connection() as con:
            ogs = {str(r["opdrachtgever_id"]) for r in con.execute(
                "select opdrachtgever_id from ssot.project where id = any(%s)", (list(g["routeProjecten"]),)).fetchall()}
        projecten = {str(p) for p in g["routeProjecten"]}

        def voor_mij(kanaal, payload):
            try:
                d = json.loads(payload)
            except ValueError:
                return False
            if not isinstance(d, dict):
                return False
            if "project" in d:
                return str(d["project"]) in projecten
            if "opdrachtgever" in d:
                return str(d["opdrachtgever"]) in ogs
            return kanaal == "melding"   # alleen een id: het scherm haalt op wat het mag zien
    gebeurtenissen = lambda: omroep.stroom(request, ("melding", "bericht"), HARTSLAG, None, voor_mij)

    return StreamingResponse(gebeurtenissen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
