"""Verslag bij een opdracht, en de herkomst van alles bij een melding.

Boaz, 09-12-2026: "zodra er een melding wordt uitgezet naar een personeelslid,
is het de bedoeling dat zij direct kunnen opschrijven wat er is gebeurd, of
iemand slachtoffer of dader is, of dat er nog meer moet gebeuren. De foto's van
verwondingen moeten gelijk aan de melding kunnen worden toegevoegd." En één
knop voor "niets gebeurd / niets te zien, vervolg".

Herkomst (chain of custody): per melding een lijst van elk stuk informatie,
met wie, wanneer, langs welke weg, en voor foto's de vingerafdruk (sha256) en
wie hem bekeek. Het logboek draagt alleen ids; de tekst staat in het verslag.
"""
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .afloop import AFLOOP, naam, sluit_door_medewerker
from .auth import _audit, _ip
from .db import pool
from .incidenten import _bewaar
from .meldkamer import _detail, _log, sak_gebruiker
from .opdrachten import _eigen, _zet_status, mijn_opdrachten, personeel_gebruiker

router = APIRouter()

ROLLEN = ["slachtoffer", "dader", "getuige", "zorgvrager", "melder", "betrokkene"]


class Persoon(BaseModel):
    rol: Literal["slachtoffer", "dader", "getuige", "zorgvrager", "melder", "betrokkene"]
    naam: str = Field(default="", max_length=100)
    omschrijving: str = Field(default="", max_length=500)   # signalement, letsel


class Verslag(BaseModel):
    id: uuid.UUID
    tekst: str = Field(default="", max_length=4000)
    personen: list[Persoon] = Field(default_factory=list, max_length=12)
    vervolg: bool = False
    vervolgTekst: str = Field(default="", max_length=1000)
    fotos: list[str] = Field(default_factory=list, max_length=6)
    # Hoe het afliep (afloop.AFLOOP), en of de medewerker hiermee klaar is.
    afloop: str | None = None
    afronden: bool = False


def _opdracht_van_mij(con, oid, g) -> dict:
    _eigen(con, oid, g)   # 404 buiten de eigen projecten
    r = con.execute("select * from sak.opdracht where id = %s", (oid,)).fetchone()
    if g["id"] not in r["toegewezen"]:
        raise HTTPException(403, {"fout": "Deze opdracht is niet aan jou gegeven."})
    if r["status"] == "Ingetrokken":
        raise HTTPException(409, {"fout": "Deze opdracht is ingetrokken door de centralist."})
    return r


def _schrijf(con, o: dict, g: dict, body: Verslag, niets: bool) -> bool:
    """Geeft False als dit verslag er al was (opnieuw verstuurd vanuit de wachtrij)."""
    if con.execute("select 1 from sak.verslag where id = %s", (body.id,)).fetchone():
        return False
    fids = _bewaar(con, body.fotos)
    if fids:
        con.execute("update sak.media set door = %s where id = any(%s)", (g["id"], fids))
        # Ook bij de melding zelf: de meldkamer en het rapport tonen ze daar.
        con.execute("update sak.melding set foto_ids = foto_ids || %s::uuid[] where id = %s", (fids, o["melding_id"]))
    personen = [p.model_dump() for p in body.personen]
    con.execute("insert into sak.verslag (id, opdracht_id, melding_id, project_id, door, niets, tekst, personen,"
                " vervolg, vervolg_tekst, foto_ids, afloop) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (body.id, o["id"], o["melding_id"], o["project_id"], g["id"], niets, body.tekst.strip(),
                 json.dumps(personen), body.vervolg, body.vervolgTekst.strip(), fids, body.afloop))
    _log(con, o["melding_id"], g, "opdracht.verslag", opdracht=str(o["id"]), titel=o["titel"], verslag=str(body.id),
         niets=niets, vervolg=body.vervolg, fotos=len(fids), rollen=[p["rol"] for p in personen],
         **({"afloop": body.afloop} if body.afloop else {}))
    con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(o["melding_id"]),))
    return True


