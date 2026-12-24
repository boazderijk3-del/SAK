"""WhatsApp vanuit de meldkamer (Boaz, 14-12-2026).

"in gesprekken een gesprek kunnen starten met een whatsapp nummer vanuit de
meldkamer. ik wil live kunnen chatten met mensen en de meldkamer moet ook
automatische berichten sturen. [...] ik wil ook taken kunnen toewijzen via
whatsapp aan personeel, organisatie schoonmaak of dat soort groepen en
medewerkers."

Vier onderdelen, allemaal bovenop sak.gesprek (gesprek.py, whatsapp.py):

1. Gesprek starten: de meldkamer appt een nummer, een contact, of de melder van
   een melding (als die zijn nummer gaf). Is er al een open gesprek met dat
   nummer, dan gaat het bericht daarin.

2. Contacten: wie taken via WhatsApp mag krijgen, per evenement, met een groep
   (de werkplekken uit werkplekken.py, plus organisatie en overig). Alleen met
   toestemming: een medewerker zet het zelf aan in de app, of de meldkamer
   vinkt aan dat de persoon het goedvond. STOP terug = afgemeld. Personeelsdata
   staat verder in een ander programma; hier alleen naam, nummer en groep.

3. Taken via WhatsApp: aan personen en/of een hele groep. Elke taak hoort bij
   een melding (herkomst, regel 3); zonder melding maakt SAK er een (soort
   Taak, zoals de teamleider doet). Iedereen krijgt drie knoppen: Ik pak het
   op, Klaar, Lukt niet. Het antwoord zet de stand, per persoon. Heeft iemand
   ook een SAK-account in dit evenement, dan is het ook een gewone opdracht
   en loopt die stand mee (Ontvangen, Afgerond). Zet de meldkamer een gewone
   opdracht uit naar iemand die WhatsApp aanzette, dan krijgt hij die ook
   via WhatsApp.

4. Automatisch: ontvangstbevestiging bij een nieuw gesprek van buiten (aan/uit
   en tekst in Beheer), "genoteerd" op een taakantwoord, bericht bij intrekken,
   en bevestiging van afmelden. De statusupdates aan melders doet melder.py al.

WhatsApp-regel: wie de afgelopen 24 uur niets stuurde, krijg je alleen met een
goedgekeurd sjabloon te pakken. Een nieuw gesprek of een taak aan iemand die
een tijd stil was, gaat dus altijd via een sjabloon. SAK vraagt zijn eigen
sjablonen aan bij Meta (Beheer → WhatsApp → Sjablonen) en toont hun stand.

5. Aanmelden met een groepscode (Boaz, 17-12-2026): een groep in Beheer krijgt
   een code (bijv. 0101) en een werkplek. Appt iemand het nummer van SAK met
   die code ("0101" of "0101 Fatima de Wit"), dan zet SAK naam en nummer als
   contact in die groep van dat evenement; de code sturen is de toestemming.
   Taken en informatie kunnen daarna naar de hele groep ("team:<id>"), en hun
   antwoorden lopen zoals bij elk contact (knoppen, klaar, STOP).

Klaar voor de AI-stap (aparte draad): die levert een voorstel voor de melding
(soort, prioriteit, locatie) aan `gesprek.indelen`, dat al alles vooraf
ingevuld aanneemt; de statusupdate terug aan de melder doet melder.py.
"""
import json
import re
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from typing import Literal

from pydantic import BaseModel, Field

from . import werkplekken, whatsapp
from .auth import _audit, _ip
from .db import pool
from .meldkamer import _log, sak_gebruiker

router = APIRouter()

# ---------------------------------------------------------------- groepen en nummers

EXTRA_GROEPEN = [{"id": "organisatie", "naam": "Organisatie"}, {"id": "overig", "naam": "Overig"}]


def groepen() -> list[dict]:
    return [{"id": w["id"], "naam": w["naam"]} for w in werkplekken.WERKPLEKKEN] + EXTRA_GROEPEN


def groep_naam(groep: str) -> str:
    return next((g["naam"] for g in groepen() if g["id"] == groep), groep)


def nummer(t: str) -> str:
    """06 12 34 56 78, +31 6…, 0031 6… → 31612345678 (zoals WhatsApp het geeft)."""
    s = re.sub(r"[\s\-().]", "", t or "")
    if s.startswith("+"):
        s = s[1:]
    elif s.startswith("00"):
        s = s[2:]
    elif s.startswith("0"):
        s = "31" + s[1:]          # een Nederlands nummer zonder landcode
    if not re.fullmatch(r"[1-9][0-9]{7,14}", s):
        raise HTTPException(422, {"fout": "Dit is geen geldig telefoonnummer. Bijvoorbeeld 06 12345678 of +32 470 12 34 56."})
    return s


def _kort(tel: str | None) -> str | None:
    return ("…" + tel[-4:]) if tel else None


def contact_kort(con, cid) -> dict | None:
    r = con.execute("select c.id, c.naam, c.groep, c.afgemeld, gr.naam as team from sak.whatsapp_contact c"
                    " left join sak.groep gr on gr.id = c.groep_id where c.id = %s", (cid,)).fetchone()
    return {"id": str(r["id"]), "naam": r["naam"], "groep": r["groep"], "groepNaam": r["team"] or groep_naam(r["groep"]),
            "afgemeld": r["afgemeld"] is not None} if r else None


# ---------------------------------------------------------------- groepen uit Beheer ("teams")
#
# Naast de vaste werkplekken kan een taak naar een groep uit Beheer (sak.groep):
# id "team:<uuid>". Zo komt wie zich met een groepscode aanmeldde in precies die
# groep, ook als er twee schoonmaakploegen zijn.

TEAM = "team:"


def teams(con, project) -> list[dict]:
    rijen = con.execute(
        "select gr.id, gr.naam, gr.whatsapp_code from sak.groep gr where gr.project_id = %s and gr.actief"
        " and (gr.whatsapp_code is not null or exists (select 1 from sak.whatsapp_contact c where c.groep_id = gr.id))"
        " order by lower(gr.naam)", (project,)).fetchall()
    return [{"id": TEAM + str(r["id"]), "naam": r["naam"], "team": True, "code": r["whatsapp_code"]} for r in rijen]


def _team_ids(lijst: list[str]) -> tuple[list[str], list[uuid.UUID]]:
    vast, team = [], []
    for x in lijst:
        if x.startswith(TEAM):
            try:
                team.append(uuid.UUID(x[len(TEAM):]))
            except ValueError:
                raise HTTPException(422, {"fout": "Onbekende groep."})
        else:
            vast.append(x)
    return vast, team


def groepnamen(con, lijst: list[str]) -> list[str]:
    vast, team = _team_ids(lijst)
    namen = {str(r["id"]): r["naam"] for r in con.execute("select id, naam from sak.groep where id = any(%s)", (team,)).fetchall()}
    return [groep_naam(x) for x in vast] + [namen.get(str(t), "?") for t in team]


# ---------------------------------------------------------------- aanmelden met een groepscode

CODE = re.compile(r"#?([0-9A-Za-z]{4,12})(?:[\s,.:;!-]+(.*))?", re.S)


def code_uit(tekst: str) -> tuple[str, str] | None:
    """"0101", "#0101", "0101 Fatima de Wit" -> ("0101", naam of ""). Een gewoon
    bericht dat toevallig met de code begint ("0101 bij de kluis gaat het mis, kom
    snel") telt niet: na de code mag alleen een naam staan."""
    m = CODE.fullmatch((tekst or "").strip())
    if not m:
        return None
    rest = re.sub(r"\s+", " ", (m.group(2) or "").strip()).strip(" .,!")
    if rest and (len(rest) > 100 or len(rest.split(" ")) > 5 or re.search(r"[0-9?@/:]", rest)):
        return None
    return m.group(1).upper(), rest


