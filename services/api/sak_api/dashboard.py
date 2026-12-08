"""Evenementendashboard, melden met een categorie, en de telling aan de deur.

Wens van Boaz (08-12-2026), geen ontwerp in het pakket. Regels die hier gelden:
- Geen verzonnen cijfers (CLAUDE.md, regel 5): alleen tellingen en tijden die
  echt gemeten zijn. Het aantal binnen draagt altijd de tijd en wie het doorgaf;
  een oud getal mag er niet uitzien als een actueel getal.
- Melden en tellen vanuit de medewerkersapp wacht op het gesprek met Boaz
  over beheer en die app (08-12-2026); hier alleen de meldkamerkant.
- Categorieën staan per opdrachtgever in klanten/<slug>/klant.json en zijn dus
  uit te breiden zonder code. "Via de website" is geen categorie maar de bron.
"""
import json
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

AMSTERDAM = ZoneInfo("Europe/Amsterdam")

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .meldkamer import LIJST_VELDEN, _rij, sak_gebruiker

router = APIRouter()

WEBSITE = {"sleutel": "website", "naam": "Meldingen via de website", "icoon": "language"}
STANDAARD_UREN = 12          # zonder begintijd: de laatste 12 uur
AFHANDEL_GRENS_S = 15 * 60   # "afgehandeld binnen 15 minuten", staat zo op het scherm


def _project(con, pid) -> dict:
    p = con.execute("select p.id, p.naam, p.info, p.opdrachtgever_id, o.naam as onaam,"
                    " coalesce(i.categorieen, '[]'::jsonb) as categorieen, t.waarden->'plekken' as plekken"
                    " from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                    " left join sak.instelling i on i.opdrachtgever_id = o.id"
                    " left join sak.thema t on t.opdrachtgever_id = o.id where p.id = %s", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, {"fout": "Dit project bestaat niet."})
    return p


def _telling(con, pid) -> dict | None:
    t = con.execute("select t.tijd, t.totaal_in, t.totaal_uit, g.naam from sak.telling t"
                    " left join auth.gebruiker g on g.id = t.door"
                    " where t.project_id = %s order by t.tijd desc, t.id desc limit 1", (pid,)).fetchone()
    if t is None:
        return None
    return {"tijd": t["tijd"].isoformat(), "in": t["totaal_in"], "uit": t["totaal_uit"],
            "binnen": t["totaal_in"] - t["totaal_uit"], "door": t["naam"]}


DAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"]


def laatste_opening(info: dict, nu: datetime) -> datetime | None:
    """Doorlopend (een discotheek): de laatste keer dat hij openging, volgens de vaste tijden per weekdag."""
    tijden = info.get("openingstijden") or {}
    lokaal = nu.astimezone(AMSTERDAM)
    for terug in range(8):
        dag = lokaal.date() - timedelta(days=terug)
        t = (tijden.get(DAGEN[dag.weekday()]) or {}).get("open")
        if t:
            moment = datetime.combine(dag, time.fromisoformat(t), AMSTERDAM)
            if moment <= nu:
                return moment
    return None


def _vanaf(info: dict, nu: datetime) -> tuple[datetime, bool]:
    """(begin van de periode, is het de standaard?)"""
    if info.get("soort") == "doorlopend":
        v = laatste_opening(info, nu)
        return (v, False) if v else (nu - timedelta(hours=STANDAARD_UREN), True)
    try:
        v = datetime.fromisoformat(info.get("start", ""))
        if v.tzinfo is None:
            v = v.replace(tzinfo=timezone.utc)
        if v <= nu:
            return v, False
    except ValueError:
        pass
    return nu - timedelta(hours=STANDAARD_UREN), True


