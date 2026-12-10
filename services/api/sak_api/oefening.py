"""Generale repetitie: een oefenscenario (pilot, 08-12-2026).

Voor de dry run op locatie: met één knop stuurt de server over een gekozen tijd
(standaard 30 minuten) zeven realistische meldingen naar de meldkamer, alsof ze
via de publieke meldpagina binnenkomen. Het team oefent dan het hele pad:
aannemen, uitzetten, ontvangen op de telefoon, ter plaatse, afhandelen,
incident en verslag, overdragen van een onveilige situatie. Twee keer dezelfde
nooduitgang, zodat het klantrapport een terugkerend knelpunt laat zien.

Elke tekst begint met "OEFENING". Draai het bij voorkeur in een eigen
oefenopdracht (Beheer → Opdrachten), dan blijven de cijfers van het echte
evenement schoon. Stappen staan in de database: een herstart van de server
slaat niets over en stuurt niets dubbel (het stap-id is het melding-id).
"""
import asyncio
import json
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip
from .db import pool
from .personeelsbeheer import beheer_gebruiker
from .publiek import SOORTEN

router = APIRouter()

# (deel van de duur, soort op de meldpagina, welke plek, tekst)
SCENARIO = [
    (0.05, "Onwel", 0, "Iemand is flauwgevallen bij de bar, is weer bij maar erg wit."),
    (0.15, "Onveilige situatie", 1, "De nooduitgang staat vol met lege kratten."),
    (0.30, "Ruzie of agressie", 2, "Twee jongens duwen elkaar, het loopt op. Een heeft een wit shirt."),
    (0.45, "Lastiggevallen", 0, "Een meisje wordt steeds aangeraakt door een jongen met een blauwe pet."),
    (0.60, "Iets in een drankje", 3, "Mijn vriendin voelt zich ineens heel raar na één drankje."),
    (0.75, "Onveilige situatie", 1, "Weer kratten voor de nooduitgang, je kunt er niet langs."),
    (0.90, "Onwel", 3, "Iemand heeft overgegeven bij de toiletten en kan niet meer staan."),
]
STANDAARD_PLEKKEN = ["Bar", "Nooduitgang achter", "Dansvloer", "Toiletten"]


def _plekken(con, pid) -> list[str]:
    """De plekken van de meldpagina, anders de posities, anders een vaste lijst."""
    r = con.execute("select t.waarden->'plekken' as p from ssot.project pr join sak.thema t on t.opdrachtgever_id = pr.opdrachtgever_id"
                    " where pr.id = %s", (pid,)).fetchone()
    lijst = [x.strip() for x in ((r or {}).get("p") or []) if isinstance(x, str) and x.strip()]
    lijst += [x["naam"] for x in con.execute("select naam from sak.positie where project_id = %s and actief order by naam", (pid,)).fetchall()]
    lijst = list(dict.fromkeys(lijst))
    return lijst + [x for x in STANDAARD_PLEKKEN if x not in lijst][:max(0, 4 - len(lijst))]


def _stand(con, pid) -> dict | None:
    o = con.execute("select o.*, g.naam from sak.oefening o join auth.gebruiker g on g.id = o.door"
                    " where o.project_id = %s order by o.gestart desc limit 1", (pid,)).fetchone()
    if o is None:
        return None
    stappen = con.execute("select s.*, m.nummer from sak.oefen_stap s left join sak.melding m on m.id = s.id"
                          " where s.oefening_id = %s order by s.tijd", (o["id"],)).fetchall()
    return {"id": str(o["id"]), "gestart": o["gestart"].isoformat(), "door": o["naam"], "duurMin": o["duur_min"],
            "gestopt": o["gestopt"],
            "loopt": o["gestopt"] is None and any(s["verstuurd"] is None for s in stappen),
            "stappen": [{"tijd": s["tijd"].isoformat(), "soort": SOORTEN[s["sub"]][0], "locatie": s["locatie"],
                         "verstuurd": s["verstuurd"].isoformat() if s["verstuurd"] else None,
                         "melding": f"M-{s['nummer']:04d}" if s["nummer"] else None} for s in stappen]}


