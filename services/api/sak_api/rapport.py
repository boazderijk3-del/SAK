"""Beveiligingsrapport van een evenement (Boaz, 08-12-2026).

"Letterlijk alles": wie hoe laat inlogde en incheckte, wie wanneer van positie
wisselde, wie welk materiaal kreeg en inleverde, alle meldingen met wat ermee
gebeurde, door wie en hoe, foto's, notities, EHBO, onveilige situaties met het
moment van overdracht aan de organisatie, de telling, en de chat. En (Boaz,
15-12-2026) de WhatsApp-gesprekken en de chat met melders via de meldpagina,
woord voor woord, ook wat gesloten of uit de meldkamer verwijderd is.

Alles komt uit de bestaande append-only bronnen (melding_log, audit.log,
sak.incheck, sak.uitgifte, sak.bericht): het rapport leest, het verzint niets
(CLAUDE.md, regel 5). Het klantrapport (later) is dit zonder notities en
persoonsgegevens.

Alleen voor de meldkamer (beheerder, centralist). Elke keer dat het rapport
wordt opgevraagd, staat in audit.log.
"""
import csv
import io
import json
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .dashboard import _project
from . import vingerafdruk
from .db import pool
from .meldkamer import LIJST_VELDEN, _detail, _log, _open, _rij, sak_gebruiker

router = APIRouter()


def _iso(t):
    return t.isoformat() if t else None


def _is_medisch(m: dict) -> bool:
    return m["type"] == "Onwel" or m.get("categorie") == "ehbo" or m["soort"] == "hulp-ehbo"


def _meldingen(con, pid) -> list[dict]:
    rijen = con.execute(
        f"select {LIJST_VELDEN}, m.foto_ids from sak.melding m"
        " left join auth.gebruiker g on g.id = m.door"
        " where m.project_id = %s and m.soort <> 'hulp-sanitair' order by m.tijd", (pid,)).fetchall()
    uit = []
    for r in rijen:
        d = _detail(con, r["id"])   # contact, logboek, opdrachten, foto's
        d["categorie"] = r["categorie"]
        d["medisch"] = _is_medisch({**r, "categorie": r["categorie"]})
        over = [l for l in d["logboek"] if l["actie"] == "overgedragen"]
        d["overdracht"] = over[-1] if over else None
        d["notities"] = [l for l in d["logboek"] if l["actie"] == "notitie"]
        uit.append(d)
    return uit


def _namen(con, tabel, ids) -> dict[str, str]:
    ids = [i for i in ids if i]
    if not ids:
        return {}
    return {str(r["id"]): r["naam"] for r in con.execute(f"select id, naam from {tabel} where id::text = any(%s)", (ids,)).fetchall()}


