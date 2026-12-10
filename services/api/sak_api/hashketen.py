"""Hashketen over de logboeken (audit 22, Boaz 10-12-2026).

De database bouwt de keten zelf bij elke nieuwe regel (migratie 027): elke
regel draagt de hash van de vorige regel van dezelfde melding of hetzelfde
incident. Dit bestand controleert hem: is er achteraf iets veranderd of
weggehaald, dan klopt een hash niet meer of mist er een volgnummer.

Met de hand: `python -m sak_api.hashketen` controleert alles.

Nog niet: een externe tijdstempel (RFC 3161) op de kop van de keten. Dat
vraagt een gekozen tijdstempeldienst en uitgaand verkeer vanaf de server; het
staat OPEN tot na de pilot.
"""
import uuid

from .db import pool

TABELLEN = {"melding": ("sak.melding_log", "melding_id"), "incident": ("sak.incident_log", "incident_id")}


def controleer(con, soort: str, ding: uuid.UUID | None = None) -> dict:
    tabel, kolom = TABELLEN[soort]
    waar = f"where {kolom} = %s" if ding else ""
    rijen = con.execute(
        f"select id, {kolom} as ding, volgnr, encode(hash, 'hex') as hash,"
        f" encode(sak.log_hash(vorig, id, {kolom}, tijd, door, actie, details), 'hex') as opnieuw,"
        f" encode(vorig, 'hex') as vorig,"
        f" encode(lag(hash) over (partition by {kolom} order by volgnr), 'hex') as echt_vorig,"
        f" lag(volgnr) over (partition by {kolom} order by volgnr) as vorig_nr"
        f" from {tabel} {waar} order by {kolom}, volgnr", (ding,) if ding else ()).fetchall()
    fouten, koppen = [], {}
    for r in rijen:
        if r["volgnr"] is None:
            fouten.append({"id": r["id"], "fout": "regel zonder plek in de keten"})
            continue
        if r["hash"] != r["opnieuw"]:
            fouten.append({"id": r["id"], "volgnr": r["volgnr"], "fout": "inhoud veranderd"})
        if r["vorig"] != r["echt_vorig"] or (r["vorig_nr"] or 0) + 1 != r["volgnr"]:
            fouten.append({"id": r["id"], "volgnr": r["volgnr"], "fout": "regel ervoor ontbreekt of is veranderd"})
        koppen[str(r["ding"])] = {"lengte": r["volgnr"], "kop": r["hash"]}
    uit = {"ok": not fouten, "regels": len(rijen), "fouten": fouten[:50]}
    if ding:
        uit.update(koppen.get(str(ding), {"lengte": 0, "kop": None}))
    return uit


if __name__ == "__main__":
    with pool().connection() as con:
        for s in TABELLEN:
            print(s, controleer(con, s))
