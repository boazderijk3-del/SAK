"""Testberichten zelf aanvullen (Boaz, 16-12-2026: "een grote en goede testset,
evt eentje waar ik ook veel dingen invul of meedenk").

De beheerder voegt op Systeem > AI-agent verzonnen berichten toe met het goede
antwoord erbij (indeling, soort, plek, prioriteit), plus een stijl en een deel
(oefen of toets). Ze tellen in de stille test naast ai/testset.json. De lijsten
van soorten en plekken zijn die van de testset, zodat het antwoord altijd te
kiezen is.
"""
import csv
import io
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError

from . import ai_proef as proef
from .auth import _audit, _ip
from .db import pool

router = APIRouter()

KANALEN = ("whatsapp", "meldpagina", "portolog", "eigen waarneming")


def _beheerder():
    from .sleutels import beheerder
    return beheerder


def items(con) -> list[dict]:
    """De eigen testberichten in de vorm van ai/testset.json."""
    rijen = con.execute("select * from sak.ai_testbericht order by nummer").fetchall()
    return [{"id": f"eigen-{r['nummer']}", "kanaal": r["kanaal"], "herkomst": f"zelf ingevuld {r['id']}",
             "stijl": r["stijl"], "deel": r["deel"], "berichten": list(r["berichten"]), "open_meldingen": [],
             "verwacht": {"indeling": r["indeling"], "soort": r["soort"], "plek": r["plek"],
                          "prioriteit": r["prioriteit"], "dubbel": "geen"},
             "opmerking": r["opmerking"]} for r in rijen]


def aanvullen(con, ts: dict) -> dict:
    eigen = items(con)
    return dict(ts, items=ts["items"] + eigen) if eigen else ts


def _overzicht(con) -> dict:
    ts = proef.laad()
    rijen = con.execute("select t.*, g.naam as door_naam from sak.ai_testbericht t"
                        " left join auth.gebruiker g on g.id = t.door order by t.nummer desc").fetchall()
    stijlen = sorted({i.get("stijl") for i in ts["items"] if i.get("stijl")} | {r["stijl"] for r in rijen})
    return {"soorten": ts["soorten"], "plekken": ts["plekken"], "kanalen": list(KANALEN), "stijlen": stijlen,
            "vast": len(ts["items"]),
            "eigen": [{"id": str(r["id"]), "nummer": r["nummer"], "berichten": list(r["berichten"]), "kanaal": r["kanaal"],
                       "indeling": r["indeling"], "soort": r["soort"], "plek": r["plek"], "prioriteit": r["prioriteit"],
                       "stijl": r["stijl"], "deel": r["deel"], "opmerking": r["opmerking"],
                       "gemaakt": r["gemaakt"].isoformat(), "door": r["door_naam"]} for r in rijen]}