@router.get("/api/sak/dashboard/{pid}")
def dashboard(pid: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        p = _project(con, pid)
        nu = con.execute("select now() as t").fetchone()["t"]
        vanaf, standaard = _vanaf(p["info"], nu)
        laatste = con.execute(
            f"select {LIJST_VELDEN}, m.categorie from sak.melding m left join auth.gebruiker g on g.id = m.door"
            " where m.project_id = %s and m.soort <> 'hulp-sanitair' order by m.tijd desc limit 12", (pid,)).fetchall()
        # Sanitair (pauze, wc, eten) is administratie, geen voorval: telt niet mee.
        m = con.execute(
            "select count(*) as binnengekomen,"
            " count(*) filter (where status = 'Opgelost') as opgelost,"
            " count(*) filter (where status = 'Afgewezen') as afgewezen,"
            " count(*) filter (where status in ('Nieuw', 'In behandeling')) as open,"
            " count(*) filter (where status in ('Opgelost', 'Afgewezen')"
            "   and coalesce(opgelost->>'tijd', afgewezen->>'tijd')::timestamptz - tijd <= make_interval(secs => %s)) as snel,"
            " percentile_cont(0.5) within group (order by extract(epoch from"
            "   coalesce(opgelost->>'tijd', afgewezen->>'tijd')::timestamptz - tijd))"
            "   filter (where status in ('Opgelost', 'Afgewezen')) as mediaan_s"
            " from sak.melding where project_id = %s and tijd >= %s and soort <> 'hulp-sanitair'", (AFHANDEL_GRENS_S, pid, vanaf)).fetchone()
        per = {r["k"]: r["n"] for r in con.execute(
            "select case when bron = 'publiek' then 'website' else categorie end as k, count(*) as n"
            " from sak.melding where project_id = %s and tijd >= %s and soort <> 'hulp-sanitair' group by 1", (pid, vanaf)).fetchall()}
        cats = [*p["categorieen"], WEBSITE]
        return {
            "project": {"id": str(p["id"]), "naam": p["naam"], "opdrachtgever": p["onaam"], "info": p["info"]},
            "telling": _telling(con, pid),
            "laatste": [{**_rij(r), "categorie": r["categorie"]} for r in laatste],
            "statistiek": {
                "vanaf": vanaf.isoformat(), "standaardUren": STANDAARD_UREN if standaard else None,
                "binnengekomen": m["binnengekomen"], "opgelost": m["opgelost"], "afgewezen": m["afgewezen"],
                "open": m["open"], "afgehandeldBinnenGrens": m["snel"], "grensS": AFHANDEL_GRENS_S,
                "mediaanAfhandelS": round(m["mediaan_s"]) if m["mediaan_s"] is not None else None,
                "perCategorie": [{"sleutel": c["sleutel"], "naam": c["naam"], "icoon": c["icoon"],
                                  "aantal": per.get(c["sleutel"], 0)} for c in cats],
                # Meldingen met een categorie die niet (meer) in de lijst staat: niet stil weglaten.
                "overig": sum(n for k, n in per.items() if k not in {c["sleutel"] for c in cats}),
            },
            "categorieen": p["categorieen"],
            "plekken": p["plekken"] or [],
            "serverTijd": nu.isoformat(),
        }


# ---------------------------------------------------------------- melden

class Registratie(BaseModel):
    id: uuid.UUID
    project: uuid.UUID
    categorie: str = Field(min_length=1, max_length=40)
    locatie: str = Field(default="", max_length=200)
    tekst: str = Field(default="", max_length=2000)
    afgehandeld: bool = False       # alleen registreren: al opgelost ter plekke


def registreer(con, body: Registratie, g: dict) -> uuid.UUID:
    p = _project(con, body.project)
    cat = next((c for c in p["categorieen"] if c["sleutel"] == body.categorie), None)
    if cat is None:
        raise HTTPException(422, {"fout": "Onbekende categorie voor deze opdrachtgever."})
    tekst = f"[{cat['naam']}] {body.tekst.strip()}".strip()
    nieuw = con.execute(
        "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
        " type, prioriteit, locatie, tekst, categorie)"
        " values (%s, %s, %s, now(), 'medewerker', %s, 'club', %s, %s, %s, %s, %s, %s)"
        " on conflict (id) do nothing returning id",
        (body.id, p["opdrachtgever_id"], body.project, cat["sleutel"], g["id"], cat["type"], cat["prioriteit"],
         body.locatie.strip(), tekst, cat["sleutel"])).fetchone()
    if nieuw:   # hetzelfde id opnieuw (slecht bereik) is dezelfde melding
        con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, 'binnengekomen', %s)",
                    (body.id, g["id"], json.dumps({"categorie": cat["sleutel"]})))
        if body.afgehandeld:
            wie = {"id": str(g["id"]), "naam": g["naam"]}
            con.execute("update sak.melding set status = 'Opgelost',"
                        " in_behandeling = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now()),"
                        " opgelost = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'notitie', %s::text)"
                        " where id = %s", (wie["id"], wie["naam"], wie["id"], wie["naam"], "Ter plekke afgehandeld", body.id))
            con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, 'opgelost', %s)",
                        (body.id, g["id"], json.dumps({"notitie": "Ter plekke afgehandeld"})))
    return body.id


