"""WhatsApp, klaar om aan te zetten (Boaz, 09-12-2026: "maak alvast
voorbereidingen voor de whatsapp als ik die aan wil sluiten met pay as you go").

Gekozen: de WhatsApp Cloud API van Meta zelf, zonder tussenpartij. Geen
abonnement: je betaalt per afgeleverd bericht dat jij stuurt, berichten die
binnenkomen zijn gratis. Een tussenpartij (Twilio, MessageBird) kan later ook:
alleen `_post` en `webhook` horen dan anders te praten; de rest van SAK ziet
alleen sak.gesprek.

Aanzetten = vijf sleutels, op de Systeempagina (/sak/systeem, sleutels.py) of
als omgevingsvariabelen op de server (docs/whatsapp.md). De Systeempagina gaat voor:

  WHATSAPP_TOKEN          permanente toegangssleutel (systeemgebruiker in Meta Business)
  WHATSAPP_TELEFOON_ID    het id van het WhatsApp-nummer (niet het nummer zelf)
  WHATSAPP_APP_GEHEIM     app secret: daarmee controleren we dat een webhook echt van Meta komt
  WHATSAPP_VERIFIEER      een zelfgekozen woord, ook in te vullen bij Meta (webhook-controle)
  WHATSAPP_SJABLOON       (mag leeg) naam van een goedgekeurd sjabloon met één tekstveld,
                          voor berichten na het 24-uursvenster
  WHATSAPP_TAAL           (mag leeg, standaard nl) taal van dat sjabloon

Ontbreekt er één van de eerste vier, dan staat WhatsApp uit: de webhook
antwoordt 404 en de meldkamer zegt "niet aangesloten". Niets anders verandert.

Regels van WhatsApp die hier zijn ingebouwd:
- Binnen 24 uur na het laatste bericht van iemand mag je vrij terugschrijven
  (en knoppen sturen). Daarna alleen een goedgekeurd sjabloon.
- Meta stuurt een webhook soms twee keer: elk bericht heeft een eigen id
  (extern_id, uniek), dus dubbel = één keer.
- Elke webhook draagt een handtekening (X-Hub-Signature-256). Zonder geldige
  handtekening doen we niets.

Twilio als tweede aansluiting (Boaz, 13-12-2026: "de twillio optie moet er ook
gelijk bij worden gebouwd"). Kiezen met WHATSAPP_AANBIEDER=twilio, plus:

  TWILIO_ACCOUNT_SID      Account SID (AC...)
  TWILIO_AUTH_TOKEN       Auth token: versturen én de handtekening van Twilio controleren
  TWILIO_WHATSAPP_NUMMER  het WhatsApp-nummer bij Twilio, bv. +14155238886 (sandbox)
  WHATSAPP_SJABLOON       bij Twilio: de Content SID (HX...) van een goedgekeurd sjabloon

De rest van SAK merkt het verschil niet: het bericht wordt klaargezet in de
vorm van Meta (zo staat het ook in sak.gesprek_bericht.payload) en pas bij het
versturen omgezet. Twilio kent geen knoppen zonder vooraf gemaakt sjabloon, dus
antwoordknoppen worden een genummerd lijstje; "1" terug wordt het eerste
antwoord. Binnenkomen: POST /api/whatsapp/twilio (formulier, X-Twilio-Signature).
"""
import base64
import hashlib
import hmac
import json
import os
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from .auth import _audit, _ip
from .db import pool
from . import sleutels

router = APIRouter()

VENSTER = timedelta(hours=24)
# Wie het nummer appt, is op het feest: het nummer is alleen bemand als wij er
# zijn (Boaz, 15-12-2026). Dus geen "bel 112" in wat we automatisch terugsturen;
# binnen loopt het via de beveiliging. 112 staat wel op de publieke site, op de
# meldpagina bij een melding op straat, en in ONBEMAND (dan is er niemand van ons).
BEVESTIGING = ("Dank je voor je bericht aan de beveiliging. We lezen mee en reageren zo snel mogelijk. "
               "Is het dringend? Zet erbij waar je bent, dan komen we naar je toe.")
