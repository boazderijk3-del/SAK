"""Telefoonlijn tijdens evenementen, met live uitschrijven (Boaz, 13-12 en 24-12-2026).

"ik wil eigenlijk kijken of ik niet een telefoon lijn kan opzetten tijdens het
evenement voor extra ondersteuning. en die moet uiteraard ook het systeem in"

De keten:
1. Iemand belt het nummer (085, bij CheapConnect). CheapConnect schakelt door
   naar Twilio: via SIP naar een Twilio SIP Domain, of naar een Twilio-nummer
   (docs/telefoon.md). Twilio vraagt POST /api/telefoon/twilio wat er moet gebeuren.
2. SAK antwoordt met TwiML: de geluidsstroom aan (Media Streams, naar
   /api/telefoon/stroom), een begroeting, doorschakelen naar de nummers van de
   meldkamer (tegelijk), en wie niet binnen de belduur opneemt: voicemail.
3. Elke oproep is een gesprek in Gesprekken (kanaal telefoon), net als WhatsApp:
   de meldkamer deelt hem in als melding, informatie of bericht.
4. De geluidsstroom komt per kant binnen (beller / meldkamer). SAK knipt hem bij
   elke stilte in een fragment (zoals een porto-uitzending), en de achtergrond-
   lus laat het uitschrijven door dezelfde herkenner als het portoverkeer
   (spraak.py). De tekst komt als regel in het gesprek, in goud: een voorstel van
   een machine. Elk fragment is af te spelen.

Wat de beller hoort is altijd hetzelfde, ook als SAK hapert: de webhook geeft bij
elke fout de voicemail- of onbemand-tekst, nooit een stilte. Uitschrijven is een
extra: valt de stroom weg, dan loopt het gesprek gewoon door.

Standaard uit: een lijn zonder evenement of met "aan" uit zegt de beller dat er
nu niemand is (met 112) en bewaart niets.
"""
import asyncio
import base64
import hashlib
import array
import io
import json
import os
import secrets
import urllib.parse
import urllib.request
import uuid
import wave
from datetime import datetime, timedelta, timezone
from xml.sax.saxutils import escape, quoteattr

from fastapi import APIRouter, Depends, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from . import sleutels, spraak
from .auth import _audit, _ip
from .db import pool
from .porto import _woorden, meldkamer

router = APIRouter()

# De beller hoort dat het gesprek wordt uitgeschreven (AVG: vooraf zeggen wat je vastlegt).
BEGROETING = ("U belt met de beveiliging van dit evenement. Dit gesprek wordt uitgeschreven voor de meldkamer. "
              "Bij direct levensgevaar: hang op en bel 112. We verbinden u nu door.")
VOICEMAIL = ("Er is op dit moment niemand vrij. Spreek na de toon uw bericht in en zeg waar u bent. "
             "Hang daarna op. Bij direct levensgevaar: bel 112.")
GEEN_VOICEMAIL = "Er is op dit moment niemand vrij. Probeer het zo opnieuw. Bij direct levensgevaar: bel 112."
ONBEMAND = ("Dit nummer is alleen bemand tijdens evenementen waar wij de beveiliging doen. Nu is er niemand. "
            "Bij direct levensgevaar: bel 112. Geen spoed? Bel de politie op 0900-8844.")
BEDANKT = "Dank u, uw bericht is doorgegeven aan de meldkamer."
STEM = "Polly.Ruben"            # Nederlandse stem van Twilio (Amazon Polly); te wijzigen met TELEFOON_STEM

MAX_STROMEN = 8                 # tegelijk uitschrijven; daarboven loopt het gesprek gewoon, zonder tekst
MAX_VOICEMAIL = 120             # seconden
MAX_POGINGEN = 3
TWILIO_API = "https://api.twilio.com"


def _cijfers(x: str | None) -> str:
    """'+31 85 369 8368', 'sip:+31853698368@x.sip.twilio.com', '0853698368' -> '31853698368'."""
    x = (x or "").strip()
    if x.lower().startswith("sip:"):
        x = x[4:].split("@")[0]
    c = "".join(ch for ch in x if ch.isdigit())
    if x.startswith("00"):
        c = c[2:]
    elif c.startswith("0") and not x.startswith("+"):
        c = "31" + c[1:]          # een Nederlands nummer zonder landcode
    return c


# ------------------------------------------------------------------ TwiML

