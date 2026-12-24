"""Bewaren en anonimiseren (11-bewaren-en-anonimiseren.md; Boaz, 08-12-2026).

Er wordt niets verwijderd dat de statistiek nodig heeft: type, soort, plek,
tijd, indeling, rollen en afhandeling blijven. Wat eraf gaat zijn de
persoonsgegevens.

1. Publieke meldingen (van buiten) na de bewaartermijn van de opdrachtgever
   (standaard 3 maanden): contact eraf, telefoonnummers en e-mailadressen uit
   de tekst, foto's weg.
2. Na afloop van het verenigingsjaar waarin het gebeurde (het jaar begint op
   1 september): alle meldingen, incidenten, personen en gevonden voorwerpen.
   Bij incidenten gaan verhalen, foto's en namen in de vrije tekst eraf; de
   personen in het register worden leeggemaakt.
   Uitzondering: een gemarkeerd dossier. Dan blijft de persoon staan, en elk
   incident waar hij bij betrokken is ook (met de meldingen erbij). Hetzelfde
   zolang iemand een lopende sanctie heeft (royement, ontzegging, open boete).

NOOIT: rapporten (Boaz, 10-12-2026: "dat zou rampzalig zijn"). Het vastgelegde
dienstrapport (sak.dienst.rapport), het incidentrapport (sak.incident.rapport) en
de uitdraai van een overdracht (sak.overdracht) vallen onder de bewaarplicht en
blijven zoals ze zijn. Wat hier geschoond wordt is de site en de live informatie:
de melding in de meldkamer, het gesprek met de melder, foto's, het
personenregister en de verhalen.

De taak draait dagelijks vanuit de server, en kan met de hand:
`python -m sak_api.anonimiseren`. Elke ronde staat in audit.log.
"""
import asyncio
import json
import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from .db import pool

NL = ZoneInfo("Europe/Amsterdam")
JAAR_START = (9, 1)    # verenigingsjaar begint op 1 september
WEG = "[verwijderd]"
TELEFOON = re.compile(r"(\+?\d[\d \-]{7,}\d)")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


def jaargrens(nu: datetime) -> datetime:
    """Begin van het lopende verenigingsjaar: alles daarvoor is een afgesloten jaar."""
    d = nu.astimezone(NL).date()
    j = d.year if (d.month, d.day) >= JAAR_START else d.year - 1
    return datetime(j, *JAAR_START, tzinfo=NL)


def _maanden(waarde) -> int:
    m = re.search(r"\d+", str(waarde or ""))
    return int(m.group()) if m else 3


def schoon(tekst: str, namen: list[str] = ()) -> str:
    if not tekst:
        return tekst
    t = EMAIL.sub(WEG, tekst)
    t = TELEFOON.sub(lambda m: WEG if sum(c.isdigit() for c in m.group()) >= 9 else m.group(), t)
    for n in sorted({n for n in namen if n and len(n) >= 2}, key=len, reverse=True):
        t = re.sub(rf"\b{re.escape(n)}\b", "[persoon]", t, flags=re.IGNORECASE)
    return t


def _media_weg(con, ids) -> None:
    ids = [i for i in ids if i]
    if ids:
        # Het origineel (audit 12) gaat met de kopie mee.
        orig = [r["origineel_id"] for r in con.execute(
            "select origineel_id from sak.media where id = any(%s) and origineel_id is not null", (ids,)).fetchall()]
        con.execute("delete from sak.media where id = any(%s) and not publiek", (ids,))
        if orig:
            con.execute("delete from sak.media where id = any(%s) and origineel"
                        " and not exists (select 1 from sak.media k where k.origineel_id = sak.media.id)", (orig,))


# Een sanctie die nog loopt (of een royement) houdt de persoon en zijn incidenten vast:
# de deur moet hem kunnen herkennen. Na afloop geldt de gewone termijn.
LOPEND = ("ingetrokken is null and (soort = 'Royement' or (tot is not null and tot >= current_date)"
          " or (soort in ('Boete', 'Ontzegging en boete') and betaald is null))")


def _bewaard(con) -> tuple[set, set]:
    """Incidenten en meldingen die bij een gemarkeerd dossier horen."""
    inc = {r["incident_id"] for r in con.execute(
        "select ip.incident_id from sak.incident_persoon ip join sak.persoon p on p.id = ip.persoon_id"
        " where p.gemarkeerd is not null or p.id in (select persoon_id from sak.sanctie where " + LOPEND + ")").fetchall()}
    mel = {r["melding_id"] for r in con.execute(
        "select melding_id from sak.incident_melding where incident_id = any(%s)", (list(inc),)).fetchall()}
    return inc, mel


