"""WhatsApp, klaar om aan te zetten (Boaz, 09-12-2026: "maak alvast
voorbereidingen voor de whatsapp als ik die aan wil sluiten met pay as you go").

Gekozen: de WhatsApp Cloud API van Meta zelf, zonder tussenpartij. Geen
abonnement: je betaalt per afgeleverd bericht dat jij stuurt, berichten die
binnenkomen zijn gratis. Een tussenpartij (Twilio, MessageBird) kan later ook:
alleen `_post` en `webhook` horen dan anders te praten; de rest van SAK ziet
alleen sak.gesprek.

Aanzetten = vijf omgevingsvariabelen op de server (docs/whatsapp.md):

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
"""
import hashlib
import hmac
import json
import os
import threading
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from .auth import _audit, _ip
from .db import pool

router = APIRouter()

VENSTER = timedelta(hours=24)
API = "https://graph.facebook.com/v23.0"


def instelling() -> dict:
    return {"token": os.environ.get("WHATSAPP_TOKEN", ""), "telefoon_id": os.environ.get("WHATSAPP_TELEFOON_ID", ""),
            "geheim": os.environ.get("WHATSAPP_APP_GEHEIM", ""), "verifieer": os.environ.get("WHATSAPP_VERIFIEER", ""),
            "sjabloon": os.environ.get("WHATSAPP_SJABLOON", ""), "taal": os.environ.get("WHATSAPP_TAAL", "") or "nl",
            "api": os.environ.get("WHATSAPP_API", "") or API}


def aangesloten() -> bool:
    c = instelling()
    return all(c[k] for k in ("token", "telefoon_id", "geheim", "verifieer"))


def stand(con) -> dict:
    r = con.execute("select w.project_id, p.naam from sak.whatsapp w left join ssot.project p on p.id = w.project_id"
                    " where w.id = 1").fetchone()
    return {"aangesloten": aangesloten(), "sjabloon": bool(instelling()["sjabloon"]),
            "project": {"id": str(r["project_id"]), "naam": r["naam"]} if r and r["project_id"] else None}


def venster(gs, nu) -> dict:
    tot = gs["laatst_in"] + VENSTER if gs["laatst_in"] else None
    return {"open": bool(tot and tot > nu), "tot": tot.isoformat() if tot else None, "sjabloon": bool(instelling()["sjabloon"])}


# ---------------------------------------------------------------- versturen

def klaarzetten(con, gs, tekst: str, antwoorden: list[str] = ()) -> dict:
    """Het bericht zoals Meta het wil. Weigert als het niet mag of niet kan."""
    if not aangesloten():
        raise HTTPException(503, {"fout": "WhatsApp is nog niet aangesloten. Zie Beheer → WhatsApp."})
    c = instelling()
    nu = con.execute("select now() as t").fetchone()["t"]
    basis = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": gs["telefoon"]}
    if venster(gs, nu)["open"]:
        if antwoorden:
            return basis | {"type": "interactive", "interactive": {
                "type": "button", "body": {"text": tekst},
                "action": {"buttons": [{"type": "reply", "reply": {"id": f"a{i}", "title": a[:20]}}
                                       for i, a in enumerate(antwoorden[:3])]}}}
        return basis | {"type": "text", "text": {"preview_url": False, "body": tekst}}
    if not c["sjabloon"]:
        raise HTTPException(409, {"fout": "Het laatste bericht van deze persoon is meer dan 24 uur oud. WhatsApp staat dan "
                                          "alleen een goedgekeurd sjabloon toe, en dat is niet ingesteld."})
    return basis | {"type": "template", "template": {
        "name": c["sjabloon"], "language": {"code": c["taal"]},
        "components": [{"type": "body", "parameters": [{"type": "text", "text": tekst}]}]}}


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


def _verstuur(bid: uuid.UUID, payload: dict) -> None:
    try:
        antwoord = _post(f"{instelling()['telefoon_id']}/messages", payload)
        wamid = (antwoord.get("messages") or [{}])[0].get("id")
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
    if not aangesloten() or q.get("hub.mode") != "subscribe" or not hmac.compare_digest(q.get("hub.verify_token", ""), c["verifieer"]):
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
    if t == "button":       # antwoord op een sjabloon met knoppen
        return (m.get("button") or {}).get("text", "").strip(), None
    if t == "location":
        l = m.get("location") or {}
        plek = ", ".join(x for x in (l.get("name"), l.get("address")) if x)
        return f"Locatie gedeeld: {l.get('latitude')}, {l.get('longitude')}" + (f" ({plek})" if plek else ""), None
    naam = SOORT.get(t, "Bericht")
    bij = ((m.get(t) or {}).get("caption") or "").strip() if isinstance(m.get(t), dict) else ""
    # Media ophalen bij Meta kan later (eigen verzoek met de sleutel); nu eerlijk zeggen wat er kwam.
    return f"[{naam} ontvangen; die kan SAK nog niet tonen. Vraag om het in tekst te zetten.]" + (f" {bij}" if bij else ""), None


def _binnen(con, m: dict, naam: str) -> None:
    van = "".join(ch for ch in str(m.get("from", "")) if ch.isdigit())[:20]
    wamid = str(m.get("id", ""))[:200]
    if not van or not wamid:
        return
    if con.execute("select 1 from sak.gesprek_bericht where extern_id = %s", (wamid,)).fetchone():
        return      # Meta stuurde hem nog een keer
    tekst, knop = _tekst(m)
    tekst = (tekst or "[leeg bericht]")[:2000]
    gs = con.execute("select * from sak.gesprek where kanaal = 'whatsapp' and telefoon = %s and gesloten is null"
                     " and geanonimiseerd is null order by gemaakt desc limit 1", (van,)).fetchone()
    if gs is None:
        w = con.execute("select project_id from sak.whatsapp where id = 1").fetchone()
        if not w or not w["project_id"]:
            con.execute("insert into audit.log (actie, details) values ('whatsapp.geen_opdracht', '{}')")
            return
        gid = uuid.uuid4()
        con.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam) values (%s, %s, 'whatsapp', %s, %s)",
                    (gid, w["project_id"], van, naam[:100]))
        gs = con.execute("select * from sak.gesprek where id = %s", (gid,)).fetchone()
    bid = uuid.uuid4()
    con.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, snelknop, status, extern_id)"
                " values (%s, %s, 'in', %s, %s, 'ontvangen', %s) on conflict (extern_id) do nothing",
                (bid, gs["id"], tekst, f"antwoord:{knop}" if knop else None, wamid))
    con.execute("update sak.gesprek set laatst_in = now(), naam = case when naam = '' then %s else naam end where id = %s",
                (naam[:100], gs["id"]))
    if gs["melding_id"]:
        con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'gesprek.in', %s)",
                    (gs["melding_id"], json.dumps({"gesprek": str(gs["id"]), "bericht": str(bid), "kanaal": "whatsapp"})))
    from .gesprek import _sein
    _sein(con, gs)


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
    if not aangesloten():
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