def _twiml(*delen: str) -> Response:
    return Response(content='<?xml version="1.0" encoding="UTF-8"?><Response>' + "".join(delen) + "</Response>",
                    media_type="application/xml")


def _zeg(tekst: str) -> str:
    stem = sleutels.waarde("TELEFOON_STEM").strip() or STEM
    return f'<Say language="nl-NL" voice={quoteattr(stem)}>{escape(tekst)}</Say>'


def _basis(request: Request) -> str:
    """https://host, zoals Twilio ons aanriep (Render zet https ervoor)."""
    schema = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{schema}://{host}"


async def _velden(request: Request) -> dict:
    """Een echt verzoek van Twilio, of 401. Zelf ontleed: python-multipart staat niet in de afhankelijkheden."""
    from .whatsapp import _publieke_url, _twilio_echt
    if not sleutels.waarde("TWILIO_AUTH_TOKEN"):
        raise HTTPException(404, {"fout": "De telefoonlijn is niet aangesloten (Systeem > Twilio)."})
    velden = urllib.parse.parse_qsl((await request.body()).decode("utf-8", "replace"), keep_blank_values=True)
    if not _twilio_echt(_publieke_url(request), velden, request.headers.get("x-twilio-signature", "")):
        raise HTTPException(401, {"fout": "handtekening klopt niet"})
    return dict(velden)


def _oproep(con, oid) -> dict | None:
    return con.execute("select o.*, l.voicemail, l.belduur from sak.telefoon_oproep o"
                       " join sak.telefoon_lijn l on l.id = o.lijn_id where o.id = %s", (oid,)).fetchone()


def _gesprek_voor(con, project_id, van: str | None, naam: str) -> dict:
    """Een open telefoongesprek met dit nummer in dit evenement, anders een nieuw. Afgeschermd = altijd nieuw."""
    if van:
        gs = con.execute("select * from sak.gesprek where kanaal = 'telefoon' and telefoon = %s and project_id = %s"
                         " and gesloten is null and geanonimiseerd is null and verwijderd is null"
                         " order by gemaakt desc limit 1", (van, project_id)).fetchone()
        if gs:
            return gs
    gid = uuid.uuid4()
    con.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam) values (%s, %s, 'telefoon', %s, %s)",
                (gid, project_id, van, naam[:100]))
    return con.execute("select * from sak.gesprek where id = %s", (gid,)).fetchone()


def _sein(con, gesprek_id) -> None:
    from .gesprek import _sein as sein
    gs = con.execute("select * from sak.gesprek where id = %s", (gesprek_id,)).fetchone()
    if gs:
        sein(con, gs)


