"""Beheer: wie werkt er, in welke rol, op welke positie (besloten met Boaz, 2026-12-08).

Twee soorten accounts:
- vast: e-mail, wachtwoord en tweestaps. Blijft bestaan, dienst na dienst.
- project: voor de korte projecten (één feest van 3 à 4 dagen). Iemand scant
  de QR of tikt de dienstcode in, kiest zelf naam en pincode, en staat dan als
  "aangemeld" in de lijst. Beheer of centralist geeft een rol en een positie.
  Of Beheer zet de accounts vooraf klaar uit een Excel-lijst (klaarzetten.py):
  dan vult iemand dezelfde naam in, kiest een pincode, en is meteen ingedeeld.

Beheerder en centralist mogen allebei toevoegen en intrekken: de centralist is
verantwoordelijk voor de zuiverheid van de informatie. Alleen de beheerder
maakt centralisten en beheerders.

Elke scan staat in sak.incheck (append-only), elke beheerhandeling in audit.log.
"""
import io
import json
import re
import secrets
import uuid

import pyotp
import segno
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .auth import (SESSIEDUUR, _NEP_HASH, _audit, _hash_token, _ip, _mislukt, _weiger,
                   _zet_koekje, nu, ph)
from .db import pool
from .meldkamer import sak_gebruiker
from .opdrachten import ROLLEN
from . import werkplekken
from .shift import begin_shift

router = APIRouter()

# Zonder 0/O en 1/I/L: wordt voorgelezen over de portofoon en overgetikt.
_TEKENS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
PIN = re.compile(r"^\d{5}$")
MAX_PROJECTACCOUNTS = 400


def _nieuwe_code() -> str:
    return "".join(secrets.choice(_TEKENS) for _ in range(8))