def _personeel(con, pid) -> list[dict]:
    rijen = con.execute(
        "select p.gebruiker_id, g.naam, g.soort, p.rol, p.actief, p.aangemeld, g.ingetrokken,"
        " pos.naam as positie, gr.naam as groep from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
        " left join sak.positie pos on pos.id = p.positie_id left join sak.groep gr on gr.id = p.groep_id"
        # Wie klaarstond (klaarzetten.py) maar zich nooit aanmeldde, was er niet.
        " where p.project_id = %s and g.klaargezet is null order by g.naam", (pid,)).fetchall()
    ids = [r["gebruiker_id"] for r in rijen]
    scans = con.execute("select gebruiker_id, tijd, soort from sak.incheck where project_id = %s order by tijd", (pid,)).fetchall()
    # Plaatsingen (rol, positie, groep) uit audit.log: elke wissel met tijd en wie hem deed.
    plaats = con.execute(
        "select a.tijd, a.details, g.naam as door from audit.log a left join auth.gebruiker g on g.id = a.gebruiker_id"
        " where a.actie = 'beheer.plaatsing' and a.details->>'project' = %s order by a.tijd, a.id", (str(pid),)).fetchall()
    posnamen = _namen(con, "sak.positie", [x["details"].get("positie") for x in plaats])
    grnamen = _namen(con, "sak.groep", [x["details"].get("groep") for x in plaats])
    # Inloggen: vaste accounts (inloggen.gelukt) en projectaccounts (inchecken.gelukt).
    logins = con.execute(
        "select gebruiker_id, tijd, actie from audit.log where gebruiker_id = any(%s)"
        " and actie in ('inloggen.gelukt', 'inchecken.gelukt', 'uitloggen') order by tijd", (ids,)).fetchall() if ids else []
    intrek = con.execute(
        "select a.tijd, a.actie, a.details, g.naam as door from audit.log a left join auth.gebruiker g on g.id = a.gebruiker_id"
        " where a.actie in ('beheer.ingetrokken', 'beheer.hersteld') and a.details->>'project' = %s order by a.tijd",
        (str(pid),)).fetchall()
    from .shift import shifts_van
    shifts = shifts_van(con, pid)
    uit = []
    for r in rijen:
        gid = str(r["gebruiker_id"])
        wissels = [{"tijd": _iso(x["tijd"]), "door": x["door"], "rol": x["details"].get("rol"),
                    "positie": posnamen.get(x["details"].get("positie") or "", None),
                    "groep": grnamen.get(x["details"].get("groep") or "", None)}
                   for x in plaats if x["details"].get("wie") == gid]
        uit.append({
            "id": gid, "naam": r["naam"], "soort": r["soort"], "rol": r["rol"], "positie": r["positie"], "groep": r["groep"],
            "ingetrokken": r["ingetrokken"],
            "scans": [{"tijd": _iso(s["tijd"]), "soort": s["soort"]} for s in scans if s["gebruiker_id"] == r["gebruiker_id"]],
            "inloggen": [{"tijd": _iso(l["tijd"]), "actie": l["actie"]} for l in logins if l["gebruiker_id"] == r["gebruiker_id"]],
            "wissels": wissels,
            "intrekkingen": [{"tijd": _iso(x["tijd"]), "actie": x["actie"], "door": x["door"], "reden": x["details"].get("reden")}
                             for x in intrek if x["details"].get("wie") == gid],
            # Begin en einde van elke shift (alleen beveiligersrapport, nooit de klant).
            "shifts": [s for s in shifts if s["gebruikerId"] == gid],
        })
    return uit


def _materiaal(con, pid) -> list[dict]:
    rijen = con.execute(
        "select u.uitgegeven_op, u.ingenomen_op, u.staat_bij_inname, m.soort, m.code, g.naam as aan,"
        " ud.naam as uitgegeven_door, idr.naam as ingenomen_door, m.id as mid"
        " from sak.uitgifte u join sak.materiaal m on m.id = u.materiaal_id join auth.gebruiker g on g.id = u.gebruiker_id"
        " join auth.gebruiker ud on ud.id = u.uitgegeven_door left join auth.gebruiker idr on idr.id = u.ingenomen_door"
        " where u.project_id = %s order by u.uitgegeven_op", (pid,)).fetchall()
    defecten = con.execute(
        "select d.tijd, d.omschrijving, d.afhandeling, d.afgehandeld_op, m.soort, m.code, g.naam as door, me.nummer"
        " from sak.defect d join sak.materiaal m on m.id = d.materiaal_id join auth.gebruiker g on g.id = d.gemeld_door"
        " left join sak.melding me on me.id = d.melding_id"
        " where d.materiaal_id in (select materiaal_id from sak.uitgifte where project_id = %s)"
        "    or me.project_id = %s order by d.tijd", (pid, pid)).fetchall()
    return {
        "uitgiftes": [{"soort": r["soort"], "code": r["code"], "aan": r["aan"], "uitgegeven": _iso(r["uitgegeven_op"]),
                       "uitgegevenDoor": r["uitgegeven_door"], "ingenomen": _iso(r["ingenomen_op"]),
                       "ingenomenDoor": r["ingenomen_door"], "staatBijInname": r["staat_bij_inname"]} for r in rijen],
        "defecten": [{"tijd": _iso(r["tijd"]), "soort": r["soort"], "code": r["code"], "omschrijving": r["omschrijving"],
                      "door": r["door"], "melding": f"M-{r['nummer']:04d}" if r["nummer"] else None,
                      "afhandeling": r["afhandeling"], "afgehandeld": _iso(r["afgehandeld_op"])} for r in defecten],
    }