@router.post("/api/telefoon/twilio")
async def binnen(request: Request):
    """Twilio: 'A call comes in'. Dit bepaalt wat de beller hoort."""
    v = await _velden(request)
    sid = v.get("CallSid", "")
    van = _cijfers(v.get("From"))
    # Afgeschermd nummer: Twilio geeft "anonymous", "+266696687" of leeg.
    if not van or van in ("266696687", "7378742833", "2562533"):
        van = None
    basis = _basis(request)
    try:
        with pool().connection() as con:
            lijn = con.execute("select * from sak.telefoon_lijn where nummer = %s", (_cijfers(v.get("To")),)).fetchone()
            if lijn is None or not lijn["aan"] or not lijn["project_id"]:
                con.execute("insert into audit.log (actie, details) values ('telefoon.onbemand', %s)",
                            (json.dumps({"lijn": str(lijn["id"]) if lijn else None}),))
                return _twiml(_zeg(ONBEMAND), "<Hangup/>")
            o = con.execute("select * from sak.telefoon_oproep where extern_id = %s", (sid,)).fetchone()
            sleutel = secrets.token_urlsafe(24)
            if o is None:
                gs = _gesprek_voor(con, lijn["project_id"], van, "")
                oid = uuid.uuid4()
                con.execute("insert into sak.telefoon_oproep (id, extern_id, lijn_id, project_id, gesprek_id, van, stroom_hash)"
                            " values (%s, %s, %s, %s, %s, %s, %s)",
                            (oid, sid, lijn["id"], lijn["project_id"], gs["id"], van, _hash(sleutel)))
                con.execute("update sak.gesprek set laatst_in = now(), gesloten = null where id = %s", (gs["id"],))
                if gs["melding_id"]:
                    con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'gesprek.in', %s)",
                                (gs["melding_id"], json.dumps({"gesprek": str(gs["id"]), "oproep": str(oid), "kanaal": "telefoon"})))
                _sein(con, gs["id"])
                from . import push
                push.meldkamer(lijn["project_id"], "Telefoon gaat over",
                               ("Beller …" + van[-4:]) if van else "Afgeschermd nummer", tag=f"gesprek-{gs['id']}",
                               soort="bericht", melding=gs["melding_id"], tab=None if gs["melding_id"] else "gesprekken")
            else:
                # Twilio vroeg het opnieuw (time-out): dezelfde oproep, een nieuwe stroomsleutel.
                oid = o["id"]
                con.execute("update sak.telefoon_oproep set stroom_hash = %s where id = %s and stroom_begin is null",
                            (_hash(sleutel), oid))
    except HTTPException:
        raise
    except Exception as e:      # de beller hoort nooit een stilte door een storing van SAK
        print("telefoon: binnenkomst mislukt:", repr(e), flush=True)
        return _twiml(_zeg(GEEN_VOICEMAIL), "<Hangup/>")
    stroom = (f'<Start><Stream url={quoteattr(basis.replace("http", "ws", 1) + "/api/telefoon/stroom")} track="both_tracks">'
              f'<Parameter name="oproep" value="{oid}"/><Parameter name="sleutel" value={quoteattr(sleutel)}/>'
              "</Stream></Start>")
    nummers = [n for n in (lijn["doorschakelen"] or []) if _cijfers(n.get("nummer"))]
    delen = [stroom, _zeg(lijn["begroeting"].strip() or BEGROETING)]
    if nummers:
        weergave = sleutels.waarde("TELEFOON_WEERGAVE").strip()
        attr = f' callerId={quoteattr("+" + _cijfers(weergave))}' if weergave else ""
        delen.append(f'<Dial timeout="{lijn["belduur"]}" answerOnBridge="true"{attr}'
                     f' action={quoteattr(f"{basis}/api/telefoon/twilio/na?oproep={oid}")} method="POST">'
                     + "".join(f'<Number statusCallbackEvent="answered" statusCallbackMethod="POST"'
                               f' statusCallback={quoteattr(f"{basis}/api/telefoon/twilio/opgenomen?oproep={oid}&n={i}")}>'
                               f'+{_cijfers(n["nummer"])}</Number>' for i, n in enumerate(nummers[:10]))
                     + "</Dial>")
    else:
        delen += _voicemail(basis, oid, lijn["voicemail"])
    return _twiml(*delen)


def _voicemail(basis: str, oid, aan: bool) -> list[str]:
    if not aan:
        return [_zeg(GEEN_VOICEMAIL), "<Hangup/>"]
    return [_zeg(VOICEMAIL),
            f'<Record maxLength="{MAX_VOICEMAIL}" timeout="6" playBeep="true" trim="trim-silence"'
            f' action={quoteattr(f"{basis}/api/telefoon/twilio/voicemail?oproep={oid}")} method="POST"/>',
            _zeg(GEEN_VOICEMAIL), "<Hangup/>"]


@router.post("/api/telefoon/twilio/opgenomen")
async def opgenomen(request: Request, oproep: uuid.UUID, n: int = 0):
    """Een doorschakelnummer nam op. Welke, zodat de meldkamer weet wie hem heeft."""
    await _velden(request)
    with pool().connection() as con:
        o = con.execute("select o.gesprek_id, l.doorschakelen from sak.telefoon_oproep o"
                        " join sak.telefoon_lijn l on l.id = o.lijn_id where o.id = %s", (oproep,)).fetchone()
        if o is None:
            return Response(status_code=204)
        nummers = [x for x in (o["doorschakelen"] or []) if _cijfers(x.get("nummer"))]
        naam = (nummers[n].get("naam") or "") if 0 <= n < len(nummers) else ""
        con.execute("update sak.telefoon_oproep set opgenomen_op = coalesce(opgenomen_op, now()),"
                    " opgenomen_door = coalesce(opgenomen_door, %s), uitkomst = 'in gesprek'"
                    " where id = %s and uitkomst = 'gaat over'", (naam[:60] or "Meldkamer", oproep))
        _sein(con, o["gesprek_id"])
    return Response(status_code=204)


