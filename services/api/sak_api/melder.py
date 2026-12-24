"""De melder vanzelf op de hoogte houden (Boaz, 10-12-2026).

"Als ik de melding update, moet het WhatsApp-account ook worden geüpdatet. Zo
hoef ik niet los te reageren." Werkt de meldkamer (of een medewerker) een
melding bij, dan krijgt de melder in zijn gesprek een korte, vaste tekst: via
WhatsApp, of in de chat op de meldpagina.

Hoe: niet in elk scherm een extra aanroep, maar één volger die het logboek
leest. Elke statuswijziging staat daar al (alleen-toevoegen), dus geen weg kan
het vergeten, ook een latere niet. De volger leest pas wat gecommit is: een
handeling die mislukt (en terugrolt) stuurt dus ook niets. Wat al langs is
geweest, staat in sak.melder_bijgewerkt, zodat elke update één keer gaat.

Wat de melder hoort, is bewust kaal: geen namen, geen afloop ("politie"), geen
notities. Wie wat deed blijft bij de beveiliging.
"""
import json
import uuid

from fastapi import HTTPException

TEKST = {
    "vastgelegd": "We hebben je bericht vastgelegd als melding {nr}. De meldkamer kijkt ernaar.",
    "opgepakt": "Je melding {nr} is opgepakt door de meldkamer. We kijken ernaar.",
    "onderweg": "Er gaat iemand van de beveiliging naar je melding {nr} toe.",
    "afgehandeld": "Je melding {nr} is afgehandeld. Dank je wel voor het melden.",
    "afgewezen": "We hebben je melding {nr} bekeken en sluiten hem. Is er toch iets? Stuur gerust een bericht.",
    "heropend": "We kijken opnieuw naar je melding {nr}.",
    "samengevoegd": "Je melding {nr} gaat over hetzelfde als een andere melding. We pakken ze samen op.",
}
# Waar elke tekst voor is (Beheer → WhatsApp → Automatische antwoorden).
UITLEG = {
    "vastgelegd": "Een WhatsApp-bericht is ingedeeld als melding",
    "opgepakt": "De meldkamer pakt de melding op",
    "onderweg": "Er is iemand naar de melding gestuurd",
    "afgehandeld": "De melding is afgehandeld",
    "afgewezen": "De melding is gesloten zonder actie",
    "heropend": "De melding is heropend",
    "samengevoegd": "De melding is bij een andere gevoegd",
}


def teksten(con) -> dict:
    """De teksten zoals ze nu gaan: een eigen tekst uit Beheer, anders de standaard.
    {nr} wordt het meldingnummer."""
    r = con.execute("select status_teksten from sak.whatsapp where id = 1").fetchone()
    eigen = (r or {}).get("status_teksten") or {}
    return {k: (eigen.get(k) or "").strip() or v for k, v in TEKST.items()}


# Logboek-actie -> wat de melder hoort.
ACTIE = {
    "binnengekomen": "vastgelegd", "in_behandeling": "opgepakt", "opdracht.uitgezet": "onderweg",
    "opgelost": "afgehandeld", "afgewezen": "afgewezen", "heropend": "heropend", "samengevoegd": "samengevoegd",
}
VENSTER = "10 minutes"    # ouder dan dit: niet meer nasturen (bv. na een storing of bij het aanzetten)