ONBEMAND = ("Dit nummer is alleen bemand tijdens evenementen waar wij de beveiliging doen. Nu leest er niemand mee. "
            "Bij direct gevaar: bel 112. Geen spoed? Bel de politie op 0900-8844.")
ONBEMAND_PAUZE = "12 hours"
API = "https://graph.facebook.com/v23.0"
TWILIO_API = "https://api.twilio.com"


def instelling() -> dict:
    """Uit de Systeempagina (sleutels.py), anders uit de omgeving zoals voorheen."""
    w = sleutels.waarde
    return {"token": w("WHATSAPP_TOKEN"), "telefoon_id": w("WHATSAPP_TELEFOON_ID"),
            "geheim": w("WHATSAPP_APP_GEHEIM"), "verifieer": w("WHATSAPP_VERIFIEER"),
            "sjabloon": w("WHATSAPP_SJABLOON"), "waba": w("WHATSAPP_WABA_ID"), "taal": w("WHATSAPP_TAAL") or "nl",
            "api": os.environ.get("WHATSAPP_API", "") or API,
            "aanbieder": "twilio" if w("WHATSAPP_AANBIEDER").strip().lower() == "twilio" else "meta",
            "twilio_sid": w("TWILIO_ACCOUNT_SID"), "twilio_token": w("TWILIO_AUTH_TOKEN"),
            "twilio_nummer": "".join(ch for ch in w("TWILIO_WHATSAPP_NUMMER") if ch.isdigit()),
            "twilio_api": os.environ.get("TWILIO_API", "") or TWILIO_API}


def _meta_aan(c: dict) -> bool:
    return c["aanbieder"] == "meta" and all(c[k] for k in ("token", "telefoon_id", "geheim", "verifieer"))


def _twilio_aan(c: dict) -> bool:
    return c["aanbieder"] == "twilio" and all(c[k] for k in ("twilio_sid", "twilio_token", "twilio_nummer"))


def aangesloten() -> bool:
    c = instelling()
    return _meta_aan(c) or _twilio_aan(c)


def stand(con) -> dict:
    r = con.execute("select w.project_id, p.naam from sak.whatsapp w left join ssot.project p on p.id = w.project_id"
                    " where w.id = 1").fetchone()
    c = instelling()
    b = con.execute("select bevestiging, bevestiging_tekst, onbemand, onbemand_tekst from sak.whatsapp where id = 1").fetchone()
    from . import melder
    return {"aangesloten": aangesloten(), "aanbieder": c["aanbieder"], "sjabloon": bool(sjabloon(con)),
            "project": {"id": str(r["project_id"]), "naam": r["naam"]} if r and r["project_id"] else None,
            "bevestiging": b["bevestiging"] if b else True,
            "bevestigingTekst": b["bevestiging_tekst"] if b else BEVESTIGING,
            "onbemand": b["onbemand"] if b else True,
            "onbemandTekst": b["onbemand_tekst"] if b else ONBEMAND,
            "statusTeksten": melder.teksten(con), "statusStandaard": melder.TEKST, "statusUitleg": melder.UITLEG}


# De sjablonen die SAK zelf bij Meta aanvraagt (whatsapp_taken.py). Een
# ingevuld WHATSAPP_SJABLOON gaat voor: wie al een eigen sjabloon had, merkt niets.
BERICHT_SJABLOON = "sak_bericht"
INFO_SJABLOON = "sak_info"          # informatie doorgeven aan contacten en groepen
STATUS_SJABLOON = "sak_status"      # statusupdate aan een melder (melder.py)
GESPREK_SJABLOON = "sak_gesprek"    # de meldkamer begint een gesprek (met de naam van het evenement)


def goedgekeurd(con, naam: str) -> bool:
    if con is None:
        return False
    r = con.execute("select status from sak.whatsapp_sjabloon where naam = %s", (naam,)).fetchone()
    return bool(r and r["status"] == "APPROVED")