@router.post("/api/mobiel/opdrachten/{oid}/verslag")
def verslag(oid: uuid.UUID, body: Verslag, g: dict = Depends(personeel_gebruiker)):
    # Afronden met alleen een afloop is genoeg (stroomlijnen, 10-12-2026): de afloop
    # IS dan het verslag. Een verslag zonder afronden moet wel iets zeggen.
    if not (body.tekst.strip() or body.personen or body.fotos or body.vervolg or (body.afronden and body.afloop)):
        raise HTTPException(422, {"fout": "Schrijf op wat er gebeurde, of voeg een persoon of foto toe."})
    if body.vervolg and not body.vervolgTekst.strip():
        raise HTTPException(422, {"fout": "Schrijf op wat er nog moet gebeuren."})
    if body.afloop is not None and body.afloop not in AFLOOP:
        raise HTTPException(422, {"fout": "Kies hoe het afliep."})
    if body.afronden and body.afloop is None:
        raise HTTPException(422, {"fout": "Kies hoe het afliep, dan rond je af."})
    with pool().connection() as con:
        o = _opdracht_van_mij(con, oid, g)
        nieuw = _schrijf(con, o, g, body, niets=False)
        if nieuw and body.afronden:
            if o["status"] != "Afgerond":
                _zet_status(con, oid, "Afgerond", g, "app · verslag")
            if not body.vervolg:
                sluit_door_medewerker(con, o["melding_id"], g, body.afloop, body.tekst.strip())
    return mijn_opdrachten(g)


class Niets(BaseModel):
    id: uuid.UUID


NIETS = "Niets aan de hand / niets te zien. Vervolg."


@router.post("/api/mobiel/opdrachten/{oid}/niets")
def niets(oid: uuid.UUID, body: Niets, g: dict = Depends(personeel_gebruiker)):
    """Eén druk: niets gebeurd of niets te zien, en door met de dienst. Legt een
    verslag vast en zet de opdracht op Afgerond."""
    with pool().connection() as con:
        o = _opdracht_van_mij(con, oid, g)
        nieuw = _schrijf(con, o, g, Verslag(id=body.id, tekst=NIETS, afloop="niets"), niets=True)
        if nieuw and o["status"] != "Afgerond":
            _zet_status(con, oid, "Afgerond", g, "app · niets aan de hand")
        if nieuw:
            # Niets aan de hand: de melding is klaar, tenzij een ander er nog mee bezig is.
            sluit_door_medewerker(con, o["melding_id"], g, "niets", "")
    return mijn_opdrachten(g)


@router.get("/api/mobiel/afloop")
def afloop_keuzes(g: dict = Depends(personeel_gebruiker)):
    from .afloop import lijst
    return {"afloop": lijst()}


def verslagen_bij(con, mid) -> list[dict]:
    return [{"id": str(v["id"]), "opdrachtId": str(v["opdracht_id"]), "tijd": v["tijd"].isoformat(), "door": v["naam"],
             "niets": v["niets"], "tekst": v["tekst"], "personen": v["personen"], "vervolg": v["vervolg"],
             "vervolgTekst": v["vervolg_tekst"], "afloop": v["afloop"], "afloopNaam": naam(v["afloop"]), "fotoIds": [str(f) for f in v["foto_ids"]]}
            for v in con.execute("select v.*, g.naam from sak.verslag v join auth.gebruiker g on g.id = v.door"
                                 " where v.melding_id = %s order by v.tijd", (mid,)).fetchall()]


# ------------------------------------------------------------------ herkomst

VIA = ["Portofoon", "Telefoon", "Mondeling", "Eigen waarneming", "Camerabeelden", "Anders"]

KANAAL_LOG = {
    "notitie": None,   # uit details.via
    "opdracht.verslag": "App medewerker",
    "opdracht.status": None,
    "uitvraag.antwoord": "App medewerker (uitvraag)",
    "overgedragen": "Meldkamer",
}


