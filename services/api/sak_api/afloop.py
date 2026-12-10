"""Hoe een melding afliep (Boaz, 09-12-2026).

"Soms is het zo dat als de beveiliger de melding heeft afgerond dat het gewoon
klaar is en dat ik niet nog iets extra's hoef te doen. Ook kan het zijn dat er
wel een vechtpartij is geweest of een opstootje maar dat er verder geen schade
is, dus dat die gasten er dan uitgegooid worden maar dat er geen verdere
consequenties zijn. Dat moet uiteraard ook geregistreerd kunnen worden."

Een vaste lijst, zodat het te tellen is (rapport, klantrapport). Bij de keuzes
in AFSLUITBAAR sluit de medewerker de melding zelf, als niemand anders er nog
mee bezig is en hij geen vervolg vraagt: de centralist hoeft niets meer te doen.
Bij de rest blijft de melding open voor de meldkamer (schade, politie, zorg
horen bij een incident of een vervolg). De centralist kan elke afgesloten
melding heropenen: centralist is waarheid.
"""
import json

AFLOOP = {
    "afgehandeld": "Afgehandeld, geen verdere actie nodig",
    "verwijderd": "Gasten verwijderd, geen schade of verdere gevolgen",
    "niets": "Niets aan de hand / niets te zien",
    "verwijderd-gevolgen": "Gasten verwijderd, met schade of letsel",
    "politie": "Overgedragen aan de politie",
    "zorg": "Overgedragen aan EHBO of ambulance",
}
AFSLUITBAAR = ("afgehandeld", "verwijderd", "niets")


def lijst() -> list[dict]:
    return [{"sleutel": k, "naam": v, "afsluitbaar": k in AFSLUITBAAR} for k, v in AFLOOP.items()]


def naam(sleutel: str | None) -> str | None:
    return AFLOOP.get(sleutel or "")


def sluit_door_medewerker(con, mid, g, afloop: str, notitie: str) -> bool:
    """Sluit de melding als ze nog open is en geen andere opdracht nog loopt.
    True als de melding nu dicht is."""
    from .meldkamer import _log
    m = con.execute("select status from sak.melding where id = %s for update", (mid,)).fetchone()
    if m is None or m["status"] not in ("Nieuw", "In behandeling") or afloop not in AFSLUITBAAR:
        return False
    if con.execute("select 1 from sak.opdracht where melding_id = %s and status not in ('Afgerond', 'Ingetrokken')",
                   (mid,)).fetchone():
        return False
    tekst = AFLOOP[afloop] + (f". {notitie}" if notitie else "")
    con.execute("update sak.melding set status = 'Opgelost', afloop = %s,"
                " in_behandeling = coalesce(in_behandeling, jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())),"
                " opgelost = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now(), 'notitie', %s::text, 'via', 'medewerker')"
                " where id = %s", (afloop, str(g["id"]), g["naam"], str(g["id"]), g["naam"], tekst[:2000], mid))
    _log(con, mid, g, "opgelost", afloop=afloop, via="medewerker")
    return True   # de trigger op sak.melding seint de meldkamer