def sjabloon(con=None) -> str | None:
    """Welk sjabloon een bericht na 24 uur draagt, of None als dat niet kan."""
    c = instelling()
    if c["sjabloon"]:
        return c["sjabloon"]
    if c["aanbieder"] == "meta" and goedgekeurd(con, BERICHT_SJABLOON):
        return BERICHT_SJABLOON
    return None


def venster(gs, nu, con=None) -> dict:
    tot = gs["laatst_in"] + VENSTER if gs["laatst_in"] else None
    return {"open": bool(tot and tot > nu), "tot": tot.isoformat() if tot else None, "sjabloon": bool(sjabloon(con))}


def sjabloon_tekst(t: str) -> str:
    """Meta weigert een invulveld met regeleinden, tabs of meer dan vier spaties op rij."""
    t = " / ".join(x.strip() for x in t.replace("\t", " ").splitlines() if x.strip())
    while "     " in t:
        t = t.replace("     ", "    ")
    return t[:1000] or "-"


# ---------------------------------------------------------------- versturen

def klaarzetten(con, gs, tekst: str, antwoorden: list[str] = (), ids: list[str] | None = None,
                voorkeur: str | None = None, params: list[str] | None = None, knop: str | None = None) -> dict:
    """Het bericht zoals Meta het wil. Weigert als het niet mag of niet kan.
    `ids`: eigen id's voor de antwoordknoppen (taken: t:<id>:op), anders a0, a1, a2.
    `voorkeur`: het SAK-sjabloon dat past (sak_info, sak_status), als Meta het goedkeurde;
    anders het gewone sjabloon. `params`: de invulvelden van dat sjabloon, als het er
    meer dan één heeft (sak_gesprek: evenement en tekst); anders alleen de tekst.
    `knop`: het variabele eind van de link-knop van dat sjabloon (sak_camera)."""
    if not aangesloten():
        raise HTTPException(503, {"fout": "WhatsApp is nog niet aangesloten. Zie Beheer → WhatsApp."})
    c = instelling()
    nu = con.execute("select now() as t").fetchone()["t"]
    basis = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": gs["telefoon"]}
    if venster(gs, nu, con)["open"]:
        if antwoorden:
            return basis | {"type": "interactive", "interactive": {
                "type": "button", "body": {"text": tekst},
                "action": {"buttons": [{"type": "reply", "reply": {"id": (ids[i] if ids else f"a{i}"), "title": a[:20]}}
                                       for i, a in enumerate(antwoorden[:3])]}}}
        return basis | {"type": "text", "text": {"preview_url": False, "body": tekst}}
    if voorkeur and c["aanbieder"] == "meta" and goedgekeurd(con, voorkeur) and params:
        delen = [{"type": "body", "parameters": [{"type": "text", "text": sjabloon_tekst(p)} for p in params]}]
        if knop:
            delen.append({"type": "button", "sub_type": "url", "index": "0", "parameters": [{"type": "text", "text": knop}]})
        return basis | {"type": "template", "template": {
            "name": voorkeur, "language": {"code": c["taal"]}, "components": delen}}
    naam = voorkeur if (voorkeur and c["aanbieder"] == "meta" and goedgekeurd(con, voorkeur)) else sjabloon(con)
    if not naam:
        raise HTTPException(409, {"fout": "Het laatste bericht van deze persoon is meer dan 24 uur oud (of er was nog geen "
                                          "gesprek). WhatsApp staat dan alleen een goedgekeurd sjabloon toe, en dat is er "
                                          "nog niet. Zie Beheer → WhatsApp → Sjablonen."})
    if antwoorden:      # de knoppen kunnen niet in een sjabloon met één tekstveld: als genummerd lijstje
        tekst += " / Antwoord met het nummer: " + ", ".join(f"{n}. {a}" for n, a in enumerate(antwoorden, 1))
    return basis | {"type": "template", "template": {
        "name": naam, "language": {"code": c["taal"]},
        "components": [{"type": "body", "parameters": [{"type": "text", "text": sjabloon_tekst(tekst)}]}]}}