@router.get("/api/sak/beheer/{pid}/oefening")
def stand(pid: uuid.UUID, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        return {"oefening": _stand(con, pid)}


class Start(BaseModel):
    duur: int = Field(default=30, ge=5, le=180)


@router.post("/api/sak/beheer/{pid}/oefening")
def starten(pid: uuid.UUID, body: Start, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        if con.execute("select 1 from ssot.project where id = %s", (pid,)).fetchone() is None:
            raise HTTPException(404, {"fout": "Dit project bestaat niet."})
        al = _stand(con, pid)
        if al and al["loopt"]:
            raise HTTPException(409, {"fout": "Er loopt al een oefening. Stop die eerst."})
        oid = uuid.uuid4()
        nu = con.execute("select now() as t").fetchone()["t"]
        con.execute("insert into sak.oefening (id, project_id, door, duur_min) values (%s, %s, %s, %s)",
                    (oid, pid, g["id"], body.duur))
        plek = _plekken(con, pid)
        for deel, sub, p, tekst in SCENARIO:
            con.execute("insert into sak.oefen_stap (id, oefening_id, tijd, sub, locatie, tekst) values (%s, %s, %s, %s, %s, %s)",
                        (uuid.uuid4(), oid, nu + timedelta(seconds=round(deel * body.duur * 60)), sub, plek[p % len(plek)], tekst))
        _audit(con, g["id"], "oefening.gestart", _ip(request), project=str(pid), duur=body.duur)
    versturen()   # de eerste kan meteen al aan de beurt zijn
    with pool().connection() as con:
        return {"oefening": _stand(con, pid)}


@router.post("/api/sak/beheer/{pid}/oefening/stoppen")
def stoppen(pid: uuid.UUID, request: Request, g: dict = Depends(beheer_gebruiker)):
    with pool().connection() as con:
        r = con.execute("update sak.oefening set gestopt = jsonb_build_object('naam', %s::text, 'tijd', now())"
                        " where project_id = %s and gestopt is null returning id", (g["naam"], pid)).fetchall()
        if r:
            _audit(con, g["id"], "oefening.gestopt", _ip(request), project=str(pid))
        return {"oefening": _stand(con, pid)}


def versturen() -> int:
    """Alles wat aan de beurt is, als melding via de meldpagina. Geeft het aantal."""
    n = 0
    with pool().connection() as con:
        stappen = con.execute(
            "select s.*, o.project_id, p.opdrachtgever_id from sak.oefen_stap s join sak.oefening o on o.id = s.oefening_id"
            " join ssot.project p on p.id = o.project_id"
            " where s.verstuurd is null and s.tijd <= now() and o.gestopt is null order by s.tijd for update of s skip locked").fetchall()
        for s in stappen:
            titel, type_, prio = SOORTEN[s["sub"]]
            nieuw = con.execute(
                "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats,"
                " type, prioriteit, locatie, tekst, contact, kanaal, categorie) values (%s, %s, %s, now(), 'publiek', %s, 'club', %s, %s, %s, %s, %s, 'website',"
                "   (select coalesce((select c->>'sleutel' from sak.instelling i, jsonb_array_elements(i.categorieen) c"
                "     where i.opdrachtgever_id = %s and c->'publiek' ? %s limit 1), 'p-' || %s)))"
                " on conflict (id) do nothing returning id",
                (s["id"], s["opdrachtgever_id"], s["project_id"], s["sub"], type_, prio, s["locatie"],
                 f"[{titel}] OEFENING · {s['tekst']}", json.dumps({"anon": True}), s["opdrachtgever_id"], s["sub"], s["sub"])).fetchone()
            if nieuw:
                con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'binnengekomen', %s)",
                            (s["id"], json.dumps({"bron": "publiek", "oefening": str(s["oefening_id"])})))
                n += 1
            con.execute("update sak.oefen_stap set verstuurd = now() where id = %s", (s["id"],))
    return n


async def lus(stop: asyncio.Event, elke_s: float = 5.0) -> None:
    while not stop.is_set():
        try:
            await asyncio.to_thread(versturen)
        except Exception as e:   # een oefening mag de dienst nooit laten vallen
            print("oefening mislukt:", repr(e), flush=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=elke_s)
        except asyncio.TimeoutError:
            pass