def _berichten(con, pid) -> list[dict]:
    from .berichten import VELDEN, _uit
    return [_uit(r) for r in con.execute(f"select {VELDEN} where b.project_id = %s order by b.tijd", (pid,)).fetchall()]


def _gesprekken(con, pid) -> list[dict]:
    """Elk gesprek van dit evenement met al zijn berichten. Ook gesloten en uit de
    meldkamer verwijderde gesprekken: het rapport is het verslag, niet de werklijst.
    Alleen de laatste cijfers van een nummer, zoals in de meldkamer."""
    from .gesprek import _berichten
    rijen = con.execute(
        "select gs.*, m.nummer, c.naam as contact, gb.naam as gesloten_naam, vb.naam as verwijderd_naam"
        " from sak.gesprek gs left join sak.melding m on m.id = gs.melding_id"
        " left join sak.whatsapp_contact c on c.id = gs.contact_id"
        " left join auth.gebruiker gb on gb.id = gs.gesloten_door left join auth.gebruiker vb on vb.id = gs.verwijderd_door"
        " where gs.project_id = %s order by gs.gemaakt, gs.id", (pid,)).fetchall()
    uit = []
    for r in rijen:
        berichten = [b for b in _berichten(con, r["id"])]
        if not berichten:
            continue        # een meldpagina-gesprek waarin niemand iets schreef
        uit.append({"id": str(r["id"]), "kanaal": r["kanaal"], "soort": r["soort"],
                    "meldingId": str(r["melding_id"]) if r["melding_id"] else None,
                    "melding": f"M-{r['nummer']:04d}" if r["nummer"] else None,
                    "naam": r["contact"] or r["naam"] or None, "personeel": r["contact"] is not None,
                    "telefoon": ("…" + r["telefoon"][-4:]) if r["telefoon"] else None,
                    "gemaakt": _iso(r["gemaakt"]), "gesloten": _iso(r["gesloten"]), "geslotenDoor": r["gesloten_naam"],
                    "bewaard": _iso(r["bewaard"]), "verwijderd": _iso(r["verwijderd"]), "verwijderdDoor": r["verwijderd_naam"],
                    "geanonimiseerd": _iso(r["geanonimiseerd"]), "berichten": berichten})
    return uit


def _sanitair(con, pid) -> list[dict]:
    rijen = con.execute(
        f"select {LIJST_VELDEN} from sak.melding m left join auth.gebruiker g on g.id = m.door"
        " where m.project_id = %s and m.soort = 'hulp-sanitair' order by m.tijd", (pid,)).fetchall()
    return [_rij(r) for r in rijen]


def _tellingen(con, pid) -> list[dict]:
    """Elke doorgegeven stand; binnen = de stand van het hele evenement op dat
    moment (alle tellers opgeteld), niet alleen die van deze teller."""
    from .dashboard import verloop
    rijen = con.execute(
        "select t.tijd, t.totaal_in, t.totaal_uit, t.ingang, g.naam from sak.telling t left join auth.gebruiker g on g.id = t.door"
        " where t.project_id = %s order by t.tijd, t.id", (pid,)).fetchall()
    return [{"tijd": _iso(r["tijd"]), "teller": r["ingang"], "in": r["totaal_in"], "uit": r["totaal_uit"],
             "binnen": r["binnen"], "door": r["naam"]} for r in verloop(rijen)]


