"""Projectaccounts klaarzetten uit een Excel- of CSV-lijst (Boaz, 17-12-2026).

  "ik scan een excel of een csv in en dan maakt die alle accounts alvast klaar
  met alle rechten en rollen. wat de personeelsleden dan nog moeten doen is
  scannen met hun telefoon, naam invullen (dezelfde naam als die bij ons
  bekend is) en een pincode kiezen."

Twee stappen, zodat niemand blind een lijst inleest:
1. `lezen`: het bestand gaat erin, er komt per regel terug wat SAK ervan maakt
   (nieuw, bijwerken, fout) en waarom. Er verandert nog niets.
2. `klaarzetten`: de regels die Beheer goedkeurt. De server beoordeelt ze
   opnieuw: wat de browser stuurt, is niet vanzelf waar.

Een klaargezet account heeft geen pincode en zijn plek staat op non-actief
(migratie 042): het krijgt geen opdrachten en staat niet in de meldkamer tot de
medewerker zich met die naam aanmeldt (personeelsbeheer.aanmelden). Rol, groep,
positie en roepnaam staan dan al goed; de roepnaam staat meteen in de app.

Geen gokwerk: een rol die SAK niet kent, wordt geen "ongeveer dezelfde" rol. De
regel komt erin zonder rol, met een waarschuwing, en na het aanmelden is hij
goud ("Wacht op rol"). Een lege cel laat bij bijwerken staan wat er stond.
"""
import csv
import io
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .personeelsbeheer import MAX_PROJECTACCOUNTS, _naam, _personeel, _project, beheer_gebruiker
from . import roepnamen, werkplekken

router = APIRouter()

MAX_BYTES = 2 * 1024 * 1024
MAX_RIJEN = MAX_PROJECTACCOUNTS


def _sleutel(x) -> str:
    return re.sub(r"[^a-z0-9]", "", str(x or "").lower())


# Kolomkoppen zoals ze uit een roosterprogramma komen. "Roepnaam" is in SAK de
# callsign voor de portofoon; in een personeelslijst is het soms de voornaam.
# Staat er geen Naam of Voornaam, maar wel Achternaam, dan is Roepnaam de voornaam.
KOPPEN = {
    "naam": {"naam", "volledigenaam", "name", "medewerker", "personeelslid", "werknemer", "naammedewerker"},
    "voornaam": {"voornaam", "firstname"},
    "tussenvoegsel": {"tussenvoegsel", "tussenvoegsels", "voorvoegsel"},
    "achternaam": {"achternaam", "familienaam", "lastname"},
    "rol": {"rol", "functie", "functienaam", "role"},
    "groep": {"groep", "team", "ploeg"},
    "positie": {"positie", "post", "plek", "standplaats"},
    "roepnaam": {"roepnaam", "callsign", "portonaam", "roepnaamporto"},
}
_KOP = {s: veld for veld, ss in KOPPEN.items() for s in ss}

# Afkortingen en spellingen die op de vloer gangbaar zijn. Alleen wat
# eenduidig is: "hondengeleider" alleen kan twee rollen zijn, dus die niet.
_ROL_ANDERS = {
    "tl": "Teamleider", "hb": "Hoofd beveiliging", "hoofdbeveiliger": "Hoofd beveiliging",
    "ehboer": "EHBO", "portier": "Horeca Portier", "beveiligingsmedewerker": "Beveiliger",
    "evenementenbeveiliging": "Evenementen Beveiliger", "schoonmaker": "Schoonmaak",
    "lichtgeluid": "Licht en geluid", "kassamedewerker": "Kassa", "boa": "Handhaving",
    "servicemedewerkers": "Service medewerker",
}
ROL = {_sleutel(r): r for r in werkplekken.ROLLEN} | _ROL_ANDERS


def rol_van(tekst: str) -> str | None:
    return ROL.get(_sleutel(tekst))


# ---------------------------------------------------------------- bestand lezen

def _cel(x) -> str:
    if x is None:
        return ""
    if isinstance(x, float) and x.is_integer():
        x = int(x)
    return str(x).strip()