def _bron(m: dict) -> tuple[str, str]:
    """Langs welke weg de melding zelf binnenkwam, en van wie."""
    c = m["contact"] or {}
    if m["bron"] == "publiek":
        wie = "anoniem" if c.get("anon", True) else f"{c.get('naam', '')} (met 06-nummer)"
        return "Meldpagina (publiek, via QR of link)", wie
    if (m["soort"] or "").startswith("hulp-"):
        return f"Hulpknop in de app ({m['soort'][5:]})", m["naam"] or "medewerker"
    if m.get("standaardtaak_id") and m.get("kanaal") == "app":
        return "Taak uitgezet door teamleider (app), uit de standaardtaken", m["naam"] or "teamleider"
    if m.get("standaardtaak_id"):
        return ("Standaardtaak, met de hand in de lijst gezet" if m["door"] else "Standaardtaak, vanzelf herhaald"), m["naam"] or "server"
    if m["type"] == "Taak":
        return "Taak uitgezet door teamleider (app)", m["naam"] or "teamleider"
    return "App medewerker", m["naam"] or "medewerker"


@router.get("/api/sak/meldingen/{mid}/herkomst")
def herkomst(mid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        m = con.execute("select m.*, g.naam from sak.melding m left join auth.gebruiker g on g.id = m.door"
                        " where m.id = %s", (mid,)).fetchone()
        if m is None:
            raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
        kanaal, wie = _bron(m)
        regels = [{"tijd": m["tijd"].isoformat(), "wat": f"Melding M-{m['nummer']:04d} binnengekomen",
                   "kanaal": kanaal, "door": wie}]
        if m["voorval_tijd"] and abs((m["voorval_tijd"] - m["tijd"]).total_seconds()) > 300:
            regels[0]["noot"] = f"Gebeurd volgens de melder: {m['voorval_tijd'].isoformat()}"
        for l in con.execute("select l.tijd, l.actie, l.details, g.naam from sak.melding_log l"
                             " left join auth.gebruiker g on g.id = l.door where l.melding_id = %s"
                             " and l.actie <> 'binnengekomen' order by l.tijd, l.id", (mid,)).fetchall():
            d = l["details"] or {}
            k = d.get("via") if l["actie"] in ("notitie", "opdracht.status") else KANAAL_LOG.get(l["actie"], "Meldkamer")
            regels.append({"tijd": l["tijd"].isoformat(), "wat": l["actie"], "kanaal": k or "Meldkamer",
                           "door": l["naam"] or "systeem", "details": d})
        fotos = []
        # Foto's bij de melding én bij de verslagen van medewerkers, met het origineel (audit 12).
        ids = list(m["foto_ids"]) + [f for v in con.execute("select foto_ids from sak.verslag where melding_id = %s",
                                                               (mid,)).fetchall() for f in v["foto_ids"]]
        for f in con.execute("select md.id, md.mime, md.aangemaakt, md.sha256, length(md.data) as grootte, g.naam,"
                             " md.opname, md.opname_bron, o.sha256 as o_sha256, length(o.data) as o_grootte, o.mime as o_mime"
                             " from sak.media md left join sak.media o on o.id = md.origineel_id"
                             " left join auth.gebruiker g on g.id = coalesce(md.door, o.door)"
                             " where md.id = any(%s) order by md.aangemaakt", (ids,)).fetchall():
            bekeken = con.execute("select a.tijd, g.naam from audit.log a left join auth.gebruiker g on g.id = a.gebruiker_id"
                                  " where a.actie = 'melding.foto_bekeken' and a.details->>'foto' = %s order by a.tijd",
                                  (str(f["id"]),)).fetchall()
            fotos.append({"id": str(f["id"]), "tijd": f["aangemaakt"].isoformat(), "mime": f["mime"],
                          "grootte": f["grootte"], "sha256": f["sha256"],
                          "origineel": {"sha256": f["o_sha256"], "grootte": f["o_grootte"], "mime": f["o_mime"]}
                          if f["o_sha256"] else None,
                          "opname": f["opname"].isoformat() if f["opname"] else None, "opnameBron": f["opname_bron"],
                          "door": f["naam"] or ("melder (meldpagina)" if m["bron"] == "publiek" else "onbekend"),
                          "bekeken": [{"tijd": b["tijd"].isoformat(), "door": b["naam"]} for b in bekeken]})
        from . import hashketen
        keten = hashketen.controleer(con, "melding", mid)   # audit 22
        _audit(con, g["id"], "melding.herkomst_bekeken", _ip(request), melding=str(mid))
    return {"regels": regels, "fotos": fotos, "via": VIA,
            "keten": {k: keten[k] for k in ("ok", "lengte", "kop", "fouten")}}
