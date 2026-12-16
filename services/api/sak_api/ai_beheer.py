"""De AI-agent op de Systeempagina: testen en de stille test (Boaz, 15-12-2026).

- De verbindingstest vraagt het ingestelde model om één voorstel voor een vast
  oefenbericht. Geen echte gegevens, er gaat niets naar een melder.
- De stille test draait de testset (ai/testset.json, 101 oefen- en verzonnen
  berichten) op de drie Claude-modellen, en op het ingestelde model als dat
  bij een andere aanbieder staat. Op de server, zodat de sleutel de server niet
  uit hoeft. Eén test tegelijk; de uitslag blijft in het geheugen tot de
  volgende test of een herstart, en de samenvatting staat in het auditlog.
  Kost geld bij de aanbieder, dus alleen na de code uit de authenticator-app.

Niets hiervan maakt een melding of raakt de meldkamer.
"""
import threading
import time
import uuid

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from pydantic import BaseModel

from . import ai_proef as proef
from . import taalmodel as tm
from .auth import _audit, _ip
from .db import pool
from .oefening import SCENARIO, STANDAARD_PLEKKEN
from .publiek import SOORTEN

router = APIRouter()

CLAUDE = list(proef.MODELLEN)    # haiku, sonnet, opus


def _context() -> tm.Context:
    """Een vaste lijst voor de verbindingstest: de knoppen van de meldpagina."""
    return tm.Context(soorten=[{"sleutel": k, "naam": v[0], "standaard_prioriteit": v[2]} for k, v in SOORTEN.items()],
                      plekken=STANDAARD_PLEKKEN)


def proefbericht() -> str:
    """Eén voorstel voor het eerste bericht van de generale repetitie."""
    try:
        model = tm.maak()
    except tm.NietIngesteld as e:
        raise RuntimeError(str(e))
    tekst = "OEFENING: " + SCENARIO[0][3]
    v, a = tm.voorstel(model, [tekst], "whatsapp", _context())
    if v is None:
        raise RuntimeError(a.fout or "geen antwoord")
    soort = SOORTEN.get(v.soort, (v.soort,))[0]
    return (f"{model.naam} antwoordde in {a.seconden:.1f} s op \"{tekst}\": {soort} · {v.plek} · {v.prioriteit}"
            + (f" ({len(v.correcties)} keer rechtgezet door SAK)" if v.correcties else "") + ".")


# ---------------------------------------------------------------- stille test

_slot = threading.Lock()
_stand: dict = {"stand": "leeg"}


def _modellen() -> list[tuple[str, tm.Taalmodel]]:
    from .sleutels import waarde
    uit = []
    if waarde("ANTHROPIC_API_KEY").strip():
        uit += [(m, tm.maak("anthropic", m)) for m in CLAUDE]
    aanbieder, model = waarde("AI_AANBIEDER").strip(), waarde("AI_MODEL").strip()
    if aanbieder and aanbieder != "anthropic" and model:
        uit.append((f"{aanbieder}: {model}", tm.maak(aanbieder, model)))
    return uit


def _draai(modellen: list[tuple[str, tm.Taalmodel]], ts: dict, door, ip: str) -> None:
    uitslag: dict[str, list[dict]] = {}
    try:
        totaal = len(modellen) * len(ts["items"])
        for naam, model in modellen:
            klaar_voor = sum(len(r) for r in uitslag.values())

            def bij(n, klaar_voor=klaar_voor):
                with _slot:
                    _stand["klaar"] = klaar_voor + n
            _stand["bezig_met"] = naam
            uitslag[naam] = proef.draai_model(model, ts, parallel=4, bij_elk=bij)
        verslag = proef.verslag(ts, uitslag)
        getoetst = proef.toets(ts, uitslag)        # poort en keuze alleen op het toetsdeel
        sam = {m: proef.samenvatting(r) for m, r in getoetst.items()}
        keuze, uitleg = proef.kies({m: [r["beoordeling"]["alles"] for r in rs] for m, rs in getoetst.items()})
        with _slot:
            _stand.update(stand="klaar", klaar=totaal, verslag=verslag, keuze=keuze, uitleg=uitleg, eind=time.time(),
                          modellen=[{"model": m, **s, "poort": proef.poort(s)} for m, s in sam.items()])
        with pool().connection() as con:
            _audit(con, door, "systeem.ai_proef", ip, keuze=keuze,
                   uitslag={m: {k: s[k] for k in ("alles_goed", "kern_goed", "meldingen", "p1_gemist", "kosten_dollar")}
                            for m, s in sam.items()})
    except Exception as e:     # een storing is een uitslag, geen hangende knop
        with _slot:
            _stand.update(stand="fout", fout=f"{type(e).__name__}: {e}"[:300], eind=time.time())


def _beheerder():
    from .sleutels import beheerder
    return beheerder


@router.get("/api/sak/systeem/ai/proef")
def lees(g: dict = Depends(_beheerder())):
    with _slot:
        return dict(_stand)


class Start(BaseModel):
    project: uuid.UUID | None = None     # met de werkinstructie en voorbeelden van dit project (ai_leren.py)


@router.post("/api/sak/systeem/ai/proef")
def start(request: Request, body: Start | None = None, sak_sessie: str | None = Cookie(default=None),
          g: dict = Depends(_beheerder())):
    from .sleutels import _moet_ontgrendeld
    _moet_ontgrendeld(sak_sessie)
    try:
        modellen = _modellen()
    except tm.NietIngesteld as e:
        raise HTTPException(409, {"fout": str(e)})
    if not modellen:
        raise HTTPException(409, {"fout": "Vul eerst de sleutel van Anthropic in, of kies een andere aanbieder met model "
                                          "en sleutel."})
    from . import ai_testset
    with pool().connection() as con:
        ts = ai_testset.aanvullen(con, proef.laad())     # plus wat de beheerder zelf invulde
    telling = None
    if body and body.project:
        from . import ai_leren
        with pool().connection() as con:
            if not con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone():
                raise HTTPException(404, {"fout": "Dat project bestaat niet."})
            ts, telling = ai_leren.testset(con, body.project, ts)
    with _slot:
        if _stand.get("stand") == "bezig":
            raise HTTPException(409, {"fout": "Er loopt al een stille test."})
        _stand.clear()
        _stand.update(stand="bezig", klaar=0, totaal=len(modellen) * len(ts["items"]), begin=time.time(),
                      modellen_bezig=[m for m, _ in modellen], project=str(body.project) if telling else None,
                      leren=telling)
    with pool().connection() as con:
        _audit(con, g["id"], "systeem.ai_proef_gestart", _ip(request), modellen=[m for m, _ in modellen],
               **({"project": str(body.project), **telling} if telling else {}))
    threading.Thread(target=_draai, args=(modellen, ts, g["id"], _ip(request)), daemon=True).start()
    with _slot:
        return dict(_stand)