def tabel(inhoud: bytes) -> list[list[str]]:
    """Het eerste werkblad van een .xlsx, of een CSV (; , of tab)."""
    if inhoud[:4] == b"\xd0\xcf\x11\xe0":
        raise HTTPException(422, {"fout": "Dit is een oud Excel-bestand (.xls). Sla het op als .xlsx of als CSV en probeer opnieuw."})
    if inhoud[:2] == b"PK":
        from openpyxl import load_workbook
        try:
            wb = load_workbook(io.BytesIO(inhoud), read_only=True, data_only=True)
        except Exception:
            raise HTTPException(422, {"fout": "Dit Excel-bestand is niet te lezen. Sla het opnieuw op als .xlsx of als CSV."})
        blad = wb.worksheets[0]
        uit = [[_cel(c) for c in rij] for rij in blad.iter_rows(values_only=True)]
        wb.close()
        return uit
    for codering in ("utf-8-sig", "cp1252"):
        try:
            tekst = inhoud.decode(codering)
            break
        except UnicodeDecodeError:
            continue
    if "\x00" in tekst:
        raise HTTPException(422, {"fout": "Dit is geen Excel- of CSV-bestand."})
    eerste = next((r for r in tekst.splitlines() if r.strip()), "")
    scheiding = max(";,\t", key=eerste.count)
    return [[c.strip() for c in rij] for rij in csv.reader(io.StringIO(tekst), delimiter=scheiding)]


def regels(t: list[list[str]]) -> tuple[list[dict], dict[str, str], list[str]]:
    """Zoek de kopregel (in de eerste tien regels) en maak van elke regel een dict.
    Geeft ook terug welke kolom waarvoor gebruikt is, en welke kolommen niet."""
    for i, kop in enumerate(t[:10]):
        velden = {}
        for j, k in enumerate(kop):
            v = _KOP.get(_sleutel(k))
            if v and v not in velden:
                velden[v] = j
        if "naam" in velden or "voornaam" in velden or "achternaam" in velden:
            break
    else:
        raise HTTPException(422, {"fout": "Geen kolom Naam gevonden. Zet in de eerste regel de kopjes, bijvoorbeeld"
                                          " Naam, Rol, Groep, Positie, Roepnaam (of download het sjabloon)."})
    if "roepnaam" in velden and "naam" not in velden and "voornaam" not in velden:
        velden["voornaam"] = velden.pop("roepnaam")
    gebruikt = {v: kop[j] for v, j in velden.items()}
    genegeerd = [k for j, k in enumerate(kop) if k and j not in velden.values()]
    uit = []
    for n, rij in enumerate(t[i + 1:], start=i + 2):
        w = {v: (rij[j] if j < len(rij) else "") for v, j in velden.items()}
        if not any(w.values()):
            continue
        naam = w.get("naam") or " ".join(x for x in (w.get("voornaam"), w.get("tussenvoegsel"), w.get("achternaam")) if x)
        uit.append({"regel": n, "naam": naam, "rol": w.get("rol", ""), "groep": w.get("groep", ""),
                    "positie": w.get("positie", ""), "roepnaam": w.get("roepnaam", "")})
    return uit, gebruikt, genegeerd


# ---------------------------------------------------------------- beoordelen

def beoordeel(con, pid, rijen: list[dict]) -> list[dict]:
    """Per regel: wat SAK ermee doet. Verandert niets."""
    bestaand = {r["naam"].lower(): r for r in con.execute(
        "select g.id, g.naam, g.ingetrokken, g.klaargezet, p.roepnaam from auth.gebruiker g"
        " left join sak.personeel p on p.gebruiker_id = g.id and p.project_id = g.project_id"
        " where g.soort = 'project' and g.project_id = %s", (pid,)).fetchall()}
    groepen = {r["naam"].lower(): r["naam"] for r in con.execute(
        "select naam from sak.groep where project_id = %s and actief", (pid,)).fetchall()}
    posities = {r["naam"].lower(): r["naam"] for r in con.execute(
        "select naam from sak.positie where project_id = %s and actief", (pid,)).fetchall()}
    bezet = roepnamen._bezet(con, pid)
    gereserveerd = roepnamen.gereserveerd()
    gezien: dict[str, int] = {}
    roep_gezien: dict[str, int] = {}
    uit = []
    for r in rijen:
        naam = _naam(r.get("naam") or "")
        m: list[str] = []
        fout = None
        oud = bestaand.get(naam.lower())
        if len(naam) < 2:
            fout = "Geen naam."
        elif len(naam) > 60:
            fout = "Naam is langer dan 60 tekens."
        elif naam.lower() in gezien:
            fout = f"Staat al eerder in de lijst (regel {gezien[naam.lower()]})."
        elif oud and oud["ingetrokken"]:
            fout = "Is in dit evenement ingetrokken. Herstel hem eerst bij Personeel."
        if naam.lower() not in gezien and len(naam) >= 2:
            gezien[naam.lower()] = r.get("regel") or 0

        rol = None
        if (r.get("rol") or "").strip():
            rol = rol_van(r["rol"])
            if rol is None:
                m.append(f"Rol \"{r['rol'].strip()}\" kent SAK niet: komt erin zonder rol.")
        groep = _naam(r.get("groep") or "")[:60] or None
        nieuwe_groep = bool(groep and groep.lower() not in groepen)
        if groep and not nieuwe_groep:
            groep = groepen[groep.lower()]
        positie = _naam(r.get("positie") or "")[:80] or None
        nieuwe_positie = bool(positie and positie.lower() not in posities)
        if positie and not nieuwe_positie:
            positie = posities[positie.lower()]

        roep = roepnamen.normaal(r.get("roepnaam") or "") or None
        if roep:
            van = bezet.get(roep.lower())
            reden = (f"Roepnaam is langer dan {roepnamen.MAX} tekens" if len(roep) > roepnamen.MAX
                     else "Roepnaam mag alleen letters, cijfers, spaties, punt en streepje hebben" if not roepnamen._TEKENS.match(roep)
                     else f"Roepnaam \"{roep}\" is gereserveerd voor het hele kanaal" if roep.lower() in gereserveerd
                     else f"Roepnaam {roep} is al van {van['naam']}" if van and (not oud or van["gebruiker_id"] != oud["id"])
                     else f"Roepnaam {roep} staat ook op regel {roep_gezien[roep.lower()]}" if roep.lower() in roep_gezien
                     else None)
            if reden:
                m.append(reden + ": komt erin zonder roepnaam.")
                roep = None
            else:
                roep_gezien[roep.lower()] = r.get("regel") or 0

        if fout:
            status = "fout"
            m.insert(0, fout)
        elif oud:
            status = "bijwerken"
            m.insert(0, "Staat al klaar: wordt bijgewerkt." if oud["klaargezet"]
                     else "Heeft zich al aangemeld: rol, groep, positie en roepnaam worden bijgewerkt.")
        else:
            status = "nieuw"
        uit.append({"regel": r.get("regel"), "naam": naam, "rol": rol, "groep": groep, "positie": positie,
                    "roepnaam": roep, "status": status, "meldingen": m,
                    "nieuweGroep": nieuwe_groep, "nieuwePositie": nieuwe_positie})
    return uit