@router.get("/api/sak/systeem/ai/testset")
def lees(g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        return _overzicht(con)


class Testbericht(BaseModel):
    berichten: list[str] = Field(min_length=1, max_length=6)
    kanaal: Literal["whatsapp", "meldpagina", "portolog", "eigen waarneming"]
    indeling: Literal["melding", "bericht", "routine"]
    soort: str = "geen"
    plek: str = "onbekend"
    prioriteit: Literal["P1", "P2", "P3"] | None = None
    stijl: str = Field(min_length=1, max_length=60)
    deel: Literal["oefen", "toets"] = "toets"
    opmerking: str = Field(default="", max_length=300)


def _controleer(body: Testbericht, ts: dict) -> str | None:
    """Dezelfde regels als de meldkamer; None als het klopt."""
    berichten = [b.strip() for b in body.berichten if b.strip()]
    if not berichten or any(len(b) > 2000 for b in berichten):
        return "Vul een bericht in (hooguit 2000 tekens per regel)."
    if body.indeling != "melding":
        return None
    soorten = {s["sleutel"]: s for s in ts["soorten"]}
    if body.soort != "geen" and body.soort not in soorten:
        return "Kies een soort uit de lijst."
    if body.plek != "onbekend" and body.plek not in ts["plekken"]:
        return "Kies een plek uit de lijst."
    if body.prioriteit is None:
        return "Kies de prioriteit."
    if body.soort != "geen" and "P123".index(body.prioriteit[1]) > "P123".index(soorten[body.soort]["standaard_prioriteit"][1]):
        # nooit onder de standaard van de soort
        return f"{soorten[body.soort]['naam']} is minstens {soorten[body.soort]['standaard_prioriteit']}."
    return None


def _bewaar(con, body: Testbericht, door) -> uuid.UUID:
    melding = body.indeling == "melding"
    tid = uuid.uuid4()
    con.execute("insert into sak.ai_testbericht (id, berichten, kanaal, indeling, soort, plek, prioriteit, stijl, deel,"
                " opmerking, door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (tid, [b.strip() for b in body.berichten if b.strip()], body.kanaal, body.indeling,
                 body.soort if melding else "geen", body.plek if melding else "onbekend",
                 body.prioriteit if melding else None, body.stijl.strip(), body.deel, body.opmerking.strip(), door))
    return tid


@router.post("/api/sak/systeem/ai/testset")
def voeg_toe(body: Testbericht, request: Request, g: dict = Depends(_beheerder())):
    fout = _controleer(body, proef.laad())
    if fout:
        raise HTTPException(422, {"fout": fout})
    with pool().connection() as con:
        tid = _bewaar(con, body, g["id"])
        _audit(con, g["id"], "systeem.ai_testbericht", _ip(request), id=str(tid), toegevoegd=True)
        return _overzicht(con)


class Plak(BaseModel):
    tekst: str = Field(min_length=1, max_length=200_000)
    toevoegen: bool = False


KOLOMMEN = ("bericht", "kanaal", "indeling", "soort", "plek", "prioriteit", "stijl", "deel", "opmerking")


def _lees_tabel(t: str):
    """Geplakt uit Google Sheets (tabs) of een CSV, met de kopregel van het sjabloon."""
    regels = t.splitlines()
    kop = regels[0] if regels else ""
    scheiding = "\t" if "\t" in kop else (";" if kop.count(";") > kop.count(",") else ",")
    rijen = list(csv.reader(io.StringIO(t), delimiter=scheiding))
    if not rijen:
        return None
    kop = [k.strip().lower() for k in rijen[0]]
    if "bericht" not in kop:
        return None
    uit = []
    for r in rijen[1:]:
        if not any(c.strip() for c in r):
            continue
        x = {k: (r[i].strip() if i < len(r) else "") for i, k in enumerate(kop) if k in KOLOMMEN}
        tekst = x.pop("bericht", "")
        x["berichten"] = tekst.replace(" // ", "\n").replace(" | ", "\n").split("\n")
        for k in ("kanaal", "deel"):
            if not x.get(k):
                x.pop(k, None)
        x["indeling"] = (x.get("indeling") or "melding").lower()
        if not x.get("soort"):
            x["soort"] = "geen"
        if not x.get("plek"):
            x["plek"] = "onbekend"
        if not x.get("prioriteit"):
            x["prioriteit"] = None
        uit.append(x)
    return uit


def _lees_plak(tekst: str):
    """Een JSON-lijst (mag in ```json staan) of een tabel uit Google Sheets/CSV."""
    t = tekst.strip()
    if "```" in t:
        t = t.split("```")[1]
        t = t[4:] if t.lower().startswith("json") else t
        t = t.strip()
    if not t.startswith("[") and not t.startswith("{"):
        return _lees_tabel(t)
    begin, eind = t.find("["), t.rfind("]")
    if begin < 0 or eind < begin:
        return None
    try:
        lijst = json.loads(t[begin:eind + 1])
    except ValueError:
        return None
    return lijst if isinstance(lijst, list) else None