def met_code(con, van: str, tekst: str, profielnaam: str):
    """Vanuit whatsapp._binnen, vóór het kiezen van een gesprek. Geeft het gesprek
    in het evenement van de groep, en het welkomstbericht; None = geen geldige code."""
    gevonden = code_uit(tekst)
    if gevonden is None:
        return None
    code, eigen = gevonden
    gr = con.execute(
        "select gr.*, p.naam as evenement from sak.groep gr join ssot.project p on p.id = gr.project_id"
        " where gr.whatsapp_code = %s and gr.actief and p.status = 'Actief'", (code,)).fetchone()
    if gr is None:
        return None
    naam = (eigen or (profielnaam or "").strip() or "WhatsApp " + _kort(van))[:100]
    werkplek = gr["werkplek"] or "overig"
    hoe = json.dumps({"tijd": datetime.now(timezone.utc).isoformat(), "door": naam, "hoe": "code", "code": code,
                      "groep": gr["naam"]})
    oud = con.execute("select * from sak.whatsapp_contact where project_id = %s and telefoon = %s for update",
                      (gr["project_id"], van)).fetchone()
    al = oud is not None and oud["afgemeld"] is None and oud["groep_id"] == gr["id"]
    if oud is None:
        cid = uuid.uuid4()
        con.execute("insert into sak.whatsapp_contact (id, project_id, naam, telefoon, groep, groep_id, toestemming)"
                    " values (%s, %s, %s, %s, %s, %s, %s)", (cid, gr["project_id"], naam, van, werkplek, gr["id"], hoe))
    else:
        cid = oud["id"]
        # Een naam die hij zelf achter de code zette, wint; anders blijft de naam die er stond.
        con.execute("update sak.whatsapp_contact set groep = %s, groep_id = %s, afgemeld = null, toestemming = %s,"
                    " naam = case when %s <> '' then %s else naam end where id = %s",
                    (werkplek, gr["id"], hoe, eigen[:100], eigen[:100], cid))
        naam = eigen[:100] or oud["naam"]
    # Eén open gesprek per nummer: loopt er nog een in een ander evenement, dan sluit SAK dat.
    open_ = _open_gesprek(con, van)
    if open_ is not None and open_["project_id"] != gr["project_id"]:
        con.execute("update sak.gesprek set gesloten = now() where id = %s", (open_["id"],))
    gs = _gesprek_met(con, gr["project_id"], van, naam, cid, "personeel")
    con.execute("insert into audit.log (actie, details) values ('whatsapp.code_aangemeld', %s)",
                (json.dumps({"contact": str(cid), "groep": str(gr["id"]), "project": str(gr["project_id"]),
                             "opnieuw": oud is not None}),))
    if al:
        welkom = f"Je staat al in {gr['naam']} bij {gr['evenement']}. Je krijgt taken van de meldkamer hier via WhatsApp."
    else:
        welkom = (f"Welkom {naam}! Je bent aangemeld bij {gr['naam']} van {gr['evenement']}. De meldkamer stuurt je hier "
                  "taken en informatie. Antwoord met de knoppen, of typ klaar of lukt niet. Stuur STOP om je af te melden.")
    return {"gesprek": gs, "welkom": welkom, "contact": cid}


# ---------------------------------------------------------------- gesprekken

def _open_gesprek(con, telefoon: str):
    return con.execute("select * from sak.gesprek where kanaal = 'whatsapp' and telefoon = %s and gesloten is null"
                       " and geanonimiseerd is null order by gemaakt desc limit 1", (telefoon,)).fetchone()


def _gesprek_met(con, project, telefoon: str, naam: str, contact_id=None, soort="bericht", melding_id=None):
    """Het open gesprek met dit nummer, of een nieuw. Eén open gesprek per nummer:
    zo komt een antwoord altijd op één plek binnen (whatsapp._binnen)."""
    gs = _open_gesprek(con, telefoon)
    if gs is None:
        # Een gesloten gesprek met dit nummer in dit evenement gaat weer open (geheugen).
        from .gesprek import heropen_voor_nummer
        gs = heropen_voor_nummer(con, telefoon, project)
    if gs is not None:
        zet = []
        if contact_id and not gs["contact_id"]:
            zet.append(("contact_id", contact_id))
            if gs["soort"] is None:
                zet.append(("soort", "personeel"))
        if melding_id and not gs["melding_id"]:
            zet += [("melding_id", melding_id), ("soort", "melding")]
        for k, v in zet:
            con.execute(f"update sak.gesprek set {k} = %s where id = %s", (v, gs["id"]))
        return con.execute("select * from sak.gesprek where id = %s", (gs["id"],)).fetchone() if zet else gs
    gid = uuid.uuid4()
    con.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam, soort, contact_id, melding_id)"
                " values (%s, %s, 'whatsapp', %s, %s, %s, %s, %s)",
                (gid, project, telefoon, (naam or "")[:100], soort, contact_id, melding_id))
    return con.execute("select * from sak.gesprek where id = %s", (gid,)).fetchone()


def gesprek_voor_contact(con, telefoon: str):
    """Iemand van het eigen team appt zonder open gesprek: in zijn evenement, als personeel."""
    c = con.execute("select * from sak.whatsapp_contact where telefoon = %s and afgemeld is null"
                    " order by gemaakt desc limit 1", (telefoon,)).fetchone()
    if c is None:
        return None
    return _gesprek_met(con, c["project_id"], telefoon, c["naam"], c["id"], "personeel")


def automatisch(con, gs, tekst: str, wat: str, door=None, antwoorden=(), ids=None):
    """Een automatisch bericht in het gesprek; de postbode (whatsapp.bezorg) verstuurt het
    na de commit. Kan het niet (buiten 24 uur, geen sjabloon), dan staat het er als mislukt."""
    payload, status, fout = None, "wacht", None
    try:
        payload = whatsapp.klaarzetten(con, gs, tekst, list(antwoorden), ids)
    except HTTPException as e:
        status, fout = "mislukt", str((e.detail or {}).get("fout", e.detail))[:300]
    bid = uuid.uuid4()
    # clock_timestamp: na het bericht waarop het antwoordt, ook binnen dezelfde transactie.
    con.execute("insert into sak.gesprek_bericht (id, gesprek_id, tijd, richting, door, tekst, status, automatisch, payload, fout)"
                " values (%s, %s, clock_timestamp(), 'uit', %s, %s, %s, %s, %s, %s)",
                (bid, gs["id"], door, tekst[:2000], status, wat, json.dumps(payload) if payload else None, fout))
    return bid, status, fout


# ---------------------------------------------------------------- binnenkomen (vanuit whatsapp._binnen)

# Drie soorten, dezelfde drie stappen (Opgepakt, Afgerond, Lukt niet), andere knoppen.
# Extern personeel (Boaz, 15-12-2026: "sjablonen voor het aansturen van extern
# personeel"): een inzetverzoek (politie, handhaving, straatcoach, inhuur: kun je
# komen?) en melden voor een dienst. De knoppen staan op volgorde: "1" terug = de eerste.
SOORTEN = {
    "taak": {"naam": "Taak", "sjabloon": "sak_taak",
             "knoppen": [("op", "Ik pak het op"), ("klaar", "Klaar"), ("niet", "Lukt niet")],
             "kop": "Taak van de meldkamer",
             "antwoord": {"op": "Genoteerd: jij pakt \"{t}\" op. Tik op Klaar als het gedaan is.",
                          "klaar": "Genoteerd: \"{t}\" is klaar. Dank je!",
                          "niet": "Genoteerd: \"{t}\" lukt niet. De meldkamer kijkt ernaar."}},
    "inzet": {"naam": "Inzetverzoek", "sjabloon": "sak_inzet",
              "knoppen": [("op", "Ik kom eraan"), ("klaar", "Afgehandeld"), ("niet", "Kan niet")],
              "kop": "Verzoek van de beveiliging",
              "antwoord": {"op": "Genoteerd: je komt eraan voor \"{t}\". Tik op Afgehandeld als het klaar is.",
                           "klaar": "Genoteerd: \"{t}\" is afgehandeld. Dank je!",
                           "niet": "Genoteerd: je kunt niet komen voor \"{t}\". De meldkamer zoekt iemand anders."}},
    "dienst": {"naam": "Melden voor dienst", "sjabloon": "sak_dienst",
               "knoppen": [("klaar", "Ik ben er"), ("op", "Ik kom later"), ("niet", "Lukt niet")],
               "kop": "Je wordt verwacht",
               "antwoord": {"op": "Genoteerd: je komt later voor \"{t}\". Tik op Ik ben er als je er bent.",
                            "klaar": "Genoteerd: je bent er. Welkom!",
                            "niet": "Genoteerd: het lukt je niet voor \"{t}\". De meldkamer weet het."}},
}
KNOPPEN = SOORTEN["taak"]["knoppen"]
STAND = {"op": "Opgepakt", "klaar": "Afgerond", "niet": "Lukt niet"}
WOORDEN = {"ok": "op", "oké": "op", "oke": "op", "ik pak het op": "op", "oppakken": "op", "ik ga": "op",
           "klaar": "klaar", "gedaan": "klaar", "afgerond": "klaar",
           "lukt niet": "niet", "kan niet": "niet", "nee": "niet"}


