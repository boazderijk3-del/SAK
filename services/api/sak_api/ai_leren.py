"""De AI inleren (Boaz, 15-12-2026: "instructie + leren van correcties").

- Werkinstructie per project: de beheerder schrijft in gewone taal wat de AI
  hier moet weten. Gaat mee met elke vraag (taalmodel.systeem).
- Voorbeelden: wat de meldkamer zelf indeelde, het label komt dus van een mens.
  * een WhatsApp-gesprek dat de meldkamer indeelde (melding, informatie, bericht);
    bij een melding tellen soort, plek en prioriteit zoals ze NU op de melding
    staan, dus mét latere verbeteringen van de centralist;
  * een melding van de meldpagina waarvan de meldkamer de soort veranderde: de
    melder koos een knop, de centralist zette het recht. Dat is een correctie.
  Niets wordt gekopieerd: de voorbeelden worden gelezen uit sak.gesprek en
  sak.melding, met hun id. Geanonimiseerde gesprekken en meldingen tellen niet
  meer mee. De beheerder kan een voorbeeld uitzetten (sak.ai_voorbeeld_uit).
- Per bericht gaan de vijf meest gelijkende voorbeelden mee (taalmodel.kies_voorbeelden).
- De stille test kan de instructie en voorbeelden van een project meenemen; de
  voorbeelden die in de lijsten van de testset passen, worden dan ook extra
  testberichten (zonder zichzelf als voorbeeld). Zo groeit de testset vanzelf.

Een eigen model trainen (ML) komt pas na de pilot, als er een paar honderd
voorbeelden zijn (docs/ai-meldingen.md).
"""
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import soorten as soorten_mod
from .auth import _audit, _ip
from .db import pool

router = APIRouter()

MAX_VOORBEELDEN = 500


def _beheerder():
    from .sleutels import beheerder
    return beheerder


def instructie(con, project_id) -> str:
    r = con.execute("select tekst from sak.ai_instructie where project_id = %s", (project_id,)).fetchone()
    return r["tekst"] if r else ""


def _soorten(con, project_id) -> list[dict]:
    r = con.execute("select coalesce(i.categorieen, '[]'::jsonb) as c from ssot.project p"
                    " left join sak.instelling i on i.opdrachtgever_id = p.opdrachtgever_id where p.id = %s",
                    (project_id,)).fetchone()
    return soorten_mod.lijst(r["c"] if r else [])