def _gesprek_naam(gs) -> str:
    if gs["kanaal"] == "web":
        return f"Melder {gs['melding']}" if gs["melding"] else "Melder (meldpagina)"
    return " ".join(x for x in (gs["naam"] or "WhatsApp", gs["telefoon"]) if x)


def _tijdlijn(meldingen, personeel, materiaal, berichten, sanitair, tellingen, gesprekken=()) -> list[dict]:
    """Alles op één tijdlijn: wie deed wat, hoe laat."""
    t = []
    for m in meldingen:
        for l in m["logboek"]:
            t.append({"tijd": l["tijd"], "wie": l["door"] or ("Publiek" if l["actie"] == "binnengekomen" else "Systeem"),
                      "wat": f"{m['nummer']} {m['type']}: {l['actie']}", "details": l["details"]})
    for p in personeel:
        for s in p["scans"]:
            t.append({"tijd": s["tijd"], "wie": p["naam"], "wat": "Aangemeld via QR/dienstcode" if s["soort"] == "aangemeld" else "Ingecheckt", "details": {}})
        for l in p["inloggen"]:
            t.append({"tijd": l["tijd"], "wie": p["naam"], "wat": {"inloggen.gelukt": "Ingelogd", "inchecken.gelukt": "Ingelogd met pincode",
                                                                  "uitloggen": "Uitgelogd"}[l["actie"]], "details": {}})
        for w in p["wissels"]:
            t.append({"tijd": w["tijd"], "wie": w["door"], "wat": f"{p['naam']}: rol {w['rol'] or '-'}, positie {w['positie'] or '-'}, groep {w['groep'] or '-'}", "details": {}})
        for s in p.get("shifts", []):
            t.append({"tijd": s["begin"], "wie": p["naam"], "wat": "Begin shift" + {"inchecken": " (ingecheckt)", "meldkamer": " (door de meldkamer)"}.get(s["beginVia"], ""), "details": {}})
            if s["einde"]:
                t.append({"tijd": s["einde"], "wie": s["eindeDoor"] or p["naam"], "wat": f"Einde shift {p['naam']}", "details": {}})
        for x in p["intrekkingen"]:
            t.append({"tijd": x["tijd"], "wie": x["door"], "wat": f"{p['naam']} {'ingetrokken' if x['actie'] == 'beheer.ingetrokken' else 'hersteld'}",
                      "details": {"reden": x["reden"]} if x.get("reden") else {}})
    for u in materiaal["uitgiftes"]:
        t.append({"tijd": u["uitgegeven"], "wie": u["uitgegevenDoor"], "wat": f"{u['soort']} {u['code']} uitgegeven aan {u['aan']}", "details": {}})
        if u["ingenomen"]:
            t.append({"tijd": u["ingenomen"], "wie": u["ingenomenDoor"], "wat": f"{u['soort']} {u['code']} ingenomen van {u['aan']} ({u['staatBijInname']})", "details": {}})
    for b in berichten:
        t.append({"tijd": b["tijd"], "wie": b["van"], "wat": f"Bericht aan {b['aanNaam']}: {b['tekst']}", "details": {}})
    for gs in gesprekken:
        kanaal = "WhatsApp" if gs["kanaal"] == "whatsapp" else "Meldpagina"
        bij = f" ({gs['melding']})" if gs["melding"] else ""
        for b in gs["berichten"]:
            if b["richting"] == "in":
                t.append({"tijd": b["tijd"], "wie": _gesprek_naam(gs), "wat": f"{kanaal}{bij}: {b['tekst']}", "details": {}})
            else:
                t.append({"tijd": b["tijd"], "wie": "Automatisch" if b["automatisch"] else (b["door"] or "Meldkamer"),
                          "wat": f"{kanaal} aan {_gesprek_naam(gs)}{bij}: {b['tekst']}",
                          "details": {"status": b["status"]} if b["status"] == "mislukt" else {}})
    for s in sanitair:
        t.append({"tijd": s["tijd"], "wie": s["door"], "wat": f"Sanitair: {s['tekst']} ({s['status']})", "details": {}})
    for x in tellingen:
        t.append({"tijd": x["tijd"], "wie": x["door"], "wat": f"Telling{' ' + x['teller'] if x.get('teller') else ''}: in {x['in']}, uit {x['uit']}, binnen totaal {x['binnen']}", "details": {}})
    return sorted(t, key=lambda x: x["tijd"] or "")