def _post(pad: str, data: dict) -> dict:
    c = instelling()
    req = urllib.request.Request(f"{c['api']}/{pad}", data=json.dumps(data).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {c['token']}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            fout = json.loads(e.read() or b"{}").get("error", {})
        except ValueError:
            fout = {}
        raise RuntimeError(f"{e.code}: {fout.get('message') or e.reason}")


def twilio_formulier(payload: dict) -> dict:
    """Het klaargezette bericht (vorm van Meta) als formulier voor Twilio."""
    c = instelling()
    f = {"From": f"whatsapp:+{c['twilio_nummer']}", "To": f"whatsapp:+{payload['to']}"}
    t = payload.get("type")
    if t == "text":
        return f | {"Body": payload["text"]["body"]}
    if t == "interactive":
        i = payload["interactive"]
        knoppen = [b["reply"]["title"] for b in i["action"]["buttons"]]
        lijst = "\n".join(f"{n}. {k}" for n, k in enumerate(knoppen, 1))
        return f | {"Body": f"{i['body']['text']}\n\nAntwoord met het nummer:\n{lijst}"}
    if t == "template":
        # Twilio kent alleen het eigen sjabloon (Content SID) met één tekstveld.
        tekst = " / ".join(p["text"] for p in payload["template"]["components"][0]["parameters"])
        return f | {"ContentSid": c["sjabloon"] or payload["template"]["name"], "ContentVariables": json.dumps({"1": tekst})}
    raise ValueError(f"onbekend soort bericht: {t}")


def _twilio_post(data: dict) -> dict:
    c = instelling()
    sleutel = base64.b64encode(f"{c['twilio_sid']}:{c['twilio_token']}".encode()).decode()
    req = urllib.request.Request(f"{c['twilio_api']}/2010-04-01/Accounts/{c['twilio_sid']}/Messages.json",
                                 data=urllib.parse.urlencode(data).encode(), method="POST",
                                 headers={"Authorization": f"Basic {sleutel}",
                                          "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            fout = json.loads(e.read() or b"{}")
        except ValueError:
            fout = {}
        raise RuntimeError(f"{e.code}: {fout.get('message') or e.reason}")


def _stuur(payload: dict) -> str | None:
    """Verstuurt bij de gekozen aanbieder; geeft het id terug waarmee statussen binnenkomen."""
    c = instelling()
    if c["aanbieder"] == "twilio":
        return _twilio_post(twilio_formulier(payload)).get("sid")
    antwoord = _post(f"{c['telefoon_id']}/messages", payload)
    return (antwoord.get("messages") or [{}])[0].get("id")


def _verstuur(bid: uuid.UUID, payload: dict) -> None:
    try:
        wamid = _stuur(payload)
        status, fout = "verstuurd", None
    except Exception as e:      # netwerk, sleutel verlopen, nummer bestaat niet: zichtbaar in de meldkamer
        wamid, status, fout = None, "mislukt", str(e)[:300]
    with pool().connection() as con:
        # payload (met het 06-nummer) is na het versturen niet meer nodig.
        con.execute("update sak.gesprek_bericht set status = %s, extern_id = coalesce(%s, extern_id), fout = %s, payload = null"
                    " where id = %s", (status, wamid, fout, bid))
        gs = con.execute("select gs.* from sak.gesprek gs join sak.gesprek_bericht b on b.gesprek_id = gs.id where b.id = %s",
                         (bid,)).fetchone()
        from .gesprek import _sein
        _sein(con, gs)


def bezorg() -> int:
    """De postbode: verstuurt automatische berichten (melder.py) die klaarstaan.
    Alleen gecommitte rijen zijn zichtbaar, dus een teruggerolde handeling
    verstuurt niets. 'bezig' eerst, zodat twee processen niet dubbel sturen."""
    if not aangesloten():
        return 0
    with pool().connection() as con:
        rijen = con.execute("update sak.gesprek_bericht set status = 'bezig' where id in ("
                            " select id from sak.gesprek_bericht where status = 'wacht' and payload is not null"
                            " and tijd > now() - interval '1 hour' order by tijd limit 20 for update skip locked)"
                            " returning id, payload").fetchall()
    for r in rijen:
        _verstuur(r["id"], r["payload"])
    return len(rijen)


async def lus(stop) -> None:
    """Elke paar seconden: de volger (melder.py) en de postbode."""
    import asyncio
    from . import melder
    while not stop.is_set():
        try:
            await asyncio.to_thread(melder.volg)
            await asyncio.to_thread(bezorg)
        except Exception as e:     # de melder bijwerken mag de dienst nooit laten vallen
            print("melder bijwerken mislukt:", repr(e), flush=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=3.0)
        except asyncio.TimeoutError:
            pass


def _achtergrond(f) -> None:
    """Niet in het verzoek van de centralist: Meta kan traag zijn. Tests zetten dit op direct."""
    threading.Thread(target=f, daemon=True).start()


def verstuur_later(bid: uuid.UUID, payload: dict) -> None:
    _achtergrond(lambda: _verstuur(bid, payload))


# ---------------------------------------------------------------- binnenkomen (webhook)

@router.get("/api/whatsapp/webhook")
def controle(request: Request):
    """Meta controleert eenmalig of de webhook van ons is."""
    c = instelling()
    q = request.query_params
    if not _meta_aan(c) or q.get("hub.mode") != "subscribe" or not hmac.compare_digest(q.get("hub.verify_token", ""), c["verifieer"]):
        raise HTTPException(404, {"fout": "niet gevonden"})
    return Response(q.get("hub.challenge", ""), media_type="text/plain")


def _echt(ruw: bytes, kop: str) -> bool:
    verwacht = "sha256=" + hmac.new(instelling()["geheim"].encode(), ruw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(verwacht, kop or "")


SOORT = {"image": "Foto", "audio": "Spraakbericht", "video": "Filmpje", "document": "Document", "sticker": "Sticker",
         "contacts": "Contactkaart"}


def _tekst(m: dict) -> tuple[str, str | None]:
    """Tekst van een binnenkomend bericht, en het antwoord-id bij een knop."""
    t = m.get("type")
    if t == "text":
        return (m.get("text") or {}).get("body", "").strip(), None
    if t == "interactive":
        r = (m.get("interactive") or {}).get("button_reply") or {}
        return r.get("title", "").strip(), r.get("id")
    if t == "button":       # antwoord op een sjabloon met knoppen; payload = wat wij meegaven (taken)
        b = m.get("button") or {}
        return b.get("text", "").strip(), (b.get("payload") or None)
    if t == "location":
        l = m.get("location") or {}
        plek = ", ".join(x for x in (l.get("name"), l.get("address")) if x)
        return f"Locatie gedeeld: {l.get('latitude')}, {l.get('longitude')}" + (f" ({plek})" if plek else ""), None
    naam = SOORT.get(t, "Bericht")
    bij = ((m.get(t) or {}).get("caption") or "").strip() if isinstance(m.get(t), dict) else ""
    # Media ophalen bij Meta kan later (eigen verzoek met de sleutel); nu eerlijk zeggen wat er kwam.
    return f"[{naam} ontvangen; die kan SAK nog niet tonen. Vraag om het in tekst te zetten.]" + (f" {bij}" if bij else ""), None


def _binnen(con, m: dict, naam: str, kanaal_tekst: tuple[str, str | None] | None = None) -> None:
    van = "".join(ch for ch in str(m.get("from", "")) if ch.isdigit())[:20]
    wamid = str(m.get("id", ""))[:200]
    if not van or not wamid:
        return
    if con.execute("select 1 from sak.gesprek_bericht where extern_id = %s", (wamid,)).fetchone():
        return      # Meta stuurde hem nog een keer
    tekst, knop = kanaal_tekst or _tekst(m)
    tekst = (tekst or "[leeg bericht]")[:2000]
    gs = con.execute("select * from sak.gesprek where kanaal = 'whatsapp' and telefoon = %s and gesloten is null"
                     " and geanonimiseerd is null order by gemaakt desc limit 1", (van,)).fetchone()
    from . import whatsapp_taken
    from .gesprek import heropen_voor_nummer, sluit_na_afhandeling
    # Hoort het open gesprek bij een melding die al is afgehandeld, dan is dit een nieuw
    # verhaal: dat gesprek gaat dicht en er komt een nieuw (Boaz 18-12-2026: met hetzelfde
    # nummer opnieuw appen moet weer een voorstel geven). Het oude staat bij "Eerder".
    if gs is not None and sluit_na_afhandeling(con, gs):
        gs = None
    nieuw = gs is None
    # Een groepscode (Beheer → Groepen): naam en nummer in die groep, in het evenement van die groep.
    aanmelding = whatsapp_taken.met_code(con, van, tekst, naam) if knop is None else None
    if aanmelding is not None:
        gs, nieuw = aanmelding["gesprek"], False
    if gs is None:
        # Iemand van het eigen team (contact): een gesprek in zijn evenement, niet in te delen.
        gs = whatsapp_taken.gesprek_voor_contact(con, van)
    if gs is None:
        w = con.execute("select project_id, onbemand, onbemand_tekst from sak.whatsapp where id = 1").fetchone()
        if not w or not w["project_id"]:
            con.execute("insert into audit.log (actie, details) values ('whatsapp.geen_opdracht', '{}')")
            _onbemand(con, van, w)
            return
        # Geheugen (Boaz, 15-12-2026): een gesloten gesprek in dit evenement gaat weer
        # open, met alles wat er al in stond, in plaats van een leeg nieuw gesprek.
        gs = heropen_voor_nummer(con, van, w["project_id"])
    if gs is None:
        gid = uuid.uuid4()
        con.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam) values (%s, %s, 'whatsapp', %s, %s)",
                    (gid, w["project_id"], van, naam[:100]))
        gs = con.execute("select * from sak.gesprek where id = %s", (gid,)).fetchone()
    if kanaal_tekst and knop is None:
        tekst, knop = _genummerd(con, gs["id"], tekst)
    bid = uuid.uuid4()
    con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, snelknop, status, extern_id)"
                " values (%s, %s, 'in', %s, %s, 'ontvangen', %s) on conflict (extern_id) do nothing",
                (bid, gs["id"], tekst, f"antwoord:{knop}" if knop else None, wamid))
    con.execute("update sak.gesprek set laatst_in = now(), naam = case when naam = '' then %s else naam end where id = %s",
                (naam[:100], gs["id"]))
    if gs["melding_id"]:
        con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'gesprek.in', %s)",
                    (gs["melding_id"], json.dumps({"gesprek": str(gs["id"]), "bericht": str(bid), "kanaal": "whatsapp"})))
    if aanmelding is not None:
        # Opnieuw ophalen: met de laatst_in van dit bericht, anders lijkt het 24-uursvenster dicht.
        gs = con.execute("select * from sak.gesprek where id = %s", (gs["id"],)).fetchone()
        whatsapp_taken.automatisch(con, gs, aanmelding["welkom"], "aangemeld")
    else:
        # Taken (antwoordknop of "klaar"), afmelden (STOP), en de ontvangstbevestiging.
        whatsapp_taken.na_binnen(con, gs, tekst, knop, nieuw)
    from .gesprek import _sein, push_binnen
    push_binnen(gs, tekst)
    _sein(con, gs)