def _te_sturen(con) -> list[dict]:
    # Ook een melding die bij een andere is gevoegd: wat met de hoofdmelding
    # gebeurt (onderweg, afgehandeld), hoort de melder van de bijgevoegde ook.
    return con.execute(
        "select l.id as log_id, l.actie, l.door, l.melding_id as log_melding, gs.id as gesprek_id, gs.kanaal,"
        "       m.nummer, (l.melding_id = m.id) as eigen"
        "  from sak.gesprek gs"
        "  join sak.melding m on m.id = gs.melding_id"
        "  join sak.melding_log l on l.melding_id = m.id or l.melding_id = m.hoort_bij"
        " where gs.gesloten is null and gs.geanonimiseerd is null"
        # Een beller kan niets ontvangen (telefoon.py): geen updates in zijn gesprek.
        "   and gs.kanaal <> 'telefoon'"
        # Ook wie als informatie aan een bestaande melding is gekoppeld (Boaz 17-12: updates naar
        # het nummer dat aan de melding gekoppeld is), maar pas vanaf het koppelen.
        "   and (gs.soort = 'melding' or (gs.soort = 'informatie' and l.tijd > coalesce((select max(k.tijd)"
        "        from sak.melding_log k where k.actie = 'gesprek.gekoppeld' and k.details->>'gesprek' = gs.id::text), 'infinity')))"
        "   and l.tijd > now() - %s::interval and l.actie = any(%s)"
        "   and not exists (select 1 from sak.melder_bijgewerkt b where b.log_id = l.id and b.gesprek_id = gs.id)"
        " order by l.id", (VENSTER, list(ACTIE))).fetchall()


def _vorige(con, gid) -> str | None:
    r = con.execute("select automatisch from sak.gesprek_bericht where gesprek_id = %s and automatisch is not null"
                    " order by tijd desc, id desc limit 1", (gid,)).fetchone()
    return r["automatisch"] if r else None


def _hoeft_niet(con, r, wat) -> bool:
    if wat == "vastgelegd":
        # Op de meldpagina ziet de melder zijn nummer al; bij WhatsApp niet.
        return r["kanaal"] != "whatsapp" or not r["eigen"]
    if wat == "samengevoegd":
        return not r["eigen"]
    vorige = _vorige(con, r["gesprek_id"])
    if wat == "opgepakt":
        # Alleen als eerste teken van leven; daarna zegt "onderweg" of "afgehandeld" meer.
        return vorige not in (None, "vastgelegd")
    return vorige == wat     # twee opdrachten uitgezet = één keer "onderweg"


def volg() -> int:
    """Eén ronde: elke nieuwe logregel bij een melding met een open gesprek.
    Geeft het aantal berichten terug dat klaarstaat of (meldpagina) er al staat."""
    from . import whatsapp
    from .db import pool
    from .gesprek import _gesprek, _sein
    from .meldkamer import _log
    n = 0
    with pool().connection() as con:
        rijen = _te_sturen(con)
    for r in rijen:
        with pool().connection() as con:
            # Eerst claimen: een tweede proces dat dezelfde regel ziet, slaat hem over.
            if not con.execute("insert into sak.melder_bijgewerkt (log_id, gesprek_id) values (%s, %s)"
                               " on conflict do nothing returning log_id", (r["log_id"], r["gesprek_id"])).fetchone():
                continue
            wat = ACTIE[r["actie"]]
            if _hoeft_niet(con, r, wat):
                continue
            gs = _gesprek(con, r["gesprek_id"], lock=True)
            # replace, geen format: een eigen tekst met andere {} laat de volger niet vallen.
            tekst = teksten(con)[wat].replace("{nr}", f"M-{r['nummer']:04d}")
            payload, status, fout = None, "verstuurd", None
            if gs["kanaal"] == "whatsapp":
                if not whatsapp.aangesloten():
                    continue
                try:
                    payload, status = whatsapp.klaarzetten(con, gs, tekst, voorkeur=whatsapp.STATUS_SJABLOON), "wacht"
                except HTTPException as e:    # buiten 24 uur en geen sjabloon: zichtbaar, niet stil
                    status, fout = "mislukt", str((e.detail or {}).get("fout", e.detail))[:300]
            bid = uuid.uuid4()
            con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, door, tekst, status, automatisch, payload, fout)"
                        " values (%s, %s, 'uit', %s, %s, %s, %s, %s, %s)",
                        (bid, gs["id"], r["door"], tekst, status, wat, json.dumps(payload) if payload else None, fout))
            _log(con, gs["melding_id"], {"id": None}, "gesprek.uit", gesprek=str(gs["id"]), bericht=str(bid),
                 kanaal=gs["kanaal"], automatisch=wat, **({"fout": fout} if fout else {}))
            _sein(con, gs)
            n += 1
    return n