@router.post("/api/sak/registraties")
def registreer_meldkamer(body: Registratie, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return {"id": str(registreer(con, body, g))}


# ---------------------------------------------------------------- telling

class Telling(BaseModel):
    project: uuid.UUID
    totaalIn: int = Field(ge=0, le=100000)
    totaalUit: int = Field(ge=0, le=100000)


def _tel(con, body: Telling, g: dict) -> dict:
    _project(con, body.project)
    vorige = _telling(con, body.project)
    # Een handklikker telt alleen op. Lager dan de vorige keer is bijna altijd een
    # tikfout; weigeren met de vorige stand erbij, zodat de teller het ziet.
    if vorige and (body.totaalIn < vorige["in"] or body.totaalUit < vorige["uit"]):
        raise HTTPException(409, {"fout": f"Lager dan de vorige telling (in {vorige['in']}, uit {vorige['uit']}"
                                          f" om {vorige['tijd'][11:16]}). Klopt je klikker?"})
    con.execute("insert into sak.telling (project_id, totaal_in, totaal_uit, door) values (%s, %s, %s, %s)",
                (body.project, body.totaalIn, body.totaalUit, g["id"]))
    return _telling(con, body.project)


@router.post("/api/sak/telling")
def tel_meldkamer(body: Telling, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        return _tel(con, body, g)


# ---------------------------------------------------------------- evenement

class Info(BaseModel):
    datum: str = Field(default="", max_length=10)        # JJJJ-MM-DD, eerste dag
    einddatum: str = Field(default="", max_length=10)    # laatste dag bij een meerdaags feest
    open: str = Field(default="", max_length=5)          # UU:MM
    dicht: str = Field(default="", max_length=5)
    adres: str = Field(default="", max_length=200)
    bijzonderheden: str = Field(default="", max_length=2000)
    soort: str = "eenmalig"                              # eenmalig (feest) | doorlopend (vaste openingstijden)
    openingstijden: dict[str, dict[str, str]] = Field(default_factory=dict)   # {"vr": {"open": "23:00", "dicht": "05:00"}}


def schone_openingstijden(o: dict) -> dict:
    uit = {}
    for dag, t in (o or {}).items():
        if dag not in DAGEN:
            raise HTTPException(422, {"fout": f"Onbekende dag: {dag}. Gebruik ma, di, wo, do, vr, za, zo."})
        op, di = (t or {}).get("open", "").strip(), (t or {}).get("dicht", "").strip()
        if not op and not di:
            continue
        try:
            time.fromisoformat(op); time.fromisoformat(di)
        except ValueError:
            raise HTTPException(422, {"fout": f"Openingstijden {dag}: open en dicht als UU:MM."})
        uit[dag] = {"open": op, "dicht": di}
    return uit


@router.put("/api/sak/dashboard/{pid}/info")
def info_wijzigen(pid: uuid.UUID, body: Info, request: Request, g: dict = Depends(sak_gebruiker)):
    """Datum, open/dicht en de rest zijn pas laat bekend en veranderen
    (Boaz, 08-12-2026): de meldkamer past ze hier aan. Klant.json vult ze
    alleen in zolang ze leeg zijn (klanten.py)."""
    v = {k: getattr(body, k).strip() for k in Info.model_fields if k not in ("soort", "openingstijden")}
    if body.soort not in ("eenmalig", "doorlopend"):
        raise HTTPException(422, {"fout": "Soort is eenmalig of doorlopend."})
    v["soort"] = body.soort
    v["openingstijden"] = schone_openingstijden(body.openingstijden) if body.soort == "doorlopend" else {}
    try:
        dagen = [date.fromisoformat(v[k]) if v[k] else None for k in ("datum", "einddatum")]
        tijden = [time.fromisoformat(v[k]) if v[k] else None for k in ("open", "dicht")]
    except ValueError:
        raise HTTPException(422, {"fout": "Datum als JJJJ-MM-DD en tijden als UU:MM."})
    if dagen[1] and not dagen[0]:
        raise HTTPException(422, {"fout": "Vul eerst de eerste dag in."})
    if dagen[0] and dagen[1] and dagen[1] < dagen[0]:
        raise HTTPException(422, {"fout": "De laatste dag ligt vóór de eerste."})
    # Begin van de periode voor de statistiek: eerste dag + open, Nederlandse tijd.
    v["start"] = (datetime.combine(dagen[0], tijden[0] or time(0), AMSTERDAM).isoformat() if dagen[0] else "")
    with pool().connection() as con:
        _project(con, pid)
        con.execute("update ssot.project set info = %s where id = %s", (json.dumps(v), pid))
        _audit(con, g["id"], "evenement.info", _ip(request), project=str(pid), **v)
        con.execute("select pg_notify('melding', json_build_object('info', %s::text)::text)", (str(pid),))
    return dashboard(pid, g)