@router.post("/api/telefoon/twilio/na")
async def na_doorschakelen(request: Request, oproep: uuid.UUID):
    """Twilio na <Dial>: opgenomen en klaar, of niemand nam op (dan voicemail)."""
    v = await _velden(request)
    basis = _basis(request)
    status = v.get("DialCallStatus", "")
    with pool().connection() as con:
        o = _oproep(con, oproep)
        if o is None:
            return _twiml("<Hangup/>")
        if status == "completed" or o["opgenomen_op"] is not None:
            con.execute("update sak.telefoon_oproep set uitkomst = 'opgenomen', einde_op = coalesce(einde_op, now())"
                        " where id = %s", (oproep,))
            _sein(con, o["gesprek_id"])
            return _twiml("<Hangup/>")
        if v.get("CallStatus") == "completed":      # de beller hing op tijdens het overgaan
            con.execute("update sak.telefoon_oproep set uitkomst = 'opgehangen', einde_op = coalesce(einde_op, now())"
                        " where id = %s and uitkomst in ('gaat over', 'in gesprek')", (oproep,))
            _sein(con, o["gesprek_id"])
            return _twiml("<Hangup/>")
        con.execute("update sak.telefoon_oproep set uitkomst = %s where id = %s",
                    ("voicemail" if o["voicemail"] else "gemist", oproep))
        _sein(con, o["gesprek_id"])
        return _twiml(*_voicemail(basis, oproep, o["voicemail"]))


@router.post("/api/telefoon/twilio/voicemail")
async def voicemail_klaar(request: Request, oproep: uuid.UUID):
    """Het inspreken is klaar. Het geluid hebben we al uit de stroom; de opname bij Twilio
    gooien we weg, zodat het bericht niet ook nog daar blijft staan."""
    v = await _velden(request)
    with pool().connection() as con:
        o = _oproep(con, oproep)
        if o is not None:
            con.execute("update sak.telefoon_oproep set uitkomst = 'voicemail', einde_op = coalesce(einde_op, now())"
                        " where id = %s", (oproep,))
            _sein(con, o["gesprek_id"])
    if v.get("RecordingSid"):
        asyncio.get_running_loop().run_in_executor(None, _opname_weg, v["RecordingSid"])
    return _twiml(_zeg(BEDANKT), "<Hangup/>")


def _opname_weg(rid: str) -> None:
    sid, token = sleutels.waarde("TWILIO_ACCOUNT_SID"), sleutels.waarde("TWILIO_AUTH_TOKEN")
    if not sid or not token or not rid.startswith("RE"):
        return
    api = os.environ.get("TWILIO_API", "") or TWILIO_API
    req = urllib.request.Request(f"{api}/2010-04-01/Accounts/{sid}/Recordings/{rid}.json", method="DELETE",
                                 headers={"Authorization": "Basic " + base64.b64encode(f"{sid}:{token}".encode()).decode()})
    try:
        urllib.request.urlopen(req, timeout=10).close()
    except Exception as e:      # niet erg: hooguit staat hij nog bij Twilio
        print("telefoon: opname bij Twilio weggooien mislukt:", repr(e), flush=True)


@router.post("/api/telefoon/twilio/status")
async def status(request: Request):
    """Twilio: 'Call status changes' (optioneel). Zet het einde, ook als de beller ophing tijdens de begroeting."""
    v = await _velden(request)
    if v.get("CallStatus") not in ("completed", "busy", "failed", "no-answer", "canceled"):
        return Response(status_code=204)
    with pool().connection() as con:
        o = con.execute("update sak.telefoon_oproep set einde_op = coalesce(einde_op, now()),"
                        " uitkomst = case when uitkomst = 'gaat over' then 'opgehangen'"
                        "                 when uitkomst = 'in gesprek' then 'opgenomen' else uitkomst end"
                        " where extern_id = %s returning gesprek_id", (v.get("CallSid", ""),)).fetchone()
        if o:
            _sein(con, o["gesprek_id"])
    return Response(status_code=204)


# ------------------------------------------------------------------ de geluidsstroom

def _hash(sleutel: str) -> str:
    return hashlib.sha256(("sak-telefoon:" + sleutel).encode()).hexdigest()


def _mulaw_tabel() -> list[int]:
    t = []
    for b in range(256):
        u = ~b & 0xFF
        teken, exp, man = u & 0x80, (u >> 4) & 0x07, u & 0x0F
        x = (((man << 3) + 0x84) << exp) - 0x84
        t.append(-x if teken else x)
    return t