def _melding(con, r, nu) -> None:
    contact = r["contact"]
    if contact is not None:
        contact = {"anon": True, "geanonimiseerd": nu.date().isoformat()}
    _media_weg(con, r["foto_ids"])
    con.execute("update sak.melding set contact = %s, tekst = %s, foto_ids = '{}', geanonimiseerd = %s where id = %s",
                (json.dumps(contact) if contact is not None else None, schoon(r["tekst"]), nu, r["id"]))
    for gs in con.execute("select id from sak.gesprek where melding_id = %s and geanonimiseerd is null", (r["id"],)).fetchall():
        _gesprek(con, gs["id"], nu)
    # Verslagen van medewerkers bij deze melding: namen en foto's eruit, de rol blijft (statistiek).
    for v in con.execute("select id, tekst, personen, vervolg_tekst, foto_ids from sak.verslag where melding_id = %s",
                         (r["id"],)).fetchall():
        namen = [p.get("naam", "") for p in v["personen"] if p.get("naam")]
        _media_weg(con, v["foto_ids"])
        con.execute("update sak.verslag set tekst = %s, vervolg_tekst = %s, personen = %s, foto_ids = '{}' where id = %s",
                    (schoon(v["tekst"], namen), schoon(v["vervolg_tekst"], namen),
                     json.dumps([{"rol": p.get("rol")} for p in v["personen"]]), v["id"]))


def _gesprek(con, gid, nu) -> None:
    """Gesprek met de melder (web, WhatsApp of telefoon): nummer, naam en sleutel eraf, tekst geschoond.
    Telefoon: de opnames weg en het nummer van de beller eraf; de tijden en uitkomst blijven (statistiek)."""
    namen = [r["naam"] for r in con.execute("select naam from sak.gesprek where id = %s", (gid,)).fetchall()]
    for b in con.execute("select id, tekst from sak.gesprek_bericht where gesprek_id = %s", (gid,)).fetchall():
        con.execute("update sak.gesprek_bericht set tekst = %s, payload = null where id = %s", (schoon(b["tekst"], namen) or WEG, b["id"]))
    con.execute("update sak.gesprek set telefoon = null, naam = '', token_hash = null, gesloten = coalesce(gesloten, %s),"
                " geanonimiseerd = %s where id = %s", (nu, nu, gid))
    con.execute("update sak.telefoon_fragment set audio = null, tekst = null where oproep_id in"
                " (select id from sak.telefoon_oproep where gesprek_id = %s)", (gid,))
    con.execute("update sak.telefoon_oproep set van = null where gesprek_id = %s", (gid,))