# ---------------------------------------------------------------- endpoints

@router.post("/api/sak/beheer/{pid}/klaarzetten/lezen")
async def lezen(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    """Het bestand zelf is de body (geen formulier): zo is er geen multipart nodig."""
    inhoud = await request.body()
    if not inhoud:
        raise HTTPException(422, {"fout": "Het bestand is leeg."})
    if len(inhoud) > MAX_BYTES:
        raise HTTPException(413, {"fout": "Het bestand is groter dan 2 MB. Haal overbodige kolommen of werkbladen weg."})
    rijen, gebruikt, genegeerd = regels(tabel(inhoud))
    if not rijen:
        raise HTTPException(422, {"fout": "Onder de kopjes staat niemand."})
    if len(rijen) > MAX_RIJEN:
        raise HTTPException(422, {"fout": f"Hooguit {MAX_RIJEN} mensen per evenement; deze lijst heeft er {len(rijen)}."})
    with pool().connection() as con:
        _project(con, pid)
        beoordeeld = beoordeel(con, pid, rijen)
    return {"rijen": beoordeeld, "kolommen": gebruikt, "genegeerd": genegeerd}


class Rij(BaseModel):
    regel: int | None = None
    naam: str = Field(max_length=200)
    rol: str | None = Field(default=None, max_length=100)
    groep: str | None = Field(default=None, max_length=200)
    positie: str | None = Field(default=None, max_length=200)
    roepnaam: str | None = Field(default=None, max_length=100)


class Lijst(BaseModel):
    rijen: list[Rij] = Field(min_length=1, max_length=MAX_RIJEN)


@router.post("/api/sak/beheer/{pid}/klaarzetten")
def klaarzetten(pid: uuid.UUID, body: Lijst, request: Request, g: dict = Depends(beheer_gebruiker)):
    ip = _ip(request)
    with pool().connection() as con:
        _project(con, pid)
        # Twee keer tegelijk inlezen zou elkaars namen en roepnamen niet zien.
        con.execute("select 1 from ssot.project where id = %s for update", (pid,))
        rijen = beoordeel(con, pid, [r.model_dump() for r in body.rijen])
        fouten = [r for r in rijen if r["status"] == "fout"]
        if fouten:
            raise HTTPException(422, {"fout": "Niets klaargezet: " + "; ".join(
                f"{r['naam'] or 'regel ' + str(r['regel'])}: {r['meldingen'][0]}" for r in fouten[:5])})
        n = con.execute("select count(*) as n from auth.gebruiker where soort = 'project' and project_id = %s",
                        (pid,)).fetchone()["n"]
        if n + sum(r["status"] == "nieuw" for r in rijen) > MAX_PROJECTACCOUNTS:
            raise HTTPException(409, {"fout": f"Er kunnen hooguit {MAX_PROJECTACCOUNTS} projectaccounts in één evenement."})

        def plek(tabel_: str, naam: str | None, extra: str = "") -> uuid.UUID | None:
            if not naam:
                return None
            r = con.execute(f"select id from {tabel_} where project_id = %s and lower(naam) = lower(%s) and actief",
                            (pid, naam)).fetchone()
            if r:
                return r["id"]
            nid = uuid.uuid4()
            if tabel_ == "sak.groep":
                con.execute("insert into sak.groep (id, project_id, naam) values (%s, %s, %s)", (nid, pid, naam))
                _audit(con, g["id"], "beheer.groep", ip, project=str(pid), naam=naam, via="lijst")
            else:
                con.execute("insert into sak.positie (id, project_id, naam, soort) values (%s, %s, %s, 'Post')", (nid, pid, naam))
                _audit(con, g["id"], "beheer.positie", ip, project=str(pid), naam=naam, soort="Post", via="lijst")
            return nid

        nieuw = bijgewerkt = 0
        for r in rijen:
            groep_id = plek("sak.groep", r["groep"])
            positie_id = plek("sak.positie", r["positie"])
            oud = con.execute(
                "select g.id, p.roepnaam from auth.gebruiker g join sak.personeel p on p.gebruiker_id = g.id and p.project_id = g.project_id"
                " where g.soort = 'project' and g.project_id = %s and lower(g.naam) = lower(%s)", (pid, r["naam"])).fetchone()
            if oud is None:
                gid = uuid.uuid4()
                con.execute("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, rollen, soort, project_id, klaargezet)"
                            " values (%s, %s, null, null, '{\"sak\": \"personeel\"}', 'project', %s, now())", (gid, r["naam"], pid))
                con.execute("insert into sak.personeel (gebruiker_id, project_id, rol, groep_id, positie_id, roepnaam, actief)"
                            " values (%s, %s, %s, %s, %s, %s, false)",
                            (gid, pid, r["rol"], groep_id, positie_id, r["roepnaam"]))
                oude_roep = None
                nieuw += 1
            else:
                gid = oud["id"]
                con.execute("update sak.personeel set rol = coalesce(%s, rol), groep_id = coalesce(%s, groep_id),"
                            " positie_id = coalesce(%s, positie_id), roepnaam = coalesce(%s, roepnaam)"
                            " where project_id = %s and gebruiker_id = %s",
                            (r["rol"], groep_id, positie_id, r["roepnaam"], pid, gid))
                oude_roep = oud["roepnaam"]
                bijgewerkt += 1
            _audit(con, g["id"], "beheer.klaargezet", ip, project=str(pid), wie=str(gid), naam=r["naam"],
                   nieuw=oud is None, rol=r["rol"], groep=r["groep"], positie=r["positie"])
            # Wie wanneer welke roepnaam had, staat altijd onder beheer.roepnaam (roepnamen.py).
            if r["roepnaam"] and r["roepnaam"] != oude_roep:
                _audit(con, g["id"], "beheer.roepnaam", ip, project=str(pid), wie=str(gid), oud=oude_roep, nieuw=r["roepnaam"])
        return {"nieuw": nieuw, "bijgewerkt": bijgewerkt, "personeel": _personeel(con, pid)}


@router.get("/api/sak/beheer/{pid}/klaarzetten/sjabloon.xlsx")
def sjabloon(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    """Een leeg sjabloon met twee voorbeeldregels, en de rollen op een tweede blad."""
    from openpyxl import Workbook
    from openpyxl.styles import Font
    wb = Workbook()
    ws = wb.active
    ws.title = "Personeel"
    ws.append(["Naam", "Rol", "Groep", "Positie", "Roepnaam"])
    ws.append(["Jan de Vries", "Teamleider", "Team A", "Hoofdingang", "TL 1"])
    ws.append(["Fatima el Amrani", "Beveiliger", "Team A", "Hoofdingang", ""])
    for c in ws[1]:
        c.font = Font(bold=True)
    for kol, breed in zip("ABCDE", (28, 24, 16, 20, 14)):
        ws.column_dimensions[kol].width = breed
    rb = wb.create_sheet("Rollen")
    rb.append(["Werkplek", "Rol"])
    for c in rb[1]:
        c.font = Font(bold=True)
    for w in werkplekken.WERKPLEKKEN:
        for r in w["rollen"]:
            rb.append([w["naam"], r])
    rb.column_dimensions["A"].width = 18
    rb.column_dimensions["B"].width = 34
    buf = io.BytesIO()
    wb.save(buf)
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="SAK personeel sjabloon.xlsx"',
                             "Cache-Control": "no-store"})