MULAW = _mulaw_tabel()
FRAME_MS = 20
VOOR_MS = 300          # zoveel geluid vóór het begin van de spraak gaat mee
STIL_MS = 800          # zoveel stilte = einde van een fragment
MAX_FRAGMENT_MS = 15000
MIN_SPRAAK_MS = 400


class Knipper:
    """Knipt één kant van het gesprek in fragmenten: spraak tot de eerste stilte.
    Energie per 20 ms tegen een meegroeiende ruisvloer, zoals het portokastje."""

    def __init__(self):
        self.voor: list[bytes] = []
        self.bezig: list[bytes] = []
        self.begin_ms = 0
        self.spraak_ms = 0
        self.stil_ms = 0
        self.ruis = 200.0

    def frame(self, mulaw: bytes, tijd_ms: int) -> tuple[int, bytes, int] | None:
        """Een frame erbij. Geeft (begin_ms, pcm16, duur_ms) als er een fragment af is."""
        pcm = [MULAW[b] for b in mulaw]
        energie = (sum(s * s for s in pcm) / max(1, len(pcm))) ** 0.5
        ruw = array.array("h", pcm).tobytes()      # little-endian op elke server die wij gebruiken
        spraak = energie > max(400.0, self.ruis * 3)
        if not spraak:
            self.ruis = 0.95 * self.ruis + 0.05 * energie
        if not self.bezig:
            if spraak:
                self.bezig = self.voor + [ruw]
                self.begin_ms = tijd_ms - FRAME_MS * len(self.voor)
                self.spraak_ms, self.stil_ms = FRAME_MS, 0
                self.voor = []
            else:
                self.voor = (self.voor + [ruw])[-(VOOR_MS // FRAME_MS):]
            return None
        self.bezig.append(ruw)
        if spraak:
            self.spraak_ms += FRAME_MS
            self.stil_ms = 0
        else:
            self.stil_ms += FRAME_MS
        if self.stil_ms >= STIL_MS or len(self.bezig) * FRAME_MS >= MAX_FRAGMENT_MS:
            return self.af()
        return None

    def af(self) -> tuple[int, bytes, int] | None:
        """Het lopende fragment afsluiten (ook bij ophangen). Te weinig spraak = weg (een klik, een tik)."""
        delen, spraak = self.bezig, self.spraak_ms
        self.bezig, self.spraak_ms, self.stil_ms = [], 0, 0
        if not delen or spraak < MIN_SPRAAK_MS:
            return None
        pcm = b"".join(delen)
        return self.begin_ms, pcm, len(delen) * FRAME_MS


def _wav(pcm: bytes) -> bytes:
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(pcm)
    return b.getvalue()


_stromen = 0


def _bewaar(oproep_id, project_id, spreker: str, begin: datetime, pcm: bytes, duur_ms: int) -> None:
    with pool().connection() as con:
        if spreker == "meldkamer":
            # De andere kant hoort eerst onze eigen begroeting en voicemailtekst: die hoeven niet in het gesprek.
            o = con.execute("select opgenomen_op from sak.telefoon_oproep where id = %s", (oproep_id,)).fetchone()
            if not o or o["opgenomen_op"] is None or begin + timedelta(milliseconds=duur_ms) < o["opgenomen_op"]:
                return
        con.execute("insert into sak.telefoon_fragment (id, oproep_id, project_id, spreker, begin_op, duur_ms, audio)"
                    " values (%s, %s, %s, %s, %s, %s, %s)",
                    (uuid.uuid4(), oproep_id, project_id, spreker, begin, duur_ms, _wav(pcm)))


@router.websocket("/api/telefoon/stroom")
async def stroom(ws: WebSocket):
    """Twilio Media Streams: JSON-berichten connected, start, media (μ-law 8 kHz, 20 ms), stop.
    De eenmalige sleutel uit de TwiML zegt bij welke oproep het geluid hoort."""
    global _stromen
    await ws.accept()
    oproep = None
    knippers = {"inbound": Knipper(), "outbound": Knipper()}
    sprekers = {"inbound": "beller", "outbound": "meldkamer"}
    begin = None
    geteld = False

    async def klaar(kant: str, f) -> None:
        if f is None or oproep is None:
            return
        b_ms, pcm, duur = f
        try:
            await asyncio.to_thread(_bewaar, oproep["id"], oproep["project_id"], sprekers[kant],
                                    begin + timedelta(milliseconds=b_ms), pcm, duur)
        except Exception as e:
            print("telefoon: fragment bewaren mislukt:", repr(e), flush=True)

    try:
        while True:
            m = json.loads(await ws.receive_text())
            soort = m.get("event")
            if soort == "start":
                p = (m.get("start") or {}).get("customParameters") or {}
                try:
                    oid = uuid.UUID(p.get("oproep", ""))
                except ValueError:
                    break
                with pool().connection() as con:
                    oproep = con.execute(
                        "update sak.telefoon_oproep set stroom_begin = now(), stroom_hash = null"
                        " where id = %s and stroom_hash = %s returning id, project_id, stroom_begin",
                        (oid, _hash(p.get("sleutel", "")))).fetchone()
                if oproep is None or _stromen >= MAX_STROMEN:
                    oproep = None
                    break
                _stromen += 1
                geteld = True
                begin = oproep["stroom_begin"]
            elif soort == "media" and oproep is not None:
                md = m.get("media") or {}
                kant = md.get("track")
                if kant in knippers:
                    f = knippers[kant].frame(base64.b64decode(md.get("payload", "")), int(md.get("timestamp") or 0))
                    await klaar(kant, f)
            elif soort == "stop":
                break
    except (WebSocketDisconnect, ValueError, KeyError):
        pass
    finally:
        for kant, k in knippers.items():
            await klaar(kant, k.af())
        if geteld:
            _stromen -= 1
            with pool().connection() as con:
                con.execute("update sak.telefoon_oproep set stroom_eind = now() where id = %s", (oproep["id"],))
        try:
            await ws.close()
        except Exception:
            pass


# ------------------------------------------------------------------ uitschrijven op de achtergrond

def _regel(con, f: dict) -> None:
    """Het fragment als regel in het gesprek: tekst in goud, of een stand als er geen tekst is."""
    if f["tekst_stand"] == "klaar" and not (f["tekst"] or "").strip():
        return                  # niets verstaanbaars (gehoest, muziek): wel af te spelen bij de oproep
    tekst = (f["tekst"] or "").strip() if f["tekst_stand"] == "klaar" else \
        f"(spraak, {round(f['duur_ms'] / 1000)} s, niet uitgeschreven)"
    o = con.execute("select gesprek_id from sak.telefoon_oproep where id = %s", (f["oproep_id"],)).fetchone()
    bid = uuid.uuid4()
    # clock_timestamp-volgorde is hier de spreektijd: begin_op van het fragment.
    # snelknop 'telefoon:geen-tekst': geen woorden van de beller, dus niet voor de AI of de meldingstekst.
    r = con.execute("insert into sak.gesprek_bericht (id, gesprek_id, tijd, richting, tekst, snelknop, status, extern_id,"
                    " automatisch) values (%s, %s, %s, %s, %s, %s, 'ontvangen', %s, 'telefoon')"
                    " on conflict (extern_id) do nothing returning id",
                    (bid, o["gesprek_id"], f["begin_op"], "in" if f["spreker"] == "beller" else "uit", tekst[:2000],
                     None if f["tekst_stand"] == "klaar" else "telefoon:geen-tekst", f"telefoon:{f['id']}")).fetchone()
    if r is None:
        return
    con.execute("update sak.telefoon_fragment set bericht_id = %s where id = %s", (bid, f["id"]))
    gs = con.execute("select * from sak.gesprek where id = %s", (o["gesprek_id"],)).fetchone()
    if f["spreker"] == "beller":
        con.execute("update sak.gesprek set laatst_in = greatest(coalesce(laatst_in, %s), %s) where id = %s",
                    (f["begin_op"], f["begin_op"], gs["id"]))
        if gs["melding_id"]:
            con.execute("insert into sak.melding_log (melding_id, actie, details) values (%s, 'gesprek.in', %s)",
                        (gs["melding_id"], json.dumps({"gesprek": str(gs["id"]), "bericht": str(bid), "kanaal": "telefoon"})))
    _sein(con, gs["id"])


def ronde(schrijver=None) -> int:
    """Schrijft de wachtende fragmenten uit, oudste eerst. `schrijver` is voor de tests."""
    with pool().connection() as con:
        rijen = con.execute("select * from sak.telefoon_fragment where tekst_stand = 'wacht' and audio is not null"
                            " order by begin_op limit 5").fetchall()
    if not rijen:
        return 0
    try:
        c = spraak.instelling()
    except spraak.NietIngesteld as e:
        c, fout = None, str(e)
    else:
        fout = None
    for r in rijen:
        with pool().connection() as con:
            woorden, _ = _woorden(con, r["project_id"])
        if c is None and schrijver is None:
            with pool().connection() as con:
                f = con.execute("update sak.telefoon_fragment set tekst_stand = %s, tekst_fout = %s where id = %s"
                                " returning *", ("mislukt" if fout else "uit", fout, r["id"])).fetchone()
                _regel(con, f)
            continue
        try:
            tekst, door = (schrijver or spraak.schrijf_uit)(bytes(r["audio"]), r["mime"], woorden, c,
                                                            inleiding="Telefoongesprek met de beveiliging van een evenement.")
        except Exception as e:      # netwerk, sleutel: als stand, nooit als storing van SAK
            p = r["pogingen"] + 1
            with pool().connection() as con:
                f = con.execute("update sak.telefoon_fragment set pogingen = %s, tekst_fout = %s, tekst_stand = %s"
                                " where id = %s returning *",
                                (p, str(e)[:300], "mislukt" if p >= MAX_POGINGEN else "wacht", r["id"])).fetchone()
                if f["tekst_stand"] == "mislukt":
                    _regel(con, f)
            continue
        with pool().connection() as con:
            f = con.execute("update sak.telefoon_fragment set tekst = %s, tekst_door = %s, tekst_stand = 'klaar',"
                            " tekst_fout = null where id = %s and tekst_stand = 'wacht' returning *",
                            (tekst, door, r["id"])).fetchone()
            if f:
                _regel(con, f)
    return len(rijen)


async def lus(stop: asyncio.Event) -> None:
    """Elke seconde: live betekent hier een paar seconden na elke zin."""
    while not stop.is_set():
        try:
            n = await asyncio.to_thread(ronde)
        except Exception as e:      # nooit de server laten vallen om een fragment
            print("telefoon: uitschrijven mislukt:", repr(e), flush=True)
            n = 0
        if n >= 5:
            continue
        try:
            await asyncio.wait_for(stop.wait(), timeout=1.0)
        except asyncio.TimeoutError:
            pass


# ------------------------------------------------------------------ voor de meldkamer

def oproepen(con, gesprek_id) -> list[dict]:
    """De oproepen van een telefoongesprek, voor Gesprekken: wanneer, uitkomst, wie nam op."""
    rijen = con.execute(
        "select o.*, (select count(*) from sak.telefoon_fragment f where f.oproep_id = o.id) as fragmenten,"
        " (select coalesce(sum(duur_ms), 0) from sak.telefoon_fragment f where f.oproep_id = o.id) as spraak_ms"
        " from sak.telefoon_oproep o where o.gesprek_id = %s order by o.begin_op", (gesprek_id,)).fetchall()
    return [{"id": str(r["id"]), "begin": r["begin_op"].isoformat(), "uitkomst": r["uitkomst"],
             "opgenomen": r["opgenomen_op"].isoformat() if r["opgenomen_op"] else None,
             "opgenomenDoor": r["opgenomen_door"],
             "einde": r["einde_op"].isoformat() if r["einde_op"] else None,
             "duurS": round((r["einde_op"] - r["begin_op"]).total_seconds()) if r["einde_op"] else None,
             # De stroom: of het uitschrijven meeloopt. Een gesprek zonder stroom heeft geen tekst, en dat zeggen we.
             "stroom": "loopt" if r["stroom_begin"] and not r["stroom_eind"] else
                       "klaar" if r["stroom_begin"] else "geen",
             "fragmenten": r["fragmenten"], "spraakS": round(r["spraak_ms"] / 1000)} for r in rijen]


@router.get("/api/sak/telefoon/fragmenten/{fid}/audio")
def audio(fid: uuid.UUID, request: Request, g: dict = Depends(meldkamer)):
    with pool().connection() as con:
        r = con.execute("select project_id, mime, audio from sak.telefoon_fragment where id = %s", (fid,)).fetchone()
        if r is None or r["audio"] is None:
            raise HTTPException(404, {"fout": "Deze opname is er niet (meer)."})
        _audit(con, g["id"], "telefoon.afgespeeld", _ip(request), project=str(r["project_id"]), fragment=str(fid))
    return Response(content=bytes(r["audio"]), media_type=r["mime"], headers={"Cache-Control": "private, no-store"})


# ------------------------------------------------------------------ beheer

def _beheerder():
    from .opdrachtgevers import beheerder
    return beheerder


def _lijn_uit(r: dict) -> dict:
    return {"id": str(r["id"]), "nummer": "+" + r["nummer"], "naam": r["naam"],
            "project": {"id": str(r["project_id"]), "naam": r["project_naam"]} if r["project_id"] else None,
            "aan": r["aan"], "begroeting": r["begroeting"], "standaardBegroeting": BEGROETING,
            "doorschakelen": r["doorschakelen"], "belduur": r["belduur"], "voicemail": r["voicemail"],
            "gewijzigd": r["gewijzigd"].isoformat()}


def _stand(con) -> dict:
    rijen = con.execute("select l.*, p.naam as project_naam from sak.telefoon_lijn l"
                        " left join ssot.project p on p.id = l.project_id order by l.nummer").fetchall()
    tw = bool(sleutels.waarde("TWILIO_ACCOUNT_SID") and sleutels.waarde("TWILIO_AUTH_TOKEN"))
    try:
        sp = spraak.instelling()
        herkenner = {"stand": "aan", "door": f"{sp['soort']}/{sp['model']}"} if sp else \
            {"stand": "uit", "uitleg": "Uitschrijven staat uit: kies een spraakherkenner op de Systeempagina."}
    except spraak.NietIngesteld as e:
        herkenner = {"stand": "fout", "uitleg": str(e)}
    return {"aangesloten": tw, "lijnen": [_lijn_uit(r) for r in rijen], "herkenner": herkenner,
            "webhooks": {"binnen": "/api/telefoon/twilio", "status": "/api/telefoon/twilio/status"}}


@router.get("/api/sak/telefoon")
def lees(g: dict = Depends(_beheerder())):
    with pool().connection() as con:
        return _stand(con)


class Doorschakel(BaseModel):
    naam: str = Field(default="", max_length=40)
    nummer: str = Field(min_length=8, max_length=24)


class Lijn(BaseModel):
    nummer: str = Field(min_length=8, max_length=24)
    naam: str = Field(default="", max_length=60)
    project: uuid.UUID | None = None
    aan: bool = False
    begroeting: str = Field(default="", max_length=400)
    doorschakelen: list[Doorschakel] = Field(default_factory=list, max_length=10)
    belduur: int = Field(default=20, ge=5, le=60)
    voicemail: bool = True


@router.put("/api/sak/telefoon")
def opslaan(body: Lijn, request: Request, g: dict = Depends(_beheerder())):
    """Eén lijn per nummer: aanmaken of bijwerken."""
    nummer = _cijfers(body.nummer)
    if not 8 <= len(nummer) <= 15:
        raise HTTPException(422, {"fout": "Vul het nummer in met netnummer, bijvoorbeeld 085 369 8368."})
    door = []
    for d in body.doorschakelen:
        n = _cijfers(d.nummer)
        if not 8 <= len(n) <= 15:
            raise HTTPException(422, {"fout": f"Het doorschakelnummer '{d.nummer}' klopt niet."})
        if n == nummer:
            raise HTTPException(422, {"fout": "Doorschakelen naar het eigen nummer geeft een kringetje."})
        door.append({"naam": " ".join(d.naam.split())[:40], "nummer": n})
    if body.aan and not body.project:
        raise HTTPException(422, {"fout": "Kies eerst het evenement waar de gesprekken binnenkomen."})
    with pool().connection() as con:
        con.execute(
            "insert into sak.telefoon_lijn (id, nummer, naam, project_id, aan, begroeting, doorschakelen, belduur, voicemail,"
            " gewijzigd_door) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (nummer) do update set"
            " naam = excluded.naam, project_id = excluded.project_id, aan = excluded.aan, begroeting = excluded.begroeting,"
            " doorschakelen = excluded.doorschakelen, belduur = excluded.belduur, voicemail = excluded.voicemail,"
            " gewijzigd = now(), gewijzigd_door = excluded.gewijzigd_door",
            (uuid.uuid4(), nummer, " ".join(body.naam.split()), body.project, body.aan, body.begroeting.strip(),
             json.dumps(door), body.belduur, body.voicemail, g["id"]))
        _audit(con, g["id"], "telefoon.lijn", _ip(request), nummer=nummer, aan=body.aan,
               project=str(body.project) if body.project else None, doorschakelen=len(door))
        return _stand(con)