def _normaal_code(code: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", code.upper())


def beheer_gebruiker(g: dict = Depends(sak_gebruiker)) -> dict:
    return g   # beheerder en centralist; sak_gebruiker weigert de rest


def _niet_meldkamer(con, g, gid) -> None:
    """De hoofd beveiliging deelt personeel in, maar raakt geen centralist of
    beheerder (Boaz 13-12-2026): die blijft van de beheerder."""
    r = con.execute("select rollen->>'sak' as rol, superadmin from auth.gebruiker where id = %s", (gid,)).fetchone()
    # De superadmin past niemand aan behalve hijzelf (ruimte.py).
    if r and r["superadmin"] and not g.get("superadmin"):
        raise HTTPException(403, {"fout": "Dit account kun je niet aanpassen."})
    if g.get("sakRol") in ("beheerder", "centralist"):
        return
    if r and (r["rol"] or "").lower() in ("beheerder", "centralist", "meldkamer"):
        raise HTTPException(403, {"fout": "Een centralist of beheerder kan alleen de beheerder aanpassen."})


def _project(con, pid) -> dict:
    p = con.execute("select p.id, p.naam, o.naam as opdrachtgever from ssot.project p"
                    " join ssot.opdrachtgever o on o.id = p.opdrachtgever_id where p.id = %s", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, {"fout": "Dit project bestaat niet."})
    return p


# ================================================================ inchecken (openbaar)

def _toegang(con, code: str) -> dict:
    t = con.execute("select t.project_id, t.open, p.naam as project, o.naam as opdrachtgever from sak.toegang t"
                    " join ssot.project p on p.id = t.project_id join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                    " where t.code = %s", (_normaal_code(code),)).fetchone()
    if t is None:
        raise HTTPException(404, {"fout": "Deze dienstcode klopt niet. Vraag de centralist om de juiste code."})
    return t


@router.get("/api/inchecken/{code}")
def code_info(code: str):
    with pool().connection() as con:
        t = _toegang(con, code)
        # Staan er nog klaargezette accounts (klaarzetten.py), dan kan wie op de lijst
        # staat zich ook aanmelden als aanmelden dicht is.
        lijst = bool(con.execute("select 1 from auth.gebruiker where soort = 'project' and project_id = %s"
                                 " and klaargezet is not null and ingetrokken is null limit 1", (t["project_id"],)).fetchone())
    return {"project": t["project"], "opdrachtgever": t["opdrachtgever"], "open": t["open"], "lijst": lijst}


class Aanmelding(BaseModel):
    naam: str = Field(min_length=1, max_length=60)
    pincode: str


def _sessie(con, response: Response, request: Request, gid) -> None:
    token = secrets.token_urlsafe(32)
    con.execute("insert into auth.sessie (token_hash, gebruiker_id, stap, verloopt, apparaat, ip)"
                " values (%s, %s, 'klaar', %s, %s, %s)",
                (_hash_token(token), gid, nu() + SESSIEDUUR, request.headers.get("user-agent", "")[:200], _ip(request)))
    _zet_koekje(response, request, token, SESSIEDUUR)


def _naam(naam: str) -> str:
    return re.sub(r"\s+", " ", naam).strip()


@router.post("/api/inchecken/{code}/aanmelden")
def aanmelden(code: str, body: Aanmelding, request: Request, response: Response):
    naam = _naam(body.naam)
    if len(naam) < 2:
        raise HTTPException(422, {"fout": "Vul je naam in."})
    if not PIN.match(body.pincode):
        raise HTTPException(422, {"fout": "Kies een pincode van 5 cijfers."})
    # Eerst hashen, dan pas een databaseverbinding: anders houden wachtende
    # aanmeldingen bij een drukke start alle verbindingen bezet.
    pin_hash = ph.hash(body.pincode)
    with pool().connection() as con:
        t = _toegang(con, code)
        bestaand = con.execute("select id, klaargezet, ingetrokken from auth.gebruiker where soort = 'project'"
                               " and project_id = %s and lower(naam) = lower(%s) for update", (t["project_id"], naam)).fetchone()
        if bestaand and bestaand["klaargezet"] and not bestaand["ingetrokken"]:
            # Klaargezet uit de lijst (klaarzetten.py): dit account wordt nu van hem.
            # Ook als aanmelden dicht staat: wie op de lijst staat, hoort erbij.
            return _klaargezet_aanmelden(con, t, bestaand["id"], naam, pin_hash, request, response)
        if not t["open"]:
            raise HTTPException(409, {"fout": "Aanmelden staat dicht. Vraag de centralist om het open te zetten."
                                              " Sta je op de lijst? Vul dan je naam in zoals hij bij ons bekend is."})
        if bestaand and bestaand["ingetrokken"]:
            raise HTTPException(403, {"fout": "Je toegang is ingetrokken. Meld je bij de centralist."})
        if bestaand:
            raise HTTPException(409, {"fout": "Deze naam staat er al. Ben je al aangemeld? Kies dan Inloggen. "
                                              "Anders: zet je achternaam erbij."})
        n = con.execute("select count(*) as n from auth.gebruiker where soort = 'project' and project_id = %s",
                        (t["project_id"],)).fetchone()["n"]
        if n >= MAX_PROJECTACCOUNTS:
            raise HTTPException(409, {"fout": "Er kunnen geen mensen meer bij. Vraag de centralist."})
        gid = uuid.uuid4()
        con.execute("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, rollen, soort, project_id)"
                    " values (%s, %s, null, %s, '{\"sak\": \"personeel\"}', 'project', %s)",
                    (gid, naam, pin_hash, t["project_id"]))
        con.execute("insert into sak.personeel (gebruiker_id, project_id, rol) values (%s, %s, null)", (gid, t["project_id"]))
        con.execute("insert into sak.incheck (project_id, gebruiker_id, soort, apparaat) values (%s, %s, 'aangemeld', %s)",
                    (t["project_id"], gid, request.headers.get("user-agent", "")[:200]))
        begin_shift(con, t["project_id"], gid, "inchecken")
        _audit(con, gid, "projectaccount.aangemeld", _ip(request), project=str(t["project_id"]), naam=naam)
        _sessie(con, response, request, gid)
    return {"ok": True}


def _klaargezet_aanmelden(con, t, gid, naam: str, pin_hash: str, request: Request, response: Response) -> dict:
    """Rol, groep, positie en roepnaam staan al; alleen de pincode en de plek komen erbij."""
    con.execute("update auth.gebruiker set wachtwoord_hash = %s, klaargezet = null, mislukt = 0, geblokkeerd_tot = null,"
                " wachtwoord_gewijzigd = now() where id = %s", (pin_hash, gid))
    con.execute("update sak.personeel set actief = true, aangemeld = now() where project_id = %s and gebruiker_id = %s",
                (t["project_id"], gid))
    con.execute("insert into sak.incheck (project_id, gebruiker_id, soort, apparaat) values (%s, %s, 'aangemeld', %s)",
                (t["project_id"], gid, request.headers.get("user-agent", "")[:200]))
    begin_shift(con, t["project_id"], gid, "inchecken")
    _audit(con, gid, "projectaccount.aangemeld", _ip(request), project=str(t["project_id"]), naam=naam, klaargezet=True)
    _sessie(con, response, request, gid)
    return {"ok": True}


FOUT_PIN = {"fout": "Naam of pincode klopt niet."}


@router.post("/api/inchecken/{code}/inloggen")
def inloggen(code: str, body: Aanmelding, request: Request, response: Response):
    """Terug op dag twee of drie: zelfde code, zelfde naam, eigen pincode."""
    ip = _ip(request)
    with pool().connection() as con:
        t = _toegang(con, code)
        g = con.execute("select * from auth.gebruiker where soort = 'project' and project_id = %s and lower(naam) = lower(%s)",
                        (t["project_id"], _naam(body.naam))).fetchone()
        if g is None:
            try:
                ph.verify(_NEP_HASH, body.pincode)
            except (VerifyMismatchError, InvalidHashError):
                pass
            _weiger(con, 401, FOUT_PIN)
        if g["klaargezet"] and not g["ingetrokken"]:
            _weiger(con, 409, {"fout": "Je staat klaar, maar hebt nog geen pincode. Kies Eerste keer en kies een pincode."})
        if g["ingetrokken"]:
            _audit(con, g["id"], "inchecken.ingetrokken", ip)
            _weiger(con, 403, {"fout": "Je toegang is ingetrokken. Meld je bij de centralist."})
        if g["geblokkeerd_tot"] and g["geblokkeerd_tot"] > nu():
            _weiger(con, 401, {"fout": "Te vaak fout. Probeer het over een kwartier opnieuw of meld je bij de centralist."})
        try:
            ph.verify(g["wachtwoord_hash"], body.pincode)
        except (VerifyMismatchError, InvalidHashError):
            _mislukt(con, g, ip, "inchecken.fout_pincode")
            _weiger(con, 401, FOUT_PIN)
        con.execute("update auth.gebruiker set mislukt = 0, geblokkeerd_tot = null where id = %s", (g["id"],))
        con.execute("insert into sak.incheck (project_id, gebruiker_id, soort, apparaat) values (%s, %s, 'ingecheckt', %s)",
                    (t["project_id"], g["id"], request.headers.get("user-agent", "")[:200]))
        begin_shift(con, t["project_id"], g["id"], "inchecken")
        _audit(con, g["id"], "inchecken.gelukt", ip)
        _sessie(con, response, request, g["id"])
    return {"ok": True}


# ================================================================ beheer

def _personeel(con, pid) -> list[dict]:
    rijen = con.execute("""
        select g.id, g.naam, g.email, g.soort, g.rollen->>'sak' as sakrol, g.ingetrokken, g.klaargezet,
               p.rol, p.positie_id, coalesce(pos.naam, p.post) as positie, p.actief, p.aangemeld, p.roepnaam,
               gr.id as groep_id, gr.naam as groep,
               (select max(tijd) from sak.incheck i where i.gebruiker_id = g.id and i.project_id = p.project_id) as gescand,
               (select max(laatst_actief) from auth.sessie s where s.gebruiker_id = g.id and s.stap = 'klaar') as verbinding,
               exists (select 1 from sak.push_abonnement pa where pa.gebruiker_id = g.id) as push,
               ts.locatie as toestel_locatie, ts.meldingen as toestel_meldingen,
               now() as nu
        from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id
        left join sak.positie pos on pos.id = p.positie_id
        left join sak.groep gr on gr.id = p.groep_id and gr.actief
        left join sak.toestel_stand ts on ts.gebruiker_id = g.id
        where p.project_id = %s
        order by (g.ingetrokken is null and (p.actief or g.klaargezet is not null)) desc,
                 g.klaargezet is not null, p.rol is null desc, g.naam""", (pid,)).fetchall()
    uit = []
    for r in rijen:
        # Klaargezet (klaarzetten.py): staat op de lijst, heeft zich nog niet aangemeld.
        stand = ("Ingetrokken" if r["ingetrokken"] or (not r["actief"] and not r["klaargezet"])
                 else "Klaargezet" if r["klaargezet"]
                 else "Wacht op rol" if r["rol"] is None else "Actief")
        uit.append({"id": str(r["id"]), "naam": r["naam"], "email": r["email"], "soort": r["soort"],
                    "rol": r["rol"], "positieId": str(r["positie_id"]) if r["positie_id"] else None,
                    "positie": r["positie"] or "", "stand": stand, "roepnaam": r["roepnaam"],
                    "groepId": str(r["groep_id"]) if r["groep_id"] else None, "groep": r["groep"], "ingetrokken": r["ingetrokken"],
                    "aangemeld": r["aangemeld"].isoformat(),
                    "laatstGescand": r["gescand"].isoformat() if r["gescand"] else None,
                    # De telefoon houdt een stroom open met elke 10 s een hartslag: wie langer
                    # dan 45 s niets liet horen, heeft nu geen bereik (of de app dicht).
                    "laatstVerbonden": r["verbinding"].isoformat() if r["verbinding"] else None,
                    "online": bool(r["verbinding"] and (r["nu"] - r["verbinding"]).total_seconds() < 45),
                    # Het puntje (Boaz 13-12-2026): meldingen aan = er is een push-abonnement
                    # (de server weet het zelf); locatie zegt de telefoon zelf (teamleider.toestel).
                    # Groen alleen met een abonnement: zonder komt er niets binnen, wat de telefoon
                    # ook zegt. Zegt de telefoon geweigerd, dan staat dat er (dat lost hij zelf op).
                    "meldingen": ("aan" if r["push"] and r["toestel_meldingen"] in (None, "aan", "onbekend")
                                  else "geweigerd" if r["toestel_meldingen"] == "geweigerd" else "uit"),
                    "locatie": r["toestel_locatie"] or "onbekend"})
    return uit


@router.get("/api/sak/beheer/{pid}")
def overzicht(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        p = _project(con, pid)
        t = con.execute("select code, open from sak.toegang where project_id = %s", (pid,)).fetchone()
        posities = con.execute("select id, naam, soort from sak.positie where project_id = %s and actief"
                               " order by soort, lower(naam)", (pid,)).fetchall()
        groepen = con.execute(
            "select gr.id, gr.naam, gr.whatsapp_code, gr.werkplek, count(p.gebruiker_id) filter (where p.actief) as leden,"
            " (select count(*) from sak.whatsapp_contact c where c.groep_id = gr.id and c.afgemeld is null) as whatsapp,"
            " coalesce(array_agg(g.naam order by g.naam) filter (where p.actief and p.rol = 'Teamleider'), '{}') as teamleiders"
            " from sak.groep gr left join sak.personeel p on p.groep_id = gr.id and p.project_id = gr.project_id"
            " left join auth.gebruiker g on g.id = p.gebruiker_id"
            " where gr.project_id = %s and gr.actief group by gr.id order by lower(gr.naam)", (pid,)).fetchall()
        scans = con.execute("select i.tijd, i.soort, g.naam from sak.incheck i join auth.gebruiker g on g.id = i.gebruiker_id"
                            " where i.project_id = %s order by i.tijd desc limit 300", (pid,)).fetchall()
        return {
            "project": {"id": str(p["id"]), "naam": p["naam"], "opdrachtgever": p["opdrachtgever"]},
            "ik": {"id": str(g["id"]), "rol": g["sakRol"]},
            "toegang": {"code": t["code"], "open": t["open"]} if t else None,
            "rollen": ROLLEN,
            "werkplekken": werkplekken.voor_api(),
            "personeel": _personeel(con, pid),
            "posities": [{"id": str(x["id"]), "naam": x["naam"], "soort": x["soort"]} for x in posities],
            "groepen": [{"id": str(x["id"]), "naam": x["naam"], "leden": x["leden"], "teamleiders": x["teamleiders"],
                         "whatsappCode": x["whatsapp_code"], "werkplek": x["werkplek"], "whatsapp": x["whatsapp"]}
                        for x in groepen],
            "scans": [{"tijd": s["tijd"].isoformat(), "soort": s["soort"], "naam": s["naam"]} for s in scans],
        }


class Toegang(BaseModel):
    open: bool | None = None
    nieuweCode: bool = False


@router.post("/api/sak/beheer/{pid}/toegang")
def toegang(pid: uuid.UUID, body: Toegang, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Dienstcode aanmaken, vernieuwen (de oude QR werkt dan niet meer), of
    aanmelden open/dicht zetten. Wie al een account heeft kan met een nieuwe
    code gewoon inloggen."""
    with pool().connection() as con:
        _project(con, pid)
        t = con.execute("select code, open from sak.toegang where project_id = %s for update", (pid,)).fetchone()
        if t is None:
            con.execute("insert into sak.toegang (project_id, code, open) values (%s, %s, %s)",
                        (pid, _nieuwe_code(), True if body.open is None else body.open))
        else:
            con.execute("update sak.toegang set code = case when %s then %s else code end,"
                        " open = coalesce(%s, open), gewijzigd = now() where project_id = %s",
                        (body.nieuweCode, _nieuwe_code(), body.open, pid))
        t = con.execute("select code, open from sak.toegang where project_id = %s", (pid,)).fetchone()
        _audit(con, g["id"], "beheer.toegang", _ip(request), project=str(pid), open=t["open"], nieuweCode=body.nieuweCode)
    return {"code": t["code"], "open": t["open"]}


@router.get("/api/sak/beheer/{pid}/qr.svg")
def qr(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        t = con.execute("select code from sak.toegang where project_id = %s", (pid,)).fetchone()
    if t is None:
        raise HTTPException(404, {"fout": "Er is nog geen dienstcode."})
    adres = f"{_basis(request)}/inchecken/{t['code']}"
    # Een los bestand: MET xmlns, anders tekent een <img> het niet (svg_inline laat hem weg).
    buf = io.BytesIO()
    segno.make(adres, error="m").save(buf, kind="svg", scale=8, border=2, xmldecl=False, dark="#000", light="#fff")
    return Response(buf.getvalue(), media_type="image/svg+xml", headers={"Cache-Control": "no-store"})


def _basis(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}"


class Plaatsing(BaseModel):
    rol: str | None = None
    positieId: uuid.UUID | None = None
    groepId: uuid.UUID | None = None


@router.put("/api/sak/beheer/{pid}/personeel/{gid}")
def plaatsen(pid: uuid.UUID, gid: uuid.UUID, body: Plaatsing, request: Request, g: dict = Depends(beheer_gebruiker)):
    if body.rol is not None and body.rol not in ROLLEN:
        raise HTTPException(422, {"fout": "Onbekende rol."})
    with pool().connection() as con:
        _niet_meldkamer(con, g, gid)
        r = con.execute("select p.rol from sak.personeel p where p.project_id = %s and p.gebruiker_id = %s for update",
                        (pid, gid)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in dit project."})
        if body.positieId and not con.execute("select 1 from sak.positie where id = %s and project_id = %s and actief",
                                              (body.positieId, pid)).fetchone():
            raise HTTPException(422, {"fout": "Deze positie bestaat niet (meer)."})
        if body.groepId and not con.execute("select 1 from sak.groep where id = %s and project_id = %s and actief",
                                            (body.groepId, pid)).fetchone():
            raise HTTPException(422, {"fout": "Deze groep bestaat niet (meer)."})
        con.execute("update sak.personeel set rol = %s, positie_id = %s, groep_id = %s"
                    " where project_id = %s and gebruiker_id = %s", (body.rol, body.positieId, body.groepId, pid, gid))
        _audit(con, g["id"], "beheer.plaatsing", _ip(request), project=str(pid), wie=str(gid),
               rol=body.rol, positie=str(body.positieId) if body.positieId else None,
               groep=str(body.groepId) if body.groepId else None)
        return {"personeel": _personeel(con, pid)}


class Intrekken(BaseModel):
    reden: str = Field(default="", max_length=300)


@router.post("/api/sak/beheer/{pid}/personeel/{gid}/intrekken")
def intrekken(pid: uuid.UUID, gid: uuid.UUID, body: Intrekken, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Direct: een projectaccount is meteen weg, ook op een telefoon die al is
    ingelogd (sessies weg; de opdrachtenstroom sluit bij de volgende hartslag).
    Een vast account verliest alleen zijn plek in DIT project."""
    with pool().connection() as con:
        doel = con.execute("select g.id, g.naam, g.soort, g.rollen->>'sak' as sakrol from auth.gebruiker g"
                           " join sak.personeel p on p.gebruiker_id = g.id and p.project_id = %s where g.id = %s",
                           (pid, gid)).fetchone()
        if doel is None:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in dit project."})
        if doel["id"] == g["id"]:
            raise HTTPException(409, {"fout": "Je kunt jezelf niet intrekken."})
        _niet_meldkamer(con, g, gid)
        # De roepnaam valt vrij (roepnamen.py); wie hem had, staat in de auditregel hieronder.
        roepnaam = con.execute("update sak.personeel p set actief = false, roepnaam = null from sak.personeel oud"
                               " where p.project_id = %s and p.gebruiker_id = %s"
                               " and oud.project_id = p.project_id and oud.gebruiker_id = p.gebruiker_id"
                               " returning oud.roepnaam", (pid, gid)).fetchone()["roepnaam"]
        wie = {"id": str(g["id"]), "naam": g["naam"], "reden": body.reden.strip()}
        if doel["soort"] == "project":
            con.execute("update auth.gebruiker set ingetrokken = %s::jsonb || jsonb_build_object('tijd', now())"
                        " where id = %s", (json.dumps(wie), gid))
            con.execute("delete from auth.sessie where gebruiker_id = %s", (gid,))
        # Staat hij nog op een open opdracht, dan ziet de centralist dat in de tijdlijn.
        for o in con.execute("select id, melding_id, titel from sak.opdracht where project_id = %s and %s = any(toegewezen)"
                             " and status not in ('Afgerond', 'Ingetrokken')", (pid, gid)).fetchall():
            con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, %s, %s)",
                        (o["melding_id"], g["id"], "opdracht.persoon_ingetrokken",
                         json.dumps({"opdracht": str(o["id"]), "titel": o["titel"], "wie": doel["naam"]})))
            con.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (str(o["melding_id"]),))
        _audit(con, g["id"], "beheer.ingetrokken", _ip(request), project=str(pid), wie=str(gid),
               naam=doel["naam"], reden=wie["reden"], roepnaam=roepnaam)
        return {"personeel": _personeel(con, pid)}


@router.post("/api/sak/beheer/{pid}/personeel/{gid}/herstellen")
def herstellen(pid: uuid.UUID, gid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        _niet_meldkamer(con, g, gid)
        # Een klaargezet account blijft na herstellen klaarstaan: actief pas na het aanmelden.
        n = con.execute("update sak.personeel p set actief = g.klaargezet is null from auth.gebruiker g"
                        " where g.id = p.gebruiker_id and p.project_id = %s and p.gebruiker_id = %s",
                        (pid, gid)).rowcount
        if not n:
            raise HTTPException(404, {"fout": "Deze persoon staat niet in dit project."})
        con.execute("update auth.gebruiker set ingetrokken = null, mislukt = 0, geblokkeerd_tot = null"
                    " where id = %s and soort = 'project'", (gid,))
        _audit(con, g["id"], "beheer.hersteld", _ip(request), project=str(pid), wie=str(gid))
        return {"personeel": _personeel(con, pid)}


@router.post("/api/sak/beheer/{pid}/projectaccounts/intrekken")
def alles_intrekken(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Einde project: alle projectaccounts in één keer eruit, en aanmelden dicht."""
    with pool().connection() as con:
        wie = json.dumps({"id": str(g["id"]), "naam": g["naam"], "reden": "project afgesloten"})
        ids = [r["id"] for r in con.execute(
            "update auth.gebruiker set ingetrokken = %s::jsonb || jsonb_build_object('tijd', now())"
            " where soort = 'project' and project_id = %s and ingetrokken is null returning id", (wie, pid)).fetchall()]
        if ids:
            con.execute("delete from auth.sessie where gebruiker_id = any(%s)", (ids,))
            con.execute("update sak.personeel set actief = false, roepnaam = null where project_id = %s and gebruiker_id = any(%s)", (pid, ids))
        con.execute("update sak.toegang set open = false, gewijzigd = now() where project_id = %s", (pid,))
        _audit(con, g["id"], "beheer.projectaccounts_ingetrokken", _ip(request), project=str(pid), aantal=len(ids))
        return {"ingetrokken": len(ids), "personeel": _personeel(con, pid)}


class VastAccount(BaseModel):
    naam: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=3, max_length=200)
    soort: str            # personeel | centralist | beheerder
    rol: str | None = None


@router.post("/api/sak/beheer/{pid}/vast")
def vast_account(pid: uuid.UUID, body: VastAccount, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Een vast account in dit project. Bestaat het e-mailadres al, dan komt dat
    account erbij (vaste medewerkers houden hun account). Anders een nieuw
    account: het tijdelijke wachtwoord en de tweestaps-QR zie je één keer."""
    email = body.email.strip()
    if "@" not in email:
        raise HTTPException(422, {"fout": "Dit is geen e-mailadres."})
    if body.soort not in ("personeel", "centralist", "beheerder"):
        raise HTTPException(422, {"fout": "Onbekende soort account."})
    if body.soort != "personeel" and g["sakRol"] != "beheerder":
        raise HTTPException(403, {"fout": "Alleen de beheerder maakt centralisten en beheerders."})
    if body.rol is not None and body.rol not in ROLLEN:
        raise HTTPException(422, {"fout": "Onbekende rol."})
    with pool().connection() as con:
        _project(con, pid)
        # Een centralist of beheerder hoort bij de ruimte van dit evenement (ruimte.py).
        ruimte_id = con.execute("select o.ruimte_id from ssot.project p join ssot.opdrachtgever o"
                                " on o.id = p.opdrachtgever_id where p.id = %s", (pid,)).fetchone()["ruimte_id"]
        bestaand = con.execute("select id, naam, rollen, superadmin, coalesce(ruimte_id, sak.hoofdruimte()) as ruimte_id"
                               " from auth.gebruiker where lower(email) = lower(%s)", (email,)).fetchone()
        nieuw = None
        if bestaand:
            gid = bestaand["id"]
            huidig = (bestaand["rollen"] or {}).get("sak")
            if body.soort != "personeel" and bestaand["superadmin"]:
                raise HTTPException(403, {"fout": "Dit account kun je niet aanpassen."})
            if (body.soort != "personeel" and huidig in ("beheerder", "centralist", "meldkamer")
                    and bestaand["ruimte_id"] != ruimte_id):
                # Geen stille verhuizing: dan verdwijnt hij uit zijn eigen meldkamer.
                raise HTTPException(409, {"fout": "Dit e-mailadres is al centralist of beheerder bij een ander bedrijf."
                                                  " Kies een ander adres."})
            if body.soort != "personeel" and huidig != body.soort:
                con.execute("update auth.gebruiker set ruimte_id = %s where id = %s", (ruimte_id, gid))
                con.execute("update auth.gebruiker set rollen = jsonb_set(rollen, '{sak}', to_jsonb(%s::text)) where id = %s",
                            (body.soort, gid))
            elif not huidig:
                con.execute("update auth.gebruiker set rollen = jsonb_set(rollen, '{sak}', '\"personeel\"') where id = %s", (gid,))
        else:
            gid = uuid.uuid4()
            wachtwoord = secrets.token_urlsafe(12)
            geheim = pyotp.random_base32()
            con.execute("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, totp_geheim, rollen, ruimte_id)"
                        " values (%s, %s, %s, %s, %s, jsonb_build_object('sak', %s::text), %s)",
                        (gid, body.naam.strip(), email, ph.hash(wachtwoord), geheim, body.soort,
                         ruimte_id if body.soort != "personeel" else None))
            uri = pyotp.TOTP(geheim).provisioning_uri(name=email, issuer_name="SAK")
            nieuw = {"wachtwoord": wachtwoord, "otpauth": uri,
                     "qr": segno.make(uri, error="m").svg_inline(scale=5, border=2)}
        if body.soort == "personeel" or body.rol:
            con.execute("insert into sak.personeel (gebruiker_id, project_id, rol) values (%s, %s, %s)"
                        " on conflict (gebruiker_id, project_id) do update set actief = true,"
                        " rol = coalesce(excluded.rol, sak.personeel.rol)", (gid, pid, body.rol))
        _audit(con, g["id"], "beheer.vast_account", _ip(request), project=str(pid), wie=str(gid),
               soort=body.soort, rol=body.rol, nieuw=bool(nieuw))
        return {"id": str(gid), "bestond": bool(bestaand), "nieuw": nieuw, "personeel": _personeel(con, pid)}


class Positie(BaseModel):
    naam: str = Field(min_length=1, max_length=80)
    soort: str


@router.post("/api/sak/beheer/{pid}/posities")
def positie_toevoegen(pid: uuid.UUID, body: Positie, request: Request, g: dict = Depends(beheer_gebruiker)):
    naam = _naam(body.naam)
    if body.soort not in ("Post", "Ruimte") or not naam:
        raise HTTPException(422, {"fout": "Geef een naam en kies Post of Ruimte."})
    with pool().connection() as con:
        _project(con, pid)
        if con.execute("select 1 from sak.positie where project_id = %s and lower(naam) = lower(%s) and actief",
                       (pid, naam)).fetchone():
            raise HTTPException(409, {"fout": "Deze positie bestaat al."})
        con.execute("insert into sak.positie (id, project_id, naam, soort) values (%s, %s, %s, %s)",
                    (uuid.uuid4(), pid, naam, body.soort))
        _audit(con, g["id"], "beheer.positie", _ip(request), project=str(pid), naam=naam, soort=body.soort)
    return overzicht(pid, g)


@router.post("/api/sak/beheer/{pid}/posities/van-meldpagina")
def posities_van_meldpagina(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """De plekken van de meldpagina als ruimtes overnemen (alleen wat er nog niet is)."""
    with pool().connection() as con:
        r = con.execute("select t.waarden->'plekken' as plekken from ssot.project p"
                        " join sak.thema t on t.opdrachtgever_id = p.opdrachtgever_id where p.id = %s", (pid,)).fetchone()
        plekken = (r or {}).get("plekken") or []
        bestaand = {x["naam"].lower() for x in con.execute(
            "select naam from sak.positie where project_id = %s and actief", (pid,)).fetchall()}
        n = 0
        for naam in plekken:
            if isinstance(naam, str) and naam.strip() and naam.strip().lower() not in bestaand:
                con.execute("insert into sak.positie (id, project_id, naam, soort) values (%s, %s, %s, 'Ruimte')",
                            (uuid.uuid4(), pid, naam.strip()))
                bestaand.add(naam.strip().lower())
                n += 1
        _audit(con, g["id"], "beheer.posities_overgenomen", _ip(request), project=str(pid), aantal=n)
    return overzicht(pid, g)


@router.delete("/api/sak/beheer/{pid}/posities/{posid}")
def positie_weg(pid: uuid.UUID, posid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Niet wissen maar uitzetten: wie er stond, blijft herleidbaar."""
    with pool().connection() as con:
        n = con.execute("update sak.positie set actief = false where id = %s and project_id = %s", (posid, pid)).rowcount
        if not n:
            raise HTTPException(404, {"fout": "Deze positie bestaat niet."})
        _audit(con, g["id"], "beheer.positie_weg", _ip(request), project=str(pid), positie=str(posid))
    return overzicht(pid, g)


class Groep(BaseModel):
    naam: str = Field(min_length=1, max_length=60)


@router.post("/api/sak/beheer/{pid}/groepen")
def groep_toevoegen(pid: uuid.UUID, body: Groep, request: Request, g: dict = Depends(beheer_gebruiker)):
    naam = _naam(body.naam)
    if not naam:
        raise HTTPException(422, {"fout": "Geef de groep een naam."})
    with pool().connection() as con:
        _project(con, pid)
        if con.execute("select 1 from sak.groep where project_id = %s and lower(naam) = lower(%s) and actief",
                       (pid, naam)).fetchone():
            raise HTTPException(409, {"fout": "Deze groep bestaat al."})
        con.execute("insert into sak.groep (id, project_id, naam) values (%s, %s, %s)", (uuid.uuid4(), pid, naam))
        _audit(con, g["id"], "beheer.groep", _ip(request), project=str(pid), naam=naam)
    return overzicht(pid, g)


class GroepCode(BaseModel):
    code: str | None = Field(default=None, max_length=20)     # leeg of null = geen code meer
    werkplek: str | None = Field(default=None, max_length=40)


@router.put("/api/sak/beheer/{pid}/groepen/{grid}/whatsapp")
def groep_code(pid: uuid.UUID, grid: uuid.UUID, body: GroepCode, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Groepscode voor WhatsApp (Boaz, 17-12-2026): wie het nummer van SAK appt met
    deze code, komt als contact in deze groep (whatsapp_taken.met_code). De code
    geldt voor de hele installatie (één nummer), dus hij moet uniek zijn."""
    code = re.sub(r"[\s#]", "", body.code or "").upper() or None
    if code is not None and not re.fullmatch(r"[0-9A-Z]{4,12}", code):
        raise HTTPException(422, {"fout": "Een groepscode is 4 tot 12 cijfers of letters, bijvoorbeeld 0101."})
    if body.werkplek and body.werkplek not in {w["id"] for w in werkplekken.WERKPLEKKEN} | {"organisatie", "overig"}:
        raise HTTPException(422, {"fout": "Onbekende werkplek."})
    with pool().connection() as con:
        _project(con, pid)
        if code and con.execute("select 1 from sak.groep where whatsapp_code = %s and actief and id <> %s",
                                (code, grid)).fetchone():
            raise HTTPException(409, {"fout": f"De code {code} is al in gebruik bij een andere groep. Kies een andere."})
        n = con.execute("update sak.groep set whatsapp_code = %s, werkplek = %s where id = %s and project_id = %s and actief",
                        (code, body.werkplek or None, grid, pid)).rowcount
        if not n:
            raise HTTPException(404, {"fout": "Deze groep bestaat niet."})
        if body.werkplek:     # wie al in de groep zit, krijgt dezelfde werkplek
            con.execute("update sak.whatsapp_contact set groep = %s where groep_id = %s", (body.werkplek, grid))
        _audit(con, g["id"], "beheer.groep_code", _ip(request), project=str(pid), groep=str(grid),
               code=bool(code), werkplek=body.werkplek)
    return overzicht(pid, g)


@router.delete("/api/sak/beheer/{pid}/groepen/{grid}")
def groep_weg(pid: uuid.UUID, grid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """De leden staan daarna zonder groep; hun opdrachten en het logboek blijven."""
    with pool().connection() as con:
        n = con.execute("update sak.groep set actief = false where id = %s and project_id = %s", (grid, pid)).rowcount
        if not n:
            raise HTTPException(404, {"fout": "Deze groep bestaat niet."})
        con.execute("update sak.personeel set groep_id = null where groep_id = %s", (grid,))
        _audit(con, g["id"], "beheer.groep_weg", _ip(request), project=str(pid), groep=str(grid))
    return overzicht(pid, g)