def _woord(t: str, soort: str) -> str | None:
    """Getypt antwoord: een cijfer (positie van de knop), de tekst van een knop, of een los woord."""
    knoppen = SOORTEN[soort]["knoppen"]
    if t.isdigit() and 1 <= int(t) <= len(knoppen):
        return knoppen[int(t) - 1][0]
    eigen = {n.lower(): k for k, n in knoppen}
    return eigen.get(t) or WOORDEN.get(t)
STOP = {"stop", "afmelden", "uitschrijven"}


def na_binnen(con, gs, tekst: str, knop: str | None, nieuw: bool) -> None:
    """Na elk binnenkomend WhatsApp-bericht, in dezelfde transactie."""
    gs = con.execute("select * from sak.gesprek where id = %s", (gs["id"],)).fetchone()   # met de nieuwe laatst_in
    t = (tekst or "").strip().lower().rstrip(".!")
    if gs["contact_id"]:
        if t in STOP:
            _afmelden(con, gs)
            return
        _taak_antwoord(con, gs, t, knop)
        return
    if nieuw and gs["soort"] is None:
        w = con.execute("select bevestiging, bevestiging_tekst from sak.whatsapp where id = 1").fetchone()
        if w is None or w["bevestiging"]:
            automatisch(con, gs, w["bevestiging_tekst"] if w else whatsapp.BEVESTIGING, "ontvangen")


def _afmelden(con, gs) -> None:
    c = con.execute("update sak.whatsapp_contact set afgemeld = now() where telefoon = %s and afgemeld is null"
                    " returning id", (gs["telefoon"],)).fetchall()
    if c:
        con.execute("insert into audit.log (actie, details) values ('whatsapp.afgemeld', %s)",
                    (json.dumps({"contacten": [str(x["id"]) for x in c]}),))
        automatisch(con, gs, "Je bent afgemeld: je krijgt geen taken meer via WhatsApp. Aanzetten kan weer in de SAK-app "
                             "of via de meldkamer.", "afgemeld")


def _taak_antwoord(con, gs, t: str, knop: str | None) -> None:
    taak, wat = None, None
    if knop and knop.startswith("t:"):
        _, tid, wat = (knop.split(":") + ["", ""])[:3]
        try:
            taak = con.execute("select * from sak.whatsapp_taak where id = %s and gesprek_id = %s for update",
                               (uuid.UUID(tid), gs["id"])).fetchone()
        except ValueError:
            taak = None
    else:
        # Zonder knop: de laatste open taak in dit gesprek, als het antwoord daarbij past.
        taak = con.execute("select * from sak.whatsapp_taak where gesprek_id = %s and status in ('Verstuurd', 'Opgepakt')"
                           " order by gemaakt desc limit 1 for update", (gs["id"],)).fetchone()
        wat = _woord(t, taak["soort"]) if taak else None
    if taak is None or wat not in STAND:
        return
    nieuw = STAND[wat]
    if taak["status"] in ("Afgerond", "Ingetrokken") or taak["status"] == nieuw:
        automatisch(con, gs, f"Taak \"{taak['titel']}\" staat al op {taak['status'].lower()}. Niets veranderd.", "taak.al")
        return
    if wat == "op" and taak["status"] != "Verstuurd":
        return      # "ik pak het op" na "lukt niet": geen stap terug zonder de meldkamer
    con.execute("update sak.whatsapp_taak set status = %s, tijden = tijden || jsonb_build_object(%s::text, now())"
                " where id = %s", (nieuw, nieuw, taak["id"]))
    c = con.execute("select naam, gebruiker_id from sak.whatsapp_contact where id = %s", (taak["contact_id"],)).fetchone()
    con.execute("insert into sak.melding_log (melding_id, door, actie, details) values (%s, %s, 'whatsapp_taak.status', %s)",
                (taak["melding_id"], c["gebruiker_id"], json.dumps({"taak": str(taak["id"]), "titel": taak["titel"],
                                                                   "wie": c["naam"], "status": nieuw})))
    if taak["opdracht_id"] and wat in ("op", "klaar") and c["gebruiker_id"]:
        from .opdrachten import _zet_status
        g = {"id": c["gebruiker_id"], "naam": c["naam"]}
        try:
            with con.transaction():     # al verder in de app: de WhatsApp-stap telt dan niet nog eens
                _zet_status(con, taak["opdracht_id"], "Ontvangen" if wat == "op" else "Afgerond", g, "whatsapp")
        except HTTPException:
            pass
    antwoord = SOORTEN[taak["soort"]]["antwoord"][wat].replace("{t}", taak["titel"])
    automatisch(con, gs, antwoord, f"taak.{wat}")


# ---------------------------------------------------------------- taken versturen

def _taak_tekst(titel: str, locatie: str, soort: str = "taak", evenement: str = "") -> str:
    plek = {"dienst": "Meld je bij"}.get(soort, "Plek")
    kop = SOORTEN[soort]["kop"] + (f" bij {evenement}" if evenement and soort != "taak" else "")
    return f"{kop}: {titel}" + (f"\n{plek}: {locatie}" if locatie else "")


def _evenement(con, project) -> str:
    r = con.execute("select naam from ssot.project where id = %s", (project,)).fetchone()
    return r["naam"] if r else ""


def _taak_klaarzetten(con, gs, tid, titel: str, locatie: str, soort: str = "taak") -> dict:
    """Binnen 24 uur: met knoppen. Daarna: het sjabloon van die soort (met dezelfde knoppen),
    en anders het gewone sjabloon met een genummerd lijstje (1, 2, 3 terug werkt ook)."""
    nu = con.execute("select now() as t").fetchone()["t"]
    s = SOORTEN[soort]
    ids = [f"t:{tid}:{k}" for k, _ in s["knoppen"]]
    titels = [n for _, n in s["knoppen"]]
    evenement = _evenement(con, gs["project_id"]) if soort != "taak" else ""
    c = whatsapp.instelling()
    if (not whatsapp.venster(gs, nu, con)["open"] and c["aanbieder"] == "meta" and whatsapp.aangesloten()
            and whatsapp.goedgekeurd(con, s["sjabloon"])):
        velden = [titel, locatie or "niet opgegeven"] if soort == "taak" else [evenement or "het evenement", titel, locatie or "niet opgegeven"]
        return {"messaging_product": "whatsapp", "recipient_type": "individual", "to": gs["telefoon"], "type": "template",
                "template": {"name": s["sjabloon"], "language": {"code": c["taal"]}, "components": [
                    {"type": "body", "parameters": [{"type": "text", "text": whatsapp.sjabloon_tekst(v)} for v in velden]},
                    *[{"type": "button", "sub_type": "quick_reply", "index": str(i),
                       "parameters": [{"type": "payload", "payload": ids[i]}]} for i in range(len(ids))]]}}
    return whatsapp.klaarzetten(con, gs, _taak_tekst(titel, locatie, soort, evenement), titels, ids)