def _onbemand(con, van: str, w) -> None:
    """Geen evenement gekoppeld = niemand van ons leest mee. Zeg dat, met 112,
    hooguit één keer per 12 uur per nummer. Het bericht zelf bewaren we niet."""
    if w is not None and not w["onbemand"]:
        return
    h = hashlib.sha256(("sak-onbemand:" + van).encode()).hexdigest()
    con.execute("delete from sak.whatsapp_onbemand where tijd < now() - %s::interval", (ONBEMAND_PAUZE,))
    if not con.execute("insert into sak.whatsapp_onbemand (telefoon_hash) values (%s) on conflict do nothing"
                       " returning 1", (h,)).fetchone():
        return
    tekst = w["onbemand_tekst"] if w is not None else ONBEMAND
    # Hij schreef net: het 24-uursvenster is open, dus gewone tekst.
    payload = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": van, "type": "text",
               "text": {"preview_url": False, "body": tekst}}

    def stuur():
        try:
            _stuur(payload)
        except Exception as e:      # niemand om het te zien; alleen in het serverlog
            print("niet-bemand-antwoord mislukt:", repr(e), flush=True)
    _achtergrond(stuur)


STATUS = {"sent": "verstuurd", "delivered": "afgeleverd", "read": "gelezen", "failed": "mislukt"}
VOLGORDE = ["wacht", "verstuurd", "afgeleverd", "gelezen"]