def voorbeelden(con, project_id) -> list[dict]:
    """Nieuwste eerst. Elk voorbeeld draagt zijn bron en id (herkomst), en 'uit' als
    de beheerder het heeft uitgezet."""
    namen = {s["sleutel"]: s["naam"] for s in _soorten(con, project_id)}
    gesprekken = con.execute(
        "select g.id, g.soort as indeling, g.gemaakt as tijd, m.nummer, m.categorie, m.locatie, m.prioriteit,"
        " array(select b.tekst from sak.gesprek_bericht b where b.gesprek_id = g.id and b.richting = 'in'"
        # Alleen wat er lag toen de meldkamer indeelde: dat is wat het label zegt.
        "       and b.tijd <= coalesce(g.ingedeeld, 'infinity'::timestamptz) order by b.tijd limit 5) as berichten,"
        " exists(select 1 from sak.ai_voorbeeld_uit u where u.bron = 'gesprek' and u.bron_id = g.id) as uit"
        " from sak.gesprek g left join sak.melding m on m.id = g.melding_id"
        " where g.project_id = %s and g.kanaal = 'whatsapp' and g.soort is not null and g.geanonimiseerd is null"
        "   and (g.soort <> 'melding' or (m.categorie is not null and m.geanonimiseerd is null))"
        "   and not exists (select 1 from sak.ai_voorstel v where v.gesprek_id = g.id and v.genegeerd_reden = 'vals')"
        " order by g.gemaakt desc limit %s", (project_id, MAX_VOORBEELDEN)).fetchall()
    meldingen = con.execute(
        "select m.id, m.tijd, m.nummer, m.categorie, m.locatie, m.prioriteit, m.tekst,"
        " exists(select 1 from sak.ai_voorbeeld_uit u where u.bron = 'melding' and u.bron_id = m.id) as uit"
        " from sak.melding m"
        " where m.project_id = %s and m.bron = 'publiek' and m.geanonimiseerd is null and m.categorie is not null"
        "   and m.tekst <> '' and coalesce(m.afgewezen->>'reden', '') <> 'vals'"
        "   and exists(select 1 from sak.melding_log l where l.melding_id = m.id and l.actie = 'soort')"
        " order by m.tijd desc limit %s", (project_id, MAX_VOORBEELDEN)).fetchall()
    # Valse meldingen (Boaz 18-12-2026): wat de meldkamer afwees als grap, zodat het model
    # weet dat zulke berichten de meldkamer niet hoeven te bezighouden. Het model wijst zelf
    # niets af; het voorbeeld staat er met wat de mens besloot.
    vals = con.execute(
        "select m.id, m.tijd, m.nummer, m.tekst, null::uuid[] as ids,"
        " exists(select 1 from sak.ai_voorbeeld_uit u where u.bron = 'melding' and u.bron_id = m.id) as uit"
        " from sak.melding m where m.project_id = %s and m.afgewezen->>'reden' = 'vals' and m.geanonimiseerd is null"
        "   and m.tekst <> ''"
        " union all"
        " select v.gesprek_id, v.gemaakt, null, null, v.bericht_ids,"
        " exists(select 1 from sak.ai_voorbeeld_uit u where u.bron = 'gesprek' and u.bron_id = v.gesprek_id)"
        " from sak.ai_voorstel v join sak.gesprek gs on gs.id = v.gesprek_id"
        " where v.project_id = %s and v.genegeerd_reden = 'vals' and gs.geanonimiseerd is null"
        " order by 2 desc limit %s", (project_id, project_id, MAX_VOORBEELDEN)).fetchall()
    uit = []
    for r in vals:
        teksten = [r["tekst"]] if r["tekst"] else [b["tekst"] for b in con.execute(
            "select tekst from sak.gesprek_bericht where id = any(%s) order by tijd", (list(r["ids"] or []),)).fetchall()]
        if teksten:
            uit.append({"bron": "melding" if r["tekst"] else "gesprek", "id": str(r["id"]),
                        "kanaal": "meldpagina" if r["tekst"] else "whatsapp", "tijd": r["tijd"].isoformat(),
                        "berichten": teksten, "indeling": "vals", "vals": True, "nummer": r["nummer"], "soort": None,
                        "soort_naam": None, "plek": None, "prioriteit": None, "uit": r["uit"]})
    for r in gesprekken:
        if not r["berichten"]:
            continue
        melding = r["indeling"] == "melding"
        uit.append({"bron": "gesprek", "id": str(r["id"]), "kanaal": "whatsapp", "tijd": r["tijd"].isoformat(),
                    "berichten": list(r["berichten"]), "indeling": r["indeling"], "nummer": r["nummer"],
                    "soort": r["categorie"] if melding else None,
                    "soort_naam": namen.get(r["categorie"], r["categorie"]) if melding else None,
                    "plek": (r["locatie"] or "") if melding else None,
                    "prioriteit": r["prioriteit"] if melding else None, "uit": r["uit"]})
    for r in meldingen:
        uit.append({"bron": "melding", "id": str(r["id"]), "kanaal": "meldpagina", "tijd": r["tijd"].isoformat(),
                    "berichten": [r["tekst"]], "indeling": "melding", "nummer": r["nummer"], "soort": r["categorie"],
                    "soort_naam": namen.get(r["categorie"], r["categorie"]), "plek": r["locatie"] or "",
                    "prioriteit": r["prioriteit"], "uit": r["uit"]})
    uit.sort(key=lambda v: v["tijd"], reverse=True)
    return uit[:MAX_VOORBEELDEN]