def stuur_taak(con, *, project, melding_id, contact: dict, titel: str, locatie: str, door, opdracht_id=None,
               soort: str = "taak") -> dict:
    """Eén taak aan één contact. Zet hem klaar voor de postbode; mag WhatsApp
    het niet (buiten 24 uur, geen sjabloon), dan staat de taak er wel, met de reden."""
    gs = _gesprek_met(con, project, contact["telefoon"], contact["naam"], contact["id"], "personeel")
    tid = uuid.uuid4()
    con.execute("insert into sak.whatsapp_taak (id, project_id, melding_id, opdracht_id, contact_id, gesprek_id, titel,"
                " locatie, soort, tijden, door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, jsonb_build_object('Verstuurd', now()), %s)",
                (tid, project, melding_id, opdracht_id, contact["id"], gs["id"], titel, locatie, soort, door))
    payload, status, fout = None, "wacht", None
    try:
        payload = _taak_klaarzetten(con, gs, tid, titel, locatie, soort)
    except HTTPException as e:
        status, fout = "mislukt", str((e.detail or {}).get("fout", e.detail))[:300]
    bid = uuid.uuid4()
    tekst = _taak_tekst(titel, locatie, soort, _evenement(con, project) if soort != "taak" else "")
    con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, door, tekst, snelknop, status, automatisch,"
                " payload, fout) values (%s, %s, 'uit', %s, %s, 'taak', %s, %s, %s, %s)",
                (bid, gs["id"], door, tekst, status, None if door else "taak",
                 json.dumps(payload) if payload else None, fout))
    con.execute("update sak.whatsapp_taak set bericht_id = %s where id = %s", (bid, tid))
    from .gesprek import _sein
    _sein(con, gs)
    return {"taak": tid, "status": status, "fout": fout, "naam": contact["naam"]}


def _ontvangers(con, project, contacten: list, groepen_: list) -> list[dict]:
    vast, team = _team_ids(groepen_)
    rijen = con.execute(
        "select * from sak.whatsapp_contact where project_id = %s and afgemeld is null"
        " and (id = any(%s) or groep = any(%s) or groep_id = any(%s)) order by naam",
        (project, contacten, vast, team)).fetchall()
    return rijen


def na_opdracht(con, opdracht_id, project, melding_id, titel: str, wie: list, door) -> None:
    """Een gewone opdracht (meldkamer of teamleider) ook via WhatsApp, aan wie dat aanzette.
    Mag het uitzetten nooit laten mislukken."""
    if not wie or not whatsapp.aangesloten():
        return
    try:
        with con.transaction():
            for c in con.execute("select * from sak.whatsapp_contact where project_id = %s and gebruiker_id = any(%s)"
                                 " and afgemeld is null", (project, list(wie))).fetchall():
                stuur_taak(con, project=project, melding_id=melding_id, contact=c, titel=titel,
                           locatie="", door=door, opdracht_id=opdracht_id)
    except Exception as e:      # WhatsApp is extra; de opdracht en de push staan al
        print("opdracht via whatsapp mislukt:", repr(e), flush=True)


# ---------------------------------------------------------------- sjablonen (Meta)

TAAK_SJABLOON = "sak_taak"
SJABLONEN = [
    {"name": whatsapp.BERICHT_SJABLOON, "category": "UTILITY", "uitleg": "Elk bericht na 24 uur stilte, en een nieuw gesprek.",
     "components": [{"type": "BODY", "text": "Bericht van de meldkamer:\n\n{{1}}\n\nJe kunt hier gewoon antwoorden.",
                     "example": {"body_text": [["Kun je naar de hoofdingang komen? Daar staat iemand voor je klaar."]]}}]},
    {"name": TAAK_SJABLOON, "category": "UTILITY", "uitleg": "Een taak met de knoppen Ik pak het op, Klaar en Lukt niet.",
     "components": [{"type": "BODY", "text": "Nieuwe taak van de meldkamer: {{1}}\nPlek: {{2}}\n\nTik hieronder wat je doet.",
                     "example": {"body_text": [["Toiletten hal 2 schoonmaken", "Hal 2, achter de bar"]]}},
                    {"type": "BUTTONS", "buttons": [{"type": "QUICK_REPLY", "text": n} for _, n in KNOPPEN]}]},
    # Boaz, 15-12-2026: "ik wil er een om een gesprek te starten". Met de naam van het
    # evenement, zodat de ontvanger weet wie er appt.
    {"name": whatsapp.GESPREK_SJABLOON, "category": "UTILITY",
     "uitleg": "Een nieuw gesprek vanuit de meldkamer, met de naam van het evenement.",
     "components": [{"type": "BODY", "text": "Hallo, hier de meldkamer van de beveiliging bij {{1}}.\n\n{{2}}\n\nJe kunt gewoon antwoorden op dit bericht.",
                     "example": {"body_text": [["Sine Regno", "Je jas ligt bij de garderobe. Je kunt hem daar ophalen."]]}}]},
    # Extern personeel aansturen (politie, handhaving, straatcoach, inhuur).
    {"name": SOORTEN["inzet"]["sjabloon"], "category": "UTILITY",
     "uitleg": "Extern personeel vragen om te komen, met de knoppen Ik kom eraan, Afgehandeld en Kan niet.",
     "components": [{"type": "BODY", "text": "Verzoek van de beveiliging bij {{1}}: {{2}}\nPlek: {{3}}\n\nTik hieronder of je kunt komen.",
                     "example": {"body_text": [["Sine Regno", "Persoon weigert te vertrekken, graag assistentie", "Hoofdingang"]]}},
                    {"type": "BUTTONS", "buttons": [{"type": "QUICK_REPLY", "text": n} for _, n in SOORTEN["inzet"]["knoppen"]]}]},
    {"name": SOORTEN["dienst"]["sjabloon"], "category": "UTILITY",
     "uitleg": "Extern of ingehuurd personeel laten melden voor een dienst, met de knoppen Ik ben er, Ik kom later en Lukt niet.",
     "components": [{"type": "BODY", "text": "Je wordt verwacht bij {{1}}: {{2}}\nMeld je bij: {{3}}\n\nTik hieronder als je er bent.",
                     "example": {"body_text": [["Sine Regno", "dienst vanaf 22:00", "de hoofdingang, vraag naar de teamleider"]]}},
                    {"type": "BUTTONS", "buttons": [{"type": "QUICK_REPLY", "text": n} for _, n in SOORTEN["dienst"]["knoppen"]]}]},
    # Meta weigert een sjabloon dat met een invulveld begint of eindigt: er staat altijd tekst omheen.
    {"name": whatsapp.INFO_SJABLOON, "category": "UTILITY",
     "uitleg": "Informatie doorgeven aan contacten en groepen (Informatie in de meldkamer).",
     "components": [{"type": "BODY", "text": "Informatie van de meldkamer:\n\n{{1}}\n\nVragen? Antwoord gewoon op dit bericht.",
                     "example": {"body_text": [["De nooduitgang bij hal 2 is dicht. Stuur mensen via de hoofdingang."]]}}]},
    # Cameralink (beeld.py, uitnodigen): de link zit in de knop, het vaste begin keurt Meta mee goed.
    {"name": "sak_camera", "category": "UTILITY",
     "uitleg": "Iemand vragen live beeld te delen met de telefooncamera (Beeld in de meldkamer), met een knop naar de eigen, tijdelijke link.",
     "components": [{"type": "BODY", "text": "De meldkamer van de beveiliging bij {{1}} vraagt je om live beeld te delen met je telefooncamera.\n\nDe link werkt tot {{2}} en is alleen voor jou: stuur hem niet door. Je kiest zelf of je geluid meestuurt.",
                     "example": {"body_text": [["Sine Regno", "23:30"]]}},
                    {"type": "BUTTONS", "buttons": [{"type": "URL", "text": "Camera openen",
                                                     "url": "https://securityassistancekit.nl/sak/beeld/c/{{1}}",
                                                     "example": ["https://securityassistancekit.nl/sak/beeld/c/beeld_voorbeeld"]}]}]},
    {"name": whatsapp.STATUS_SJABLOON, "category": "UTILITY",
     "uitleg": "Statusupdate aan een melder die de laatste 24 uur niets stuurde.",
     "components": [{"type": "BODY", "text": "Update over je melding bij de beveiliging:\n\n{{1}}\n\nIs er nog iets? Stuur gerust een bericht.",
                     "example": {"body_text": [["Je melding M-0012 is afgehandeld. Dank je wel voor het melden."]]}}]},
]