def _naar_testbericht(x, ts: dict) -> Testbericht:
    if not isinstance(x, dict):
        raise ValueError("geen object")
    x = dict(x)
    if isinstance(x.get("berichten"), str):
        x["berichten"] = [r for r in x["berichten"].split("\n")]
    namen = {s["naam"].lower(): s["sleutel"] for s in ts["soorten"]} | {s["sleutel"].lower(): s["sleutel"] for s in ts["soorten"]}
    if isinstance(x.get("soort"), str):
        x["soort"] = namen.get(x["soort"].strip().lower(), x["soort"].strip())
    plekken = {p.lower(): p for p in ts["plekken"]}
    if isinstance(x.get("plek"), str):
        x["plek"] = plekken.get(x["plek"].strip().lower(), x["plek"].strip())
    if isinstance(x.get("prioriteit"), str):
        x["prioriteit"] = x["prioriteit"].strip().upper() or None
    for k in ("kanaal", "indeling", "deel"):
        if isinstance(x.get(k), str):
            x[k] = x[k].strip().lower()
    x.setdefault("kanaal", "whatsapp")
    x.setdefault("deel", "toets")
    return Testbericht.model_validate(x)


@router.post("/api/sak/systeem/ai/testset/plak")
def plak(body: Plak, request: Request, g: dict = Depends(_beheerder())):
    """Een hele lijst tegelijk. Eerst controleren (toevoegen=false), dan alleen de goede toevoegen."""
    ts = proef.laad()
    lijst = _lees_plak(body.tekst)
    if lijst is None:
        raise HTTPException(422, {"fout": "Hier staat geen lijst in. Plak de rijen uit het sjabloon mét de kopregel (bericht, kanaal, …), of een JSON-lijst van [ tot ]."})
    if not lijst or len(lijst) > 200:
        raise HTTPException(422, {"fout": "Plak 1 tot 200 testberichten tegelijk."})
    with pool().connection() as con:
        bekend = {tuple(i["berichten"]) for i in aanvullen(con, ts)["items"]}
        goed, fouten = [], []
        for n, x in enumerate(lijst, 1):
            try:
                tb = _naar_testbericht(x, ts)
            except (ValueError, ValidationError) as e:
                veld = e.errors()[0]["loc"][0] if isinstance(e, ValidationError) and e.errors()[0]["loc"] else ""
                fouten.append({"nr": n, "fout": f"{veld}: klopt niet of ontbreekt" if veld else "geen testbericht"})
                continue
            fout = _controleer(tb, ts)
            sleutel = tuple(b.strip() for b in tb.berichten if b.strip())
            if not fout and sleutel in bekend:
                fout = "staat al in de testset"
            if fout:
                fouten.append({"nr": n, "fout": fout, "bericht": " / ".join(sleutel)[:120]})
            else:
                bekend.add(sleutel)
                goed.append(tb)
        toegevoegd = 0
        if body.toevoegen and goed:
            for tb in goed:
                _bewaar(con, tb, g["id"])
            toegevoegd = len(goed)
            _audit(con, g["id"], "systeem.ai_testbericht", _ip(request), toegevoegd=True, geplakt=toegevoegd)
        return {"goed": len(goed), "fouten": fouten, "toegevoegd": toegevoegd,
                "overzicht": _overzicht(con) if toegevoegd else None}


@router.delete("/api/sak/systeem/ai/testset/{tid}")
def weg(tid: uuid.UUID, request: Request, g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        r = con.execute("delete from sak.ai_testbericht where id = %s returning berichten", (tid,)).fetchone()
        if not r:
            raise HTTPException(404, {"fout": "Dat testbericht bestaat niet (meer)."})
        _audit(con, g["id"], "systeem.ai_testbericht", _ip(request), id=str(tid), toegevoegd=False, berichten=list(r["berichten"]))
        return _overzicht(con)