def bouw(con, pid, g, van=None, tot=None, dienst=None) -> dict:
    """Het hele rapport, of alleen wat binnen een dienst viel (van-tot)."""
    p = _project(con, pid)
    bev = con.execute("select waarden->>'beveiliging' as b from sak.thema where opdrachtgever_id = %s",
                      (p["opdrachtgever_id"],)).fetchone()
    meldingen = _meldingen(con, pid)
    personeel = _personeel(con, pid)
    materiaal = _materiaal(con, pid)
    berichten = _berichten(con, pid)
    sanitair = _sanitair(con, pid)
    tellingen = _tellingen(con, pid)
    gesprekken = _gesprekken(con, pid)
    nu = con.execute("select now() as t").fetchone()["t"]
    if van is not None:
        meldingen, personeel, materiaal, berichten, sanitair, tellingen, gesprekken = _venster(
            van.isoformat(), (tot or nu).isoformat(), meldingen, personeel, materiaal, berichten, sanitair, tellingen, gesprekken)
    return {
        "project": {"id": str(p["id"]), "naam": p["naam"], "opdrachtgever": p["onaam"], "info": p["info"],
                    "beveiliging": (bev or {}).get("b")},
        "gemaakt": {"tijd": nu.isoformat(), "door": g["naam"]},
        "dienst": dienst,
        "meldingen": meldingen,
        "personeel": personeel,
        "materiaal": materiaal,
        "berichten": berichten,
        "sanitair": sanitair,
        "tellingen": tellingen,
        "gesprekken": gesprekken,
        "tijdlijn": _tijdlijn(meldingen, personeel, materiaal, berichten, sanitair, tellingen, gesprekken),
    }


def _venster(van: str, tot: str, meldingen, personeel, materiaal, berichten, sanitair, tellingen, gesprekken=()):
    """Alleen wat binnen de dienst gebeurde. Tijden zijn ISO met dezelfde
    tijdzone (uit Postgres), dus tekstvergelijking klopt niet altijd: we
    vergelijken als datetime."""
    from datetime import datetime
    a, b = datetime.fromisoformat(van), datetime.fromisoformat(tot)

    def binnen(t):
        return t is not None and a <= datetime.fromisoformat(t) <= b

    meldingen = [m for m in meldingen if binnen(m["tijd"])]
    personeel = [{**p, "scans": [x for x in p["scans"] if binnen(x["tijd"])],
                  "inloggen": [x for x in p["inloggen"] if binnen(x["tijd"])],
                  "wissels": [x for x in p["wissels"] if binnen(x["tijd"])],
                  "intrekkingen": [x for x in p["intrekkingen"] if binnen(x["tijd"])],
                  # Een shift die met de dienst overlapt, hoort erbij (ook als hij eerder begon).
                  "shifts": [x for x in p.get("shifts", []) if datetime.fromisoformat(x["begin"]) <= b
                             and (x["einde"] is None or datetime.fromisoformat(x["einde"]) >= a)]} for p in personeel]
    personeel = [p for p in personeel if p["scans"] or p["inloggen"] or p["wissels"] or p["intrekkingen"] or p["shifts"]]
    # Materiaal dat tijdens de dienst uitstond (ook als het eerder werd uitgegeven).
    uit = [u for u in materiaal["uitgiftes"] if datetime.fromisoformat(u["uitgegeven"]) <= b
           and (u["ingenomen"] is None or datetime.fromisoformat(u["ingenomen"]) >= a)]
    materiaal = {**materiaal, "uitgiftes": uit,
                 **({"defecten": [d for d in materiaal["defecten"] if binnen(d.get("tijd"))]} if "defecten" in materiaal else {})}
    # Een gesprek met berichten in de dienst: alleen die berichten.
    gesprekken = [{**gs, "berichten": [b for b in gs["berichten"] if binnen(b["tijd"])]} for gs in gesprekken]
    return (meldingen, personeel, materiaal, [x for x in berichten if binnen(x["tijd"])],
            [x for x in sanitair if binnen(x["tijd"])], [x for x in tellingen if binnen(x["tijd"])],
            [gs for gs in gesprekken if gs["berichten"]])