def _waba() -> str:
    return whatsapp.instelling().get("waba", "")


def _graph(methode: str, pad: str, data: dict | None = None) -> dict:
    import urllib.error
    import urllib.request
    c = whatsapp.instelling()
    req = urllib.request.Request(f"{c['api']}/{pad}", method=methode,
                                 data=json.dumps(data).encode() if data is not None else None,
                                 headers={"Authorization": f"Bearer {c['token']}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            fout = json.loads(e.read() or b"{}").get("error", {})
        except ValueError:
            fout = {}
        raise HTTPException(502, {"fout": f"Meta zegt: {fout.get('error_user_msg') or fout.get('message') or e.reason}"})
    except OSError as e:
        raise HTTPException(502, {"fout": f"Meta is niet bereikbaar: {e}"})


def _sjabloon_stand(con) -> dict:
    c = whatsapp.instelling()
    rijen = {r["naam"]: r for r in con.execute("select * from sak.whatsapp_sjabloon").fetchall()}
    return {"aanbieder": c["aanbieder"], "kan": c["aanbieder"] == "meta" and whatsapp.aangesloten() and bool(_waba()),
            "waba": bool(_waba()), "eigen": c["sjabloon"] or None,
            "sjablonen": [{"naam": s["name"], "uitleg": s["uitleg"],
                           "tekst": s["components"][0]["text"],
                           "knoppen": [b["text"] for x in s["components"] if x["type"] == "BUTTONS" for b in x["buttons"]],
                           "status": rijen[s["name"]]["status"] if s["name"] in rijen else None,
                           "reden": rijen[s["name"]]["reden"] if s["name"] in rijen else None,
                           "gecontroleerd": rijen[s["name"]]["gecontroleerd"].isoformat() if s["name"] in rijen else None}
                          for s in SJABLONEN]}


def _vernieuw(con) -> None:
    d = _graph("GET", f"{_waba()}/message_templates?fields=name,status,language,rejected_reason&limit=200")
    bij_meta = {(x.get("name"), x.get("language")): x for x in d.get("data") or []}
    taal = whatsapp.instelling()["taal"]
    for s in SJABLONEN:
        x = bij_meta.get((s["name"], taal))
        if x is None:
            con.execute("delete from sak.whatsapp_sjabloon where naam = %s", (s["name"],))
            continue
        reden = x.get("rejected_reason")
        con.execute("insert into sak.whatsapp_sjabloon (naam, taal, status, reden) values (%s, %s, %s, %s)"
                    " on conflict (naam) do update set taal = excluded.taal, status = excluded.status, reden = excluded.reden,"
                    " gecontroleerd = now()", (s["name"], taal, str(x.get("status") or "ONBEKEND"),
                                               None if reden in (None, "NONE") else str(reden)[:300]))


def _beheerder():
    from .opdrachtgevers import beheerder
    return beheerder


def _kan_meta() -> None:
    if whatsapp.instelling()["aanbieder"] != "meta" or not whatsapp.aangesloten():
        raise HTTPException(409, {"fout": "Sjablonen aanvragen kan alleen met Meta, en als WhatsApp aangesloten is."})
    if not _waba():
        raise HTTPException(409, {"fout": "Vul eerst het WhatsApp Business-account-id (WABA) in op de Systeempagina."})


@router.get("/api/sak/whatsapp/sjablonen")
def sjablonen(g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        return _sjabloon_stand(con)


@router.post("/api/sak/whatsapp/sjablonen/vernieuwen")
def sjablonen_vernieuwen(g: dict = Depends(_beheerder())):
    _kan_meta()
    with pool().connection() as con:
        _vernieuw(con)
        return _sjabloon_stand(con)


@router.post("/api/sak/whatsapp/sjablonen/aanvragen")
def sjablonen_aanvragen(request: Request, g: dict = Depends(_beheerder())):
    """Vraagt de SAK-sjablonen aan die er bij Meta nog niet zijn. Meta keurt ze
    meestal binnen minuten tot een dag goed; daarna 'Vernieuwen'."""
    _kan_meta()
    taal = whatsapp.instelling()["taal"]
    with pool().connection() as con:
        _vernieuw(con)
        bestaand = {r["naam"] for r in con.execute("select naam from sak.whatsapp_sjabloon").fetchall()}
        aangevraagd = []
        for s in SJABLONEN:
            if s["name"] in bestaand:
                continue
            r = _graph("POST", f"{_waba()}/message_templates",
                       {"name": s["name"], "language": taal, "category": s["category"], "components": s["components"]})
            con.execute("insert into sak.whatsapp_sjabloon (naam, taal, status) values (%s, %s, %s)"
                        " on conflict (naam) do update set status = excluded.status, gecontroleerd = now()",
                        (s["name"], taal, str(r.get("status") or "PENDING")))
            aangevraagd.append(s["name"])
        _audit(con, g["id"], "whatsapp.sjablonen_aangevraagd", _ip(request), sjablonen=aangevraagd)
        return _sjabloon_stand(con)


# ---------------------------------------------------------------- beheer: ontvangstbevestiging

class Bevestiging(BaseModel):
    aan: bool
    tekst: str = Field(min_length=1, max_length=1000)


@router.put("/api/sak/whatsapp/bevestiging")
def bevestiging(body: Bevestiging, request: Request, g: dict = Depends(_beheerder())):
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf de tekst van de bevestiging."})
    with pool().connection() as con:
        con.execute("insert into sak.whatsapp (id, bevestiging, bevestiging_tekst, door) values (1, %s, %s, %s)"
                    " on conflict (id) do update set bevestiging = excluded.bevestiging,"
                    " bevestiging_tekst = excluded.bevestiging_tekst, door = excluded.door, gewijzigd = now()",
                    (body.aan, tekst, g["id"]))
        _audit(con, g["id"], "whatsapp.bevestiging", _ip(request), aan=body.aan)
        return whatsapp.stand(con)


class Onbemand(BaseModel):
    aan: bool
    tekst: str = Field(min_length=1, max_length=1000)


@router.put("/api/sak/whatsapp/onbemand")
def onbemand(body: Onbemand, request: Request, g: dict = Depends(_beheerder())):
    """Het antwoord als het nummer aan geen evenement hangt (dan is er niemand)."""
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf de tekst voor als er niemand is."})
    with pool().connection() as con:
        con.execute("insert into sak.whatsapp (id, onbemand, onbemand_tekst, door) values (1, %s, %s, %s)"
                    " on conflict (id) do update set onbemand = excluded.onbemand,"
                    " onbemand_tekst = excluded.onbemand_tekst, door = excluded.door, gewijzigd = now()",
                    (body.aan, tekst, g["id"]))
        _audit(con, g["id"], "whatsapp.onbemand", _ip(request), aan=body.aan)
        return whatsapp.stand(con)


class StatusTeksten(BaseModel):
    teksten: dict[str, str] = Field(max_length=20)


@router.put("/api/sak/whatsapp/statusteksten")
def statusteksten(body: StatusTeksten, request: Request, g: dict = Depends(_beheerder())):
    """Eigen teksten voor de statusupdates aan melders. Leeg of gelijk aan de
    standaard = de standaard (zo verandert een latere verbetering mee)."""
    from . import melder
    eigen = {}
    for k, v in body.teksten.items():
        if k not in melder.TEKST:
            raise HTTPException(422, {"fout": f"Onbekende stap: {k}."})
        v = v.strip()
        if len(v) > 1000:
            raise HTTPException(422, {"fout": "Een tekst mag hooguit 1000 tekens zijn."})
        if v and v != melder.TEKST[k]:
            eigen[k] = v
    with pool().connection() as con:
        con.execute("insert into sak.whatsapp (id, status_teksten, door) values (1, %s, %s)"
                    " on conflict (id) do update set status_teksten = excluded.status_teksten, door = excluded.door,"
                    " gewijzigd = now()", (json.dumps(eigen), g["id"]))
        _audit(con, g["id"], "whatsapp.statusteksten", _ip(request), eigen=sorted(eigen))
        return whatsapp.stand(con)


# ---------------------------------------------------------------- contacten (meldkamer)

def _mag_project(g: dict, project) -> None:
    from .veld import binnen
    binnen(g, project)


def _contact_uit(con, r, nu) -> dict:
    return {"id": str(r["id"]), "naam": r["naam"], "telefoon": _kort(r["telefoon"]), "groep": r["groep"],
            "groepNaam": r.get("team") or groep_naam(r["groep"]), "account": r["gebruiker_id"] is not None,
            "team": TEAM + str(r["groep_id"]) if r.get("groep_id") and r.get("team") else None,
            "toestemming": r["toestemming"], "afgemeld": r["afgemeld"].isoformat() if r["afgemeld"] else None,
            "open": r.get("open", 0)}


@router.get("/api/sak/whatsapp/contacten")
def contacten(project: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    _mag_project(g, project)
    with pool().connection() as con:
        nu = con.execute("select now() as t").fetchone()["t"]
        rijen = con.execute(
            "select c.*, gr.naam as team, (select count(*) from sak.whatsapp_taak t where t.contact_id = c.id"
            "   and t.status in ('Verstuurd', 'Opgepakt')) as open"
            " from sak.whatsapp_contact c left join sak.groep gr on gr.id = c.groep_id and gr.actief"
            " where c.project_id = %s order by c.afgemeld is not null, gr.naam nulls last, c.groep, c.naam",
            (project,)).fetchall()
        return {"contacten": [_contact_uit(con, r, nu) for r in rijen], "groepen": groepen() + teams(con, project),
                "whatsapp": whatsapp.stand(con)}


class NieuwContact(BaseModel):
    id: uuid.UUID
    project: uuid.UUID
    naam: str = Field(min_length=1, max_length=100)
    telefoon: str = Field(min_length=6, max_length=30)
    groep: str = Field(min_length=1, max_length=45)     # werkplek-id, of "team:<id>" (groep uit Beheer)
    toestemming: bool


@router.post("/api/sak/whatsapp/contacten")
def contact_toevoegen(body: NieuwContact, request: Request, g: dict = Depends(sak_gebruiker)):
    _mag_project(g, body.project)
    if not body.toestemming:
        raise HTTPException(422, {"fout": "Alleen met toestemming: vraag eerst of de persoon via WhatsApp berichten wil krijgen."})
    team = None
    if body.groep.startswith(TEAM):
        team = _team_ids([body.groep])[1][0]
    elif body.groep not in {x["id"] for x in groepen()}:
        raise HTTPException(422, {"fout": "Onbekende groep."})
    tel, naam = nummer(body.telefoon), body.naam.strip()
    if not naam:
        raise HTTPException(422, {"fout": "Vul een naam in."})
    with pool().connection() as con:
        if not con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone():
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        groep = body.groep
        if team:
            gr = con.execute("select werkplek from sak.groep where id = %s and project_id = %s and actief",
                             (team, body.project)).fetchone()
            if gr is None:
                raise HTTPException(422, {"fout": "Onbekende groep."})
            groep = gr["werkplek"] or "overig"
        hoe = {"tijd": datetime.now(timezone.utc).isoformat(), "door": g["naam"], "hoe": "meldkamer"}
        r = con.execute(
            "insert into sak.whatsapp_contact (id, project_id, naam, telefoon, groep, groep_id, toestemming, door)"
            " values (%s, %s, %s, %s, %s, %s, %s, %s)"
            " on conflict (project_id, telefoon) do update set naam = excluded.naam, groep = excluded.groep,"
            "   groep_id = excluded.groep_id, toestemming = excluded.toestemming, afgemeld = null"
            " returning id", (body.id, body.project, naam, tel, groep, team, json.dumps(hoe), g["id"])).fetchone()
        _audit(con, g["id"], "whatsapp.contact", _ip(request), contact=str(r["id"]), groep=body.groep)
    return contacten(body.project, g)


@router.post("/api/sak/whatsapp/contacten/{cid}/afmelden")
def contact_afmelden(cid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        r = con.execute("update sak.whatsapp_contact set afgemeld = coalesce(afgemeld, now()) where id = %s"
                        " returning project_id", (cid,)).fetchone()
        if r is None:
            raise HTTPException(404, {"fout": "Dit contact bestaat niet."})
        _mag_project(g, r["project_id"])
        _audit(con, g["id"], "whatsapp.contact_afgemeld", _ip(request), contact=str(cid))
    return contacten(r["project_id"], g)


# ---------------------------------------------------------------- gesprek starten (meldkamer)

class Starten(BaseModel):
    id: uuid.UUID                              # van het eerste bericht: opnieuw versturen = één bericht
    project: uuid.UUID
    tekst: str = Field(min_length=1, max_length=2000)
    contact: uuid.UUID | None = None           # een contact uit de lijst
    melding: uuid.UUID | None = None           # de melder van deze melding (als die zijn nummer gaf)
    telefoon: str | None = Field(default=None, max_length=30)
    naam: str = Field(default="", max_length=100)


@router.post("/api/sak/gesprekken")
def starten(body: Starten, request: Request, g: dict = Depends(sak_gebruiker)):
    """De meldkamer begint een WhatsApp-gesprek. Is er al een open gesprek met dit
    nummer, dan gaat het bericht daarin (één gesprek per nummer)."""
    from .gesprek import Uit, _uit, sturen
    _mag_project(g, body.project)
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst iets."})
    if not whatsapp.aangesloten():
        raise HTTPException(503, {"fout": "WhatsApp is nog niet aangesloten. Zie Beheer → WhatsApp."})
    with pool().connection() as con:
        bestaat = con.execute("select gesprek_id from sak.gesprek_bericht where id = %s", (body.id,)).fetchone()
        if bestaat:
            gs = con.execute("select * from sak.gesprek where id = %s", (bestaat["gesprek_id"],)).fetchone()
            if gs["project_id"] != body.project:
                raise HTTPException(409, {"fout": "Dit bericht hoort bij een ander evenement."})
            return _uit(con, gs)
        contact_id, melding_id, soort = None, None, "bericht"
        if body.contact:
            c = con.execute("select * from sak.whatsapp_contact where id = %s and project_id = %s",
                            (body.contact, body.project)).fetchone()
            if c is None:
                raise HTTPException(404, {"fout": "Dit contact bestaat niet (meer)."})
            if c["afgemeld"]:
                raise HTTPException(409, {"fout": f"{c['naam']} heeft zich afgemeld voor WhatsApp."})
            tel, naam, contact_id, soort = c["telefoon"], c["naam"], c["id"], "personeel"
        elif body.melding:
            m = con.execute("select contact, project_id from sak.melding where id = %s", (body.melding,)).fetchone()
            if m is None or m["project_id"] != body.project:
                raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
            ct = m["contact"] or {}
            if ct.get("anon", True) or not ct.get("telefoon"):
                raise HTTPException(422, {"fout": "De melder gaf geen telefoonnummer."})
            tel, naam, melding_id, soort = nummer(ct["telefoon"]), ct.get("naam") or "", body.melding, "melding"
        else:
            tel, naam = nummer(body.telefoon or ""), body.naam.strip()
        gs = _gesprek_met(con, body.project, tel, naam, contact_id, soort, melding_id)
        if gs["project_id"] != body.project:
            raise HTTPException(409, {"fout": "Met dit nummer loopt al een gesprek bij een ander evenement. Sluit dat eerst."})
        # Mag WhatsApp het? Zo niet: niets aanmaken (de transactie rolt terug).
        whatsapp.klaarzetten(con, gs, tekst, voorkeur=whatsapp.GESPREK_SJABLOON,
                             params=[_evenement(con, body.project) or "het evenement", tekst])
        _audit(con, g["id"], "gesprek.gestart", _ip(request), gesprek=str(gs["id"]), contact=str(contact_id) if contact_id else None,
               melding=str(melding_id) if melding_id else None)
        if melding_id:
            _log(con, melding_id, g, "gesprek.gestart", gesprek=str(gs["id"]), kanaal="whatsapp")
        gid = gs["id"]
    return sturen(gid, Uit(id=body.id, tekst=tekst), request, g)


# ---------------------------------------------------------------- taken (meldkamer)

def _taak_uit(r) -> dict:
    return {"id": str(r["id"]), "meldingId": str(r["melding_id"]), "titel": r["titel"], "locatie": r["locatie"],
            "soort": r["soort"], "status": r["status"], "tijden": r["tijden"], "gemaakt": r["gemaakt"].isoformat(),
            "opdrachtId": str(r["opdracht_id"]) if r["opdracht_id"] else None,
            "wie": r["naam"], "groep": r["groep"], "groepNaam": r.get("team") or groep_naam(r["groep"]), "gesprekId": str(r["gesprek_id"]),
            "bericht": r.get("bstatus"), "fout": r.get("bfout")}


TAAK_SQL = ("select t.*, c.naam, c.groep, gr.naam as team, b.status as bstatus, b.fout as bfout from sak.whatsapp_taak t"
            " join sak.whatsapp_contact c on c.id = t.contact_id left join sak.groep gr on gr.id = c.groep_id"
            " left join sak.gesprek_bericht b on b.id = t.bericht_id")


def taken_in_gesprek(con, gid) -> list[dict]:
    return [_taak_uit(r) for r in con.execute(TAAK_SQL + " where t.gesprek_id = %s order by t.gemaakt", (gid,)).fetchall()]


def taken_bij(con, mid) -> list[dict]:
    return [_taak_uit(r) for r in con.execute(TAAK_SQL + " where t.melding_id = %s order by t.gemaakt, c.naam", (mid,)).fetchall()]


@router.get("/api/sak/whatsapp/taken")
def taken(project: uuid.UUID, g: dict = Depends(sak_gebruiker)):
    """Open taken, en wat de afgelopen 12 uur klaar of ingetrokken is."""
    _mag_project(g, project)
    with pool().connection() as con:
        rijen = con.execute(TAAK_SQL + " where t.project_id = %s and (t.status in ('Verstuurd', 'Opgepakt', 'Lukt niet')"
                            " or t.gemaakt > now() - interval '12 hours') order by t.gemaakt desc, c.naam limit 200",
                            (project,)).fetchall()
        return {"taken": [_taak_uit(r) for r in rijen]}


class NieuweTaak(BaseModel):
    id: uuid.UUID                             # van de melding als die nieuw is; opnieuw versturen = één keer
    project: uuid.UUID
    titel: str = Field(min_length=1, max_length=200)
    locatie: str = Field(default="", max_length=200)
    melding: uuid.UUID | None = None          # bij een bestaande melding
    contacten: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    groepen: list[str] = Field(default_factory=list, max_length=40)
    soort: Literal["taak", "inzet", "dienst"] = "taak"


@router.post("/api/sak/whatsapp/taken")
def taak_uitzetten(body: NieuweTaak, request: Request, g: dict = Depends(sak_gebruiker)):
    _mag_project(g, body.project)
    titel, locatie = body.titel.strip(), body.locatie.strip()
    if not titel:
        raise HTTPException(422, {"fout": "Schrijf op wat de taak is."})
    if not whatsapp.aangesloten():
        raise HTTPException(503, {"fout": "WhatsApp is nog niet aangesloten. Zie Beheer → WhatsApp."})
    with pool().connection() as con:
        if con.execute("select 1 from sak.whatsapp_taak t join sak.melding m on m.id = t.melding_id"
                       " where t.melding_id = %s and t.door = %s and t.gemaakt > now() - interval '1 minute'"
                       " and t.titel = %s", (body.melding or body.id, g["id"], titel)).fetchone():
            return {"taken": taken_bij(con, body.melding or body.id), "meldingId": str(body.melding or body.id)}
        wie = _ontvangers(con, body.project, list(body.contacten), list(body.groepen))
        if not wie:
            raise HTTPException(422, {"fout": "Kies wie de taak krijgt: personen of een groep met contacten."})
        if body.melding:
            m = con.execute("select project_id, status from sak.melding where id = %s for update", (body.melding,)).fetchone()
            if m is None or m["project_id"] != body.project:
                raise HTTPException(404, {"fout": "Deze melding bestaat niet."})
            if m["status"] in ("Opgelost", "Afgewezen"):
                raise HTTPException(409, {"fout": f"Deze melding is al {m['status'].lower()}."})
            mid = body.melding
            if m["status"] == "Nieuw":
                con.execute("update sak.melding set status = 'In behandeling',"
                            " in_behandeling = jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())"
                            " where id = %s", (str(g["id"]), g["naam"], mid))
                _log(con, mid, g, "in_behandeling")
        else:
            og = con.execute("select opdrachtgever_id from ssot.project where id = %s", (body.project,)).fetchone()
            if og is None:
                raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
            mid = body.id
            con.execute(
                "insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, plaats, door,"
                " type, prioriteit, locatie, tekst, status, in_behandeling, kanaal)"
                " values (%s, %s, %s, now(), 'medewerker', 'taak', 'club', %s, 'Taak', 'P3', %s, %s, 'In behandeling',"
                "         jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now()), 'whatsapp')",
                (mid, og["opdrachtgever_id"], body.project, g["id"], locatie, titel, str(g["id"]), g["naam"]))
            _log(con, mid, g, "binnengekomen", taak=True, via="whatsapp")
            _log(con, mid, g, "in_behandeling")
        # Wie ook een SAK-account in dit evenement heeft: ook een gewone opdracht (de app, de push, de teller).
        personeel = {r["gebruiker_id"] for r in con.execute(
            "select p.gebruiker_id from sak.personeel p join auth.gebruiker u on u.id = p.gebruiker_id"
            " where p.project_id = %s and p.actief and p.rol is not null and u.ingetrokken is null"
            " and p.gebruiker_id = any(%s)", (body.project, [c["gebruiker_id"] for c in wie if c["gebruiker_id"]])).fetchall()}
        resultaat = []
        for c in wie:
            oid = None
            if c["gebruiker_id"] in personeel and body.soort != "dienst":     # melden voor een dienst is geen opdracht
                oid = uuid.uuid4()
                con.execute("insert into sak.opdracht (id, melding_id, project_id, titel, toegewezen, tijden, uitgezet_door)"
                            " values (%s, %s, %s, %s, %s, jsonb_build_object('Uitgezet', now()), %s)",
                            (oid, mid, body.project, titel, [c["gebruiker_id"]], g["id"]))
                from .opdrachten import _push
                _push([c["gebruiker_id"]], "Nieuwe opdracht", titel, oid)
            resultaat.append(stuur_taak(con, project=body.project, melding_id=mid, contact=c, titel=titel,
                                        locatie=locatie, door=g["id"], opdracht_id=oid, soort=body.soort))
        _log(con, mid, g, "whatsapp_taak.uitgezet", titel=titel, soort=SOORTEN[body.soort]["naam"], aan=[c["naam"] for c in wie],
             groepen=groepnamen(con, list(body.groepen)), taken=[str(r["taak"]) for r in resultaat],
             mislukt=[r["naam"] for r in resultaat if r["status"] == "mislukt"])
        _audit(con, g["id"], "whatsapp.taak", _ip(request), melding=str(mid), aantal=len(wie))
        return {"taken": taken_bij(con, mid), "meldingId": str(mid)}


@router.post("/api/sak/whatsapp/taken/{tid}/intrekken")
def taak_intrekken(tid: uuid.UUID, request: Request, g: dict = Depends(sak_gebruiker)):
    with pool().connection() as con:
        t = con.execute("select * from sak.whatsapp_taak where id = %s for update", (tid,)).fetchone()
        if t is None:
            raise HTTPException(404, {"fout": "Deze taak bestaat niet."})
        _mag_project(g, t["project_id"])
        if t["status"] in ("Afgerond", "Ingetrokken"):
            raise HTTPException(409, {"fout": f"Deze taak is al {t['status'].lower()}."})
        con.execute("update sak.whatsapp_taak set status = 'Ingetrokken', tijden = tijden || jsonb_build_object('Ingetrokken', now())"
                    " where id = %s", (tid,))
        c = con.execute("select naam from sak.whatsapp_contact where id = %s", (t["contact_id"],)).fetchone()
        _log(con, t["melding_id"], g, "whatsapp_taak.status", taak=str(tid), titel=t["titel"], wie=c["naam"], status="Ingetrokken")
        gs = con.execute("select * from sak.gesprek where id = %s", (t["gesprek_id"],)).fetchone()
        if gs["gesloten"] is None and gs["geanonimiseerd"] is None:
            automatisch(con, gs, f"Taak \"{t['titel']}\" is ingetrokken door de meldkamer. Je hoeft er niets meer mee.",
                        "taak.ingetrokken", door=g["id"])
        return {"taken": taken_bij(con, t["melding_id"])}


# ---------------------------------------------------------------- informatie doorgeven (meldkamer)

class Informatie(BaseModel):
    id: uuid.UUID                             # opnieuw versturen = één keer
    project: uuid.UUID
    tekst: str = Field(min_length=1, max_length=1000)
    contacten: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    groepen: list[str] = Field(default_factory=list, max_length=40)


@router.post("/api/sak/whatsapp/informatie")
def informatie(body: Informatie, request: Request, g: dict = Depends(sak_gebruiker)):
    """Informatie doorgeven (Boaz, 15-12-2026): één bericht aan personen en/of hele
    groepen, zonder knoppen. Elk bericht komt in het gesprek met die persoon, dus
    een antwoord komt daar binnen. Buiten 24 uur via het sjabloon sak_info."""
    _mag_project(g, body.project)
    tekst = body.tekst.strip()
    if not tekst:
        raise HTTPException(422, {"fout": "Schrijf eerst wat je wilt doorgeven."})
    if not whatsapp.aangesloten():
        raise HTTPException(503, {"fout": "WhatsApp is nog niet aangesloten. Zie Beheer → WhatsApp."})
    from .gesprek import _sein
    with pool().connection() as con:
        wie = _ontvangers(con, body.project, list(body.contacten), list(body.groepen))
        if not wie:
            raise HTTPException(422, {"fout": "Kies wie het krijgt: personen of een groep met contacten."})
        uit = []
        for c in wie:
            bid = uuid.uuid5(body.id, str(c["id"]))
            al = con.execute("select status, fout from sak.gesprek_bericht where id = %s", (bid,)).fetchone()
            if al is None:
                gs = _gesprek_met(con, body.project, c["telefoon"], c["naam"], c["id"], "personeel")
                payload, status, fout = None, "wacht", None
                try:
                    payload = whatsapp.klaarzetten(con, gs, tekst, voorkeur=whatsapp.INFO_SJABLOON)
                except HTTPException as e:
                    status, fout = "mislukt", str((e.detail or {}).get("fout", e.detail))[:300]
                con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, door, tekst, snelknop, status, payload, fout)"
                            " values (%s, %s, 'uit', %s, %s, 'info', %s, %s, %s)",
                            (bid, gs["id"], g["id"], tekst, status, json.dumps(payload) if payload else None, fout))
                _sein(con, gs)
                al = {"status": status, "fout": fout}
            uit.append({"naam": c["naam"], "groepNaam": groepnamen(con, [TEAM + str(c["groep_id"])])[0] if c["groep_id"] else groep_naam(c["groep"]), "status": al["status"], "fout": al["fout"]})
        _audit(con, g["id"], "whatsapp.informatie", _ip(request), project=str(body.project), aantal=len(wie),
               groepen=list(body.groepen))
        return {"ontvangers": uit, "mislukt": sum(1 for x in uit if x["status"] == "mislukt")}


# ---------------------------------------------------------------- personeel: zelf aanzetten in de app

class MijnWhatsapp(BaseModel):
    aan: bool
    telefoon: str = Field(default="", max_length=30)


def _personeel():
    from .opdrachten import personeel_gebruiker
    return personeel_gebruiker


def _mijn_stand(con, g) -> dict:
    r = con.execute("select telefoon, afgemeld from sak.whatsapp_contact where gebruiker_id = %s"
                    " order by afgemeld is null desc, gemaakt desc limit 1", (g["id"],)).fetchone()
    return {"aan": bool(r and r["afgemeld"] is None), "telefoon": _kort(r["telefoon"]) if r else None,
            "aangesloten": whatsapp.aangesloten()}


@router.get("/api/mobiel/whatsapp")
def mijn_whatsapp(g: dict = Depends(_personeel())):
    with pool().connection() as con:
        return _mijn_stand(con, g)


@router.put("/api/mobiel/whatsapp")
def mijn_whatsapp_zetten(body: MijnWhatsapp, request: Request, g: dict = Depends(_personeel())):
    """Toestemming van de medewerker zelf: taken ook via WhatsApp, in elk evenement waar hij werkt."""
    with pool().connection() as con:
        if not body.aan:
            con.execute("update sak.whatsapp_contact set afgemeld = now() where gebruiker_id = %s and afgemeld is null", (g["id"],))
            _audit(con, g["id"], "whatsapp.zelf_uit", _ip(request))
            return _mijn_stand(con, g)
        if body.telefoon.strip():
            tel = nummer(body.telefoon)
        else:
            r = con.execute("select telefoon from sak.whatsapp_contact where gebruiker_id = %s order by gemaakt desc limit 1",
                            (g["id"],)).fetchone()
            if r is None:
                raise HTTPException(422, {"fout": "Vul je 06-nummer in."})
            tel = r["telefoon"]
        hoe = json.dumps({"tijd": datetime.now(timezone.utc).isoformat(), "door": g["naam"], "hoe": "app"})
        for p in g["plekken"]:
            wp = werkplekken.van_rol(p["rol"])
            con.execute(
                "insert into sak.whatsapp_contact (id, project_id, naam, telefoon, groep, gebruiker_id, toestemming, door)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s)"
                " on conflict (project_id, telefoon) do update set naam = excluded.naam, groep = excluded.groep,"
                "   gebruiker_id = excluded.gebruiker_id, toestemming = excluded.toestemming, afgemeld = null",
                (uuid.uuid4(), p["project_id"], g["naam"][:100], tel, wp["id"] if wp else "overig", g["id"], hoe, g["id"]))
        # Een ander nummer dan eerst: het oude niet meer gebruiken.
        con.execute("update sak.whatsapp_contact set afgemeld = now() where gebruiker_id = %s and telefoon <> %s"
                    " and afgemeld is null", (g["id"], tel))
        _audit(con, g["id"], "whatsapp.zelf_aan", _ip(request))
        return _mijn_stand(con, g)
