"""De openbare meldkaart (docs/handoff/sak/10-meldkaart.md), met de drie
niveaus van Boaz (09-12-2026): rauw, verifieerbaar, bevestigd.

De server stuurt NOOIT losse meldingen naar buiten, alleen blokken van ongeveer
150 bij 150 meter. Geen tijden, geen teksten, geen namen.

Boaz (09-12-2026, beslissingen.md #15): elke melding telt mee in haar blok, ook
een blok met maar één melding, met de drie niveaus. Hij wil niet laten zien
waar iemand NET alleen liep. Op zijn keuze (09-12, 06:16) staat een melding er
direct op, alleen in haar blok van ~150 m; de kaart ververst om de vijf minuten.
VERTRAGING_UUR blijft als knop: zet je hem hoger, dan wachten blokken én tellers.

De uitkomst wordt vijf minuten bewaard: hoeveel mensen er ook kijken, de
database krijgt één vraag per vijf minuten per filter. Zo raakt drukte op de
publieke site de meldkamer niet.
"""
import threading
import time
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Response

from .db import pool
from .publiek import SOORTEN

router = APIRouter(prefix="/api/kaart")

# Raster uit 10-…: cel-index i = floor(lat / 0,00135), j = floor(lng / 0,00219).
CEL_LAT = 0.00135
CEL_LNG = 0.00219
DREMPEL = 1
VERTRAGING_UUR = 0
PERIODES = (30, 90, 365)
NIVEAUS = {1: "rauw", 2: "verifieerbaar", 3: "bevestigd"}
# "Iemand is onwel" hoort niet op een openbare kaart (10-…, filters).
KAART_SOORTEN = [k for k in SOORTEN if k != "Onwel"]
BEWAAR = 300

_cache: dict[tuple, tuple[float, dict]] = {}
_slot = threading.Lock()


def _bereken(dagen: int, niveau: int, soort: str | None) -> dict:
    waar = ["m.bron = 'publiek'", "m.status <> 'Afgewezen'", "m.hoort_bij is null", "m.soort <> 'Onwel'",
            "m.tijd > now() - make_interval(days => %s)",
            "m.tijd <= now() - make_interval(hours => %s)",
            # Oefenmeldingen van de generale repetitie tellen nergens mee.
            "not exists (select 1 from sak.oefen_stap s where s.id = m.id)"]
    args: list = [dagen, VERTRAGING_UUR]
    if soort:
        waar.append("m.soort = %s")
        args.append(soort)
    sql = ("select floor(m.geo_lat / %s)::int as i, floor(m.geo_lng / %s)::int as j, m.soort,"
           " case when m.bevestigd is not null then 3 when m.verifieerbaar then 2 else 1 end as niveau,"
           " count(*)::int as n"
           " from sak.melding m where " + " and ".join(waar) + " group by 1, 2, 3, 4")
    with pool().connection() as con:
        rijen = con.execute(sql, [CEL_LAT, CEL_LNG, *args]).fetchall()

    totaal = op_straat = 0
    per_soort: dict[str, int] = {}
    per_niveau = {v: 0 for v in NIVEAUS.values()}
    cellen: dict[tuple[int, int], dict] = {}
    for r in rijen:
        if r["niveau"] < niveau:
            continue
        n = r["n"]
        totaal += n
        per_soort[r["soort"]] = per_soort.get(r["soort"], 0) + n
        per_niveau[NIVEAUS[r["niveau"]]] += n
        if r["i"] is None:
            continue
        op_straat += n
        c = cellen.setdefault((r["i"], r["j"]), {"aantal": 0, "niveaus": {v: 0 for v in NIVEAUS.values()},
                                                 "soorten": {}})
        c["aantal"] += n
        c["niveaus"][NIVEAUS[r["niveau"]]] += n
        c["soorten"][r["soort"]] = c["soorten"].get(r["soort"], 0) + n

    def soorten(d: dict[str, int], max_: int | None = None) -> list[dict]:
        lijst = sorted(d.items(), key=lambda kv: (-kv[1], KAART_SOORTEN.index(kv[0]) if kv[0] in KAART_SOORTEN else 99))
        return [{"sub": k, "titel": SOORTEN[k][0] if k in SOORTEN else k, "aantal": v} for k, v in lijst[:max_]]

    uit_cellen = []
    for (i, j), c in sorted(cellen.items(), key=lambda kv: -kv[1]["aantal"]):
        if c["aantal"] < DREMPEL:
            continue
        uit_cellen.append({
            "id": f"{i}:{j}",
            "zuid": round(i * CEL_LAT, 6), "west": round(j * CEL_LNG, 6),
            "noord": round((i + 1) * CEL_LAT, 6), "oost": round((j + 1) * CEL_LNG, 6),
            "aantal": c["aantal"], "niveaus": c["niveaus"], "top": soorten(c["soorten"], 3),
        })
    return {
        "dagen": dagen, "niveau": niveau, "soort": soort, "drempel": DREMPEL, "vertragingUur": VERTRAGING_UUR,
        "totaal": totaal, "opStraat": op_straat, "blokken": len(uit_cellen),
        "perSoort": soorten(per_soort), "perNiveau": per_niveau, "cellen": uit_cellen,
        "soorten": [{"sub": k, "titel": SOORTEN[k][0]} for k in KAART_SOORTEN],
        "ververst": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }


def kaart_gegevens(dagen: int = 90, niveau: int = 1, soort: str | None = None) -> dict:
    sleutel = (dagen, niveau, soort)
    nu = time.monotonic()
    with _slot:
        hit = _cache.get(sleutel)
        if hit and nu - hit[0] < BEWAAR:
            return hit[1]
    d = _bereken(dagen, niveau, soort)
    with _slot:
        _cache[sleutel] = (nu, d)
    return d


@router.get("")
def kaart(response: Response, dagen: int = 90, niveau: int = 1, soort: str | None = None):
    if dagen not in PERIODES:
        raise HTTPException(422, {"fout": "Kies 30, 90 of 365 dagen."})
    if niveau not in NIVEAUS:
        raise HTTPException(422, {"fout": "Kies niveau 1, 2 of 3."})
    if soort is not None and soort not in KAART_SOORTEN:
        raise HTTPException(422, {"fout": "Onbekende soort."})
    # Openbaar en zonder koekje: de losse website (een ander adres) mag hem lezen.
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Cache-Control"] = f"public, max-age={BEWAAR}"
    return kaart_gegevens(dagen, niveau, soort)