@router.get("/api/sak/rapport/{pid}")
def rapport(pid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = vingerafdruk.stempel(bouw(con, pid, g), "beveiligersrapport")
        _audit(con, g["id"], "rapport.bekeken", _ip(request), project=str(pid), sha256=r["vingerafdruk"]["sha256"])
    return r


@router.get("/api/sak/rapport/{pid}/berichten.csv")
def berichten_csv(pid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """De chat als bestand, voor wie hem apart wil bewaren of doorzoeken."""
    with pool().connection() as con:
        p = _project(con, pid)
        rijen = _berichten(con, pid)
        _audit(con, g["id"], "rapport.chat_export", _ip(request), project=str(pid))
    uit = io.StringIO()
    w = csv.writer(uit, delimiter=";")
    w.writerow(["tijd", "van", "van meldkamer", "aan", "prioriteit", "tekst"])
    for b in rijen:
        w.writerow([b["tijd"], b["van"], "ja" if b["vanMeldkamer"] else "nee", b["aanNaam"], b["prioriteit"] or "", b["tekst"]])
    naam = f"chat-{p['naam'].lower().replace(' ', '-')}.csv"
    # BOM: Excel opent het dan als UTF-8 (é, ë).
    return Response("﻿" + uit.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{naam}"'})


@router.get("/api/sak/rapport/{pid}/gesprekken.csv")
def gesprekken_csv(pid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    """De WhatsApp-gesprekken en de chat met melders als bestand, één regel per bericht."""
    with pool().connection() as con:
        p = _project(con, pid)
        rijen = _gesprekken(con, pid)
        _audit(con, g["id"], "rapport.gesprekken_export", _ip(request), project=str(pid))
    uit = io.StringIO()
    w = csv.writer(uit, delimiter=";")
    w.writerow(["tijd", "kanaal", "gesprek met", "melding", "richting", "door", "status", "tekst"])
    for gs in rijen:
        for b in gs["berichten"]:
            w.writerow([b["tijd"], gs["kanaal"], _gesprek_naam(gs), gs["melding"] or "", "binnen" if b["richting"] == "in" else "uit",
                        "" if b["richting"] == "in" else ("automatisch" if b["automatisch"] else (b["door"] or "meldkamer")),
                        b["status"], b["tekst"]])
    naam = f"gesprekken-{p['naam'].lower().replace(' ', '-')}.csv"
    return Response("\ufeff" + uit.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{naam}"'})


class Overdracht(BaseModel):
    aan: str = Field(min_length=1, max_length=200)      # naam en functie bij de organisatie
    notitie: str = Field(default="", max_length=1000)


@router.post("/api/sak/meldingen/{mid}/overdragen")
def overdragen(mid: uuid.UUID, body: Overdracht, g: dict = Depends(sak_gebruiker)):
    """Een onveilige situatie overdragen aan iemand van de organisatie (Boaz,
    08-12-2026): het moment en aan wie staan in het rapport, zodat de klant weet
    wat hij moet oplossen en sinds wanneer hij het weet."""
    aan = body.aan.strip()
    if not aan:
        raise HTTPException(422, {"fout": "Aan wie is het overgedragen?"})
    with pool().connection() as con:
        _open(con, mid)
        _log(con, mid, g, "overgedragen", aan=aan, notitie=body.notitie.strip())
        con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(mid),))
        return _detail(con, mid)