def _status(con, s: dict) -> None:
    nieuw = STATUS.get(s.get("status", ""))
    if not nieuw:
        return
    r = con.execute("select id, status from sak.gesprek_bericht where extern_id = %s", (str(s.get("id", "")),)).fetchone()
    if r is None:
        return
    # Niet terug: "afgeleverd" na "gelezen" (ze komen niet altijd op volgorde).
    if nieuw != "mislukt" and r["status"] in VOLGORDE and VOLGORDE.index(nieuw) <= VOLGORDE.index(r["status"]):
        return
    fout = None
    if nieuw == "mislukt":
        e = (s.get("errors") or [{}])[0]
        fout = f"{e.get('code', '')}: {e.get('title') or e.get('message') or 'mislukt'}"[:300]
    con.execute("update sak.gesprek_bericht set status = %s, fout = coalesce(%s, fout) where id = %s", (nieuw, fout, r["id"]))
    gs = con.execute("select gs.* from sak.gesprek gs join sak.gesprek_bericht b on b.gesprek_id = gs.id where b.id = %s",
                     (r["id"],)).fetchone()
    from .gesprek import _sein
    _sein(con, gs)


@router.post("/api/whatsapp/webhook")
async def webhook(request: Request):
    if not _meta_aan(instelling()):
        raise HTTPException(404, {"fout": "niet gevonden"})
    ruw = await request.body()
    if not _echt(ruw, request.headers.get("x-hub-signature-256", "")):
        raise HTTPException(401, {"fout": "handtekening klopt niet"})
    try:
        data = json.loads(ruw)
    except ValueError:
        raise HTTPException(400, {"fout": "geen json"})
    eigen = instelling()["telefoon_id"]
    with pool().connection() as con:
        for entry in data.get("entry") or []:
            for change in entry.get("changes") or []:
                v = change.get("value") or {}
                if str((v.get("metadata") or {}).get("phone_number_id", "")) != eigen:
                    continue    # een ander nummer op dezelfde app
                namen = {c.get("wa_id"): ((c.get("profile") or {}).get("name") or "") for c in v.get("contacts") or []}
                for m in v.get("messages") or []:
                    _binnen(con, m, namen.get(m.get("from"), ""))
                for s in v.get("statuses") or []:
                    _status(con, s)
    return {"ok": True}