def testset(con, project_id, ts: dict) -> tuple[dict, dict]:
    """De testset aangevuld met de instructie en voorbeelden van het project.
    Geeft (testset, telling)."""
    vb = [v for v in voorbeelden(con, project_id) if not v["uit"]]
    plekken = {p.lower(): p for p in ts["plekken"]}
    soorten = {s["sleutel"] for s in ts["soorten"]}
    extra = []
    for v in vb:
        if v["indeling"] == "melding":
            plek = plekken.get((v["plek"] or "").strip().lower())
            if not plek or v["soort"] not in soorten:
                continue          # past niet in de lijsten van de testset: wel voorbeeld, geen testbericht
            verwacht = {"indeling": "melding", "soort": v["soort"], "plek": plek, "prioriteit": v["prioriteit"], "dubbel": "geen"}
        elif v["indeling"] == "bericht":
            verwacht = {"indeling": "bericht", "soort": "geen", "plek": "onbekend", "prioriteit": "P3", "dubbel": "geen"}
        else:
            continue              # informatie hoort bij een melding die in de test niet open staat
        extra.append({"id": f"vb-{v['nummer'] or v['id'][:8]}", "kanaal": v["kanaal"], "herkomst": f"{v['bron']} {v['id']}",
                      "berichten": v["berichten"], "open_meldingen": [], "verwacht": verwacht, "voorbeeld_id": v["id"],
                      "opmerking": "ingedeeld door de meldkamer"})
    tekst = instructie(con, project_id)
    nieuw = dict(ts, instructie=tekst, voorbeelden=vb, items=ts["items"] + extra,
                 herkomst=(f"Met de werkinstructie en {len(vb)} voorbeelden van het project; {len(extra)} daarvan zijn "
                           "echte berichten die ook als testbericht meetellen (zonder telefoonnummers, e-mailadressen "
                           "en naam van de melder)."))
    return nieuw, {"voorbeelden": len(vb), "extra_testberichten": len(extra), "instructie": bool(tekst.strip())}


def _project(con, pid: uuid.UUID, g: dict | None = None) -> None:
    from .veld import binnen
    if g is not None:
        binnen(g, pid)   # de eigen ruimte (ruimte.py)
    if not con.execute("select 1 from ssot.project where id = %s", (pid,)).fetchone():
        raise HTTPException(404, {"fout": "Dat project bestaat niet."})


@router.get("/api/sak/systeem/ai/leren")
def lees(project: uuid.UUID, g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        _project(con, project)
        r = con.execute("select a.tekst, a.bijgewerkt, g.naam as door from sak.ai_instructie a"
                        " left join auth.gebruiker g on g.id = a.bijgewerkt_door where a.project_id = %s", (project,)).fetchone()
        vb = voorbeelden(con, project)
    return {"instructie": {"tekst": r["tekst"], "bijgewerkt": r["bijgewerkt"].isoformat(), "door": r["door"]} if r else None,
            "voorbeelden": vb, "gebruikt": sum(1 for v in vb if not v["uit"])}


class Instructie(BaseModel):
    project: uuid.UUID
    tekst: str = Field(max_length=4000)


@router.put("/api/sak/systeem/ai/instructie")
def bewaar(body: Instructie, request: Request, g: dict = Depends(_beheerder())):
    tekst = body.tekst.strip()
    with pool().connection() as con:
        _project(con, body.project, g)
        oud = instructie(con, body.project)
        if tekst:
            con.execute("insert into sak.ai_instructie (project_id, tekst, bijgewerkt_door) values (%s, %s, %s)"
                        " on conflict (project_id) do update set tekst = excluded.tekst, bijgewerkt = now(),"
                        " bijgewerkt_door = excluded.bijgewerkt_door", (body.project, tekst, g["id"]))
        else:
            con.execute("delete from sak.ai_instructie where project_id = %s", (body.project,))
        # Wat de AI te horen krijgt verandert: oud en nieuw in het logboek.
        _audit(con, g["id"], "systeem.ai_instructie", _ip(request), project=str(body.project), oud=oud, nieuw=tekst)
    return lees(body.project, g)


class Gebruik(BaseModel):
    project: uuid.UUID
    bron: Literal["gesprek", "melding"]
    id: uuid.UUID
    gebruiken: bool


@router.post("/api/sak/systeem/ai/voorbeeld")
def gebruik(body: Gebruik, request: Request, g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        _project(con, body.project, g)
        tabel = "sak.gesprek" if body.bron == "gesprek" else "sak.melding"
        if not con.execute(f"select 1 from {tabel} where id = %s and project_id = %s", (body.id, body.project)).fetchone():
            raise HTTPException(404, {"fout": "Dat voorbeeld hoort niet bij dit project."})
        if body.gebruiken:
            con.execute("delete from sak.ai_voorbeeld_uit where bron = %s and bron_id = %s", (body.bron, body.id))
        else:
            con.execute("insert into sak.ai_voorbeeld_uit (bron, bron_id, project_id, door) values (%s, %s, %s, %s)"
                        " on conflict do nothing", (body.bron, body.id, body.project, g["id"]))
        _audit(con, g["id"], "systeem.ai_voorbeeld", _ip(request), project=str(body.project), bron=body.bron,
               id=str(body.id), gebruiken=body.gebruiken)
    return lees(body.project, g)