def draai(nu: datetime | None = None) -> dict:
    nu = nu or datetime.now(timezone.utc)
    grens = jaargrens(nu)
    tel = {"publiek": 0, "meldingen": 0, "incidenten": 0, "personen": 0, "gevonden": 0, "gesprekken": 0}
    with pool().connection() as con:
        con.execute("select pg_advisory_xact_lock(hashtext('sak.anonimiseren'))")
        bewaard_inc, bewaard_mel = _bewaard(con)
        termijn = {r["opdrachtgever_id"]: _maanden((r["waarden"] or {}).get("bewaartermijn"))
                   for r in con.execute("select opdrachtgever_id, waarden from sak.thema").fetchall()}

        # 1. publieke meldingen na de termijn
        for r in con.execute("select id, opdrachtgever_id, tijd, contact, tekst, foto_ids from sak.melding"
                             " where bron in ('publiek', 'whatsapp') and geanonimiseerd is null").fetchall():
            if r["id"] in bewaard_mel:
                continue
            m = termijn.get(r["opdrachtgever_id"], 3)
            if r["tijd"] < nu - timedelta(days=round(m * 30.44)):
                _melding(con, r, nu); tel["publiek"] += 1

        # 1b. gesprekken zonder melding (een vraag via WhatsApp): dezelfde termijn
        for r in con.execute("select gs.id, gs.gemaakt, p.opdrachtgever_id from sak.gesprek gs join ssot.project p"
                             " on p.id = gs.project_id where gs.melding_id is null and gs.geanonimiseerd is null").fetchall():
            m = termijn.get(r["opdrachtgever_id"], 3)
            if r["gemaakt"] < nu - timedelta(days=round(m * 30.44)):
                _gesprek(con, r["id"], nu); tel["gesprekken"] += 1

        # 2. alles uit een afgesloten verenigingsjaar
        for r in con.execute("select id, tijd, contact, tekst, foto_ids from sak.melding"
                             " where geanonimiseerd is null and tijd < %s", (grens,)).fetchall():
            if r["id"] not in bewaard_mel:
                _melding(con, r, nu); tel["meldingen"] += 1

        for i in con.execute("select * from sak.incident where geanonimiseerd is null and tijd < %s",
                             (grens,)).fetchall():
            if i["id"] in bewaard_inc:
                continue
            namen = []
            for p in con.execute("select p.voornaam, p.achternaam from sak.incident_persoon ip"
                                 " join sak.persoon p on p.id = ip.persoon_id where ip.incident_id = %s",
                                 (i["id"],)).fetchall():
                namen += [p["voornaam"], p["achternaam"]]
            for v in con.execute("select id, foto_ids from sak.verhaal where incident_id = %s and geanonimiseerd is null",
                                 (i["id"],)).fetchall():
                _media_weg(con, v["foto_ids"])
                con.execute("update sak.verhaal set tekst = '[geanonimiseerd]', foto_ids = '{}', geanonimiseerd = %s"
                            " where id = %s", (nu, v["id"]))
            for a in con.execute("select a.* from sak.uitvraag_antwoord a join sak.uitvraag u on u.id = a.uitvraag_id"
                                 " where u.incident_id = %s", (i["id"],)).fetchall():
                _media_weg(con, a["foto_ids"])
                con.execute("update sak.uitvraag_antwoord set gezien = %s, gedaan = %s, afhandeling = %s, foto_ids = '{}'"
                            " where uitvraag_id = %s", (schoon(a["gezien"], namen), schoon(a["gedaan"], namen),
                                                         schoon(a["afhandeling"], namen), a["uitvraag_id"]))
            # Het incidentrapport blijft zoals het is: rapporten vallen onder de bewaarplicht (Boaz, 10-12-2026).
            _media_weg(con, i["foto_ids"])
            con.execute("update sak.incident set toedracht = %s, foto_ids = '{}', geanonimiseerd = %s"
                        " where id = %s", (schoon(i["toedracht"], namen), nu, i["id"]))
            con.execute("insert into sak.incident_log (incident_id, actie, details) values (%s, 'geanonimiseerd', %s)",
                        (i["id"], json.dumps({"grens": grens.date().isoformat()})))
            tel["incidenten"] += 1

        # Personen: niet gemarkeerd, en geen incident meer in het lopende jaar.
        for p in con.execute(
                "select p.id, p.foto_id from sak.persoon p where p.geanonimiseerd is null and p.gemarkeerd is null"
                " and p.id not in (select persoon_id from sak.sanctie where " + LOPEND + ")"
                " and p.gemaakt < %s and not exists (select 1 from sak.incident_persoon ip join sak.incident i"
                " on i.id = ip.incident_id where ip.persoon_id = p.id and i.tijd >= %s)", (grens, grens)).fetchall():
            con.execute("update sak.persoon set voornaam = '', achternaam = '', geboortedatum = null, vereniging = '',"
                        " lidnummer = '', signalement = '', foto_id = null, foto_meta = null, geanonimiseerd = %s"
                        " where id = %s", (nu, p["id"]))
            _media_weg(con, [p["foto_id"]])
            tel["personen"] += 1

        for v in con.execute("select id, foto_ids, opgehaald, omschrijving from sak.gevonden"
                             " where geanonimiseerd is null and tijd < %s", (grens,)).fetchall():
            o = v["opgehaald"]
            if o:
                o = {**o, "naam": WEG, "notitie": schoon(o.get("notitie", "")),
                     **({"telefoon": WEG} if o.get("telefoon") else {}), "bewijs": schoon(o.get("bewijs", ""))}
            _media_weg(con, v["foto_ids"])
            con.execute("update sak.gevonden set foto_ids = '{}', opgehaald = %s, omschrijving = %s, geanonimiseerd = %s"
                        " where id = %s", (json.dumps(o) if o else None, schoon(v["omschrijving"]), nu, v["id"]))
            tel["gevonden"] += 1

        if any(tel.values()):
            con.execute("insert into audit.log (actie, details) values ('anonimiseren', %s)",
                        (json.dumps({**tel, "grens": grens.date().isoformat()}),))
    return tel


async def lus(stop: asyncio.Event, elke: int = 24 * 3600, eerst: int = 60) -> None:
    """Dagelijks, en één keer kort na het opstarten."""
    wacht = eerst
    while not stop.is_set():
        try:
            await asyncio.wait_for(stop.wait(), timeout=wacht)
            return
        except asyncio.TimeoutError:
            pass
        try:
            tel = await asyncio.to_thread(draai)
            if any(tel.values()):
                print("geanonimiseerd:", tel, flush=True)
        except Exception as e:   # nooit de server laten vallen om een nachtelijke taak
            print("anonimiseren mislukt:", repr(e), flush=True)
        wacht = elke


if __name__ == "__main__":
    print(draai())