# ---------------------------------------------------------------- binnenkomen via Twilio

TWILIO_STATUS = {"sent": "sent", "delivered": "delivered", "read": "read", "failed": "failed", "undelivered": "failed"}


def _genummerd(con, gid, tekst: str) -> tuple[str, str | None]:
    """Twilio heeft geen knoppen: wij stuurden een genummerd lijstje. Komt er
    alleen een cijfer terug, dan is dat het antwoord van het laatste lijstje."""
    t = tekst.strip().rstrip(".")
    if not (t.isdigit() and len(t) == 1):
        return tekst, None
    r = con.execute("select snelknop from sak.gesprek_bericht where gesprek_id = %s and richting = 'uit'"
                    " order by tijd desc limit 1", (gid,)).fetchone()
    from .gesprek import SNEL
    antwoorden = SNEL.get((r or {}).get("snelknop") or "", {}).get("antwoorden", [])
    n = int(t) - 1
    if 0 <= n < len(antwoorden):
        return antwoorden[n], f"a{n}"
    return tekst, None


def _twilio_echt(url: str, velden: list[tuple[str, str]], kop: str) -> bool:
    """Twilio: HMAC-SHA1 met het auth token over de URL plus alle velden op naam gesorteerd."""
    tekst = url + "".join(k + v for k, v in sorted(velden, key=lambda kv: kv[0]))
    verwacht = base64.b64encode(hmac.new(instelling()["twilio_token"].encode(), tekst.encode(), hashlib.sha1).digest()).decode()
    return hmac.compare_digest(verwacht, kop or "")


def _publieke_url(request: Request) -> str:
    """De URL zoals Twilio hem aanriep: Render zet https ervoor, de server zelf ziet http."""
    schema = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{schema}://{host}{request.url.path}" + (f"?{request.url.query}" if request.url.query else "")


def _twilio_tekst(v: dict) -> tuple[str, str | None]:
    if v.get("ButtonText"):
        return v["ButtonText"].strip(), None
    if v.get("Latitude") and v.get("Longitude"):
        plek = ", ".join(x for x in (v.get("Label"), v.get("Address")) if x)
        return f"Locatie gedeeld: {v['Latitude']}, {v['Longitude']}" + (f" ({plek})" if plek else ""), None
    body = (v.get("Body") or "").strip()
    if int(v.get("NumMedia") or 0) > 0:
        soort = (v.get("MediaContentType0") or "").split("/")[0]
        naam = {"image": "Foto", "audio": "Spraakbericht", "video": "Filmpje"}.get(soort, "Bestand")
        return f"[{naam} ontvangen; die kan SAK nog niet tonen. Vraag om het in tekst te zetten.]" + (f" {body}" if body else ""), None
    return body, None


LEEG_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'


@router.post("/api/whatsapp/twilio")
async def twilio_webhook(request: Request):
    c = instelling()
    if not _twilio_aan(c):
        raise HTTPException(404, {"fout": "niet gevonden"})
    # Zelf ontleden: Twilio stuurt altijd urlencoded, en zo is er geen extra pakket nodig.
    velden = urllib.parse.parse_qsl((await request.body()).decode("utf-8", "replace"), keep_blank_values=True)
    if not _twilio_echt(_publieke_url(request), velden, request.headers.get("x-twilio-signature", "")):
        raise HTTPException(401, {"fout": "handtekening klopt niet"})
    v = dict(velden)
    sid = v.get("MessageSid") or v.get("SmsMessageSid") or ""
    with pool().connection() as con:
        status = v.get("MessageStatus", "")
        if status in TWILIO_STATUS:
            fout = v.get("ErrorMessage") or ("niet afgeleverd" if status == "undelivered" else "mislukt")
            _status(con, {"id": sid, "status": TWILIO_STATUS[status], "errors": [{"code": v.get("ErrorCode", ""), "title": fout}]})
        elif status in ("", "received") and v.get("From", "").startswith("whatsapp:"):
            naar = "".join(ch for ch in v.get("To", "") if ch.isdigit())
            if naar == c["twilio_nummer"]:      # een ander nummer op hetzelfde account: niet voor ons
                _binnen(con, {"from": v.get("From"), "id": sid}, v.get("ProfileName", ""), _twilio_tekst(v))
    return Response(LEEG_TWIML, media_type="text/xml")


# ---------------------------------------------------------------- beheer

class Koppeling(BaseModel):
    project: uuid.UUID | None


def _beheerder():
    from .opdrachtgevers import beheerder
    return beheerder


@router.get("/api/sak/whatsapp")
def lees(g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        return stand(con)


@router.put("/api/sak/whatsapp")
def koppel(body: Koppeling, request: Request, g: dict = Depends(_beheerder())):
    """Welke opdracht nieuwe WhatsApp-gesprekken krijgt (vanavond: Sine Regno)."""
    with pool().connection() as con:
        if body.project and not con.execute("select 1 from ssot.project where id = %s", (body.project,)).fetchone():
            raise HTTPException(404, {"fout": "Deze opdracht bestaat niet."})
        con.execute("insert into sak.whatsapp (id, project_id, door) values (1, %s, %s)"
                    " on conflict (id) do update set project_id = excluded.project_id, door = excluded.door, gewijzigd = now()",
                    (body.project, g["id"]))
        _audit(con, g["id"], "whatsapp.gekoppeld", _ip(request), project=str(body.project) if body.project else None)
        return stand(con)
