"""Systeem: sleutels en geheimen van externe diensten (Boaz, 13-12-2026: "een
systeem pagina waar ik alle sleutels en geheimen kan invullen om te kunnen
koppelen met derden diensten zoals twilio. We kunnen hiermee beginnen en dan
uitbreiden").

Hoe het werkt:
- Elke sleutel heeft de naam van zijn omgevingsvariabele (TWILIO_AUTH_TOKEN, ...).
  `waarde(naam)` geeft wat op de Systeempagina is ingevuld, en anders wat in
  de omgeving van de server staat. Niets ingevuld = precies als voorheen: de
  live opzet breekt niet door deze pagina.
- Opgeslagen met AES-256-GCM. De hoofdsleutel staat alleen in de omgeving van
  de server (SAK_SLEUTEL), nooit in de database. Wie de database of een
  back-up heeft, heeft de geheimen niet. Zonder hoofdsleutel kan de pagina
  niets opslaan en blijft alles uit de omgeving komen.
- Een geheim gaat er alleen in, nooit meer uit: de pagina toont hooguit de
  laatste vier tekens. Er is geen route die een geheim teruggeeft.
- Alleen de beheerder. Opslaan vraagt eerst de code uit de authenticator-app
  (geldt tien minuten): een overgenomen sessie alleen is niet genoeg om een
  sleutel te vervangen. Vijf foute codes blokkeren het account, net als bij
  inloggen.
- Elke wijziging, wissing en verbindingstest staat in audit.log, zonder de
  waarde.
- Kan de database even niet, of past de hoofdsleutel niet meer (verwisseld),
  dan valt elke sleutel terug op de omgeving en zegt de pagina het in rood.

Een dienst toevoegen = één blok in DIENSTEN, en in de code `sleutels.waarde(...)`
in plaats van `os.environ.get(...)`.
"""
import base64
import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import psycopg
import pyotp
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from .auth import _audit, _hash_token, _ip, _mislukt, _weiger, nu
from .db import database_url, pool
from .meldkamer import sak_gebruiker

router = APIRouter()

# ---------------------------------------------------------------- welke sleutels

DIENSTEN: list[dict] = [
    {"id": "whatsapp", "naam": "WhatsApp",
     "uitleg": "Welke aansluiting WhatsApp gebruikt. De sleutels zelf staan bij Meta of Twilio hieronder.",
     "velden": [
         {"naam": "WHATSAPP_AANBIEDER", "label": "Aanbieder", "geheim": False, "keuzes": ["meta", "twilio"],
          "uitleg": "Leeg is Meta."},
         {"naam": "WHATSAPP_SJABLOON", "label": "Sjabloon voor na 24 uur", "geheim": False,
          "uitleg": "Meta: de naam van een goedgekeurd sjabloon met één tekstveld. Twilio: de Content SID (HX…). "
                    "Leeg: na 24 uur stilte kun je niet meer terugschrijven."},
         {"naam": "WHATSAPP_TAAL", "label": "Taal van het sjabloon", "geheim": False, "voorbeeld": "nl",
          "patroon": r"^[a-z]{2}(_[A-Z]{2})?$", "uitleg": "Alleen bij Meta. Leeg is nl."},
     ]},
    {"id": "meta", "naam": "Meta · WhatsApp Cloud API", "test": True,
     "uitleg": "Rechtstreeks bij Meta, zonder tussenpartij. Te vinden in Meta Business → WhatsApp → API-instellingen.",
     "webhooks": [{"label": "Callback-URL bij Meta", "pad": "/api/whatsapp/webhook"}],
     "nodig": ["WHATSAPP_TOKEN", "WHATSAPP_TELEFOON_ID", "WHATSAPP_APP_GEHEIM", "WHATSAPP_VERIFIEER"],
     "velden": [
         {"naam": "WHATSAPP_TOKEN", "label": "Toegangssleutel", "geheim": True,
          "uitleg": "Permanente sleutel van een systeemgebruiker (begint meestal met EAA)."},
         {"naam": "WHATSAPP_TELEFOON_ID", "label": "Telefoonnummer-id", "geheim": False, "patroon": r"^\d{6,30}$",
          "uitleg": "Het id van het nummer, niet het nummer zelf."},
         {"naam": "WHATSAPP_APP_GEHEIM", "label": "App-geheim", "geheim": True,
          "uitleg": "Daarmee controleren we dat een bericht echt van Meta komt."},
         {"naam": "WHATSAPP_VERIFIEER", "label": "Verificatiewoord webhook", "geheim": True,
          "uitleg": "Zelf gekozen; vul hetzelfde woord in bij Meta."},
         {"naam": "WHATSAPP_WABA_ID", "label": "WhatsApp Business-account-id (WABA)", "geheim": False,
          "patroon": r"^\d{6,30}$",
          "uitleg": "Mag leeg. Nodig om de SAK-sjablonen (nieuw gesprek, taken) bij Meta aan te vragen en hun stand te zien."},
     ]},
    {"id": "twilio", "naam": "Twilio", "test": True,
     "uitleg": "Tweede aansluiting voor WhatsApp, en de telefoonlijn (Beheer → Telefoon). Te vinden in de Twilio Console → Account Info.",
     "webhooks": [{"label": "WhatsApp: 'When a message comes in'", "pad": "/api/whatsapp/twilio"},
                  {"label": "Telefoon: 'A call comes in' (nummer of SIP Domain)", "pad": "/api/telefoon/twilio"},
                  {"label": "Telefoon: 'Call status changes'", "pad": "/api/telefoon/twilio/status"}],
     "nodig": ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_NUMMER"],
     "velden": [
         {"naam": "TWILIO_ACCOUNT_SID", "label": "Account SID", "geheim": False, "patroon": r"^AC[0-9a-fA-F]{32}$",
          "voorbeeld": "AC…", "uitleg": "Begint met AC, 34 tekens."},
         {"naam": "TWILIO_AUTH_TOKEN", "label": "Auth token", "geheim": True,
          "uitleg": "Voor versturen én om te controleren dat een bericht echt van Twilio komt."},
         {"naam": "TWILIO_WHATSAPP_NUMMER", "label": "WhatsApp-nummer", "geheim": False,
          "patroon": r"^\+?[0-9 ]{8,20}$", "voorbeeld": "+31 85 …", "uitleg": "Met landcode, bv. +14155238886 (sandbox)."},
         {"naam": "TELEFOON_WEERGAVE", "label": "Nummerweergave bij doorschakelen", "geheim": False,
          "patroon": r"^\+?[0-9 ]{8,20}$", "voorbeeld": "+31 85 369 8368",
          "uitleg": "Welk nummer de meldkamertelefoon ziet als de lijn doorschakelt. Een Twilio-nummer, of een nummer "
                    "dat je in Twilio hebt geverifieerd (Verified Caller IDs). Leeg: wat Twilio zelf kiest."},
         {"naam": "TELEFOON_STEM", "label": "Stem van de begroeting", "geheim": False,
          "patroon": r"^[A-Za-z0-9._-]{2,60}$", "voorbeeld": "Polly.Ruben",
          "uitleg": "Een Nederlandse stem van Twilio. Leeg is Polly.Ruben (man); Polly.Lotte is een vrouw."},
     ]},
]
# AI-agent (Boaz 15-12-2026: "een ai agent aansluiten, via verschillende
# providers"). Eén aanbieder tegelijk; per aanbieder een eigen sleutel, zodat
# wisselen geen nieuwe sleutel vraagt. Nog niets in SAK gebruikt dit vanzelf:
# alleen de test hieronder en de stille test (ai_beheer.py).
from .taalmodel import AANBIEDERS as _AI  # noqa: E402

DIENSTEN.append(
    {"id": "ai", "naam": "AI-agent", "test": True,
     "uitleg": "Leest berichten en maakt een voorstel voor een melding; de centralist beslist. Staat nog nergens aan "
               "in de meldkamer: hier kies je de aanbieder en test je hem. Waar de berichten verwerkt worden: "
               + "; ".join(f"{a['naam']}: {a['waar']}" for a in _AI.values()) + ".",
     "nodig": ["AI_AANBIEDER", "AI_MODEL"],
     "velden": [
         {"naam": "AI_AANBIEDER", "label": "Aanbieder", "geheim": False, "keuzes": list(_AI),
          "uitleg": "anthropic, openai, mistral (EU), google, of eigen (een eigen server die de OpenAI-vorm spreekt)."},
         {"naam": "AI_MODEL", "label": "Model", "geheim": False, "patroon": r"^[A-Za-z0-9._:/@-]{2,100}$",
          "voorbeeld": "claude-haiku-5-5", "uitleg": "De naam zoals de aanbieder hem noemt. Bij Anthropic: "
                                                    + _AI["anthropic"]["voorbeeld"] + "."},
         {"naam": "AI_BEELD_MODEL", "label": "Model voor camerabeeld", "geheim": False, "patroon": r"^[A-Za-z0-9._:/@-]{2,100}$",
          "voorbeeld": "claude-haiku-5-5", "uitleg": "Alleen voor zoeken in opgeslagen camerabeeld (Beeld). Leeg: het model "
                                                    "hierboven. Het model moet beelden kunnen lezen."},
     ] + [{"naam": a["sleutel"], "label": f"Sleutel {a['naam']}", "geheim": True,
           "uitleg": "Alleen nodig als je deze aanbieder kiest." + (" Mag leeg als je server geen sleutel vraagt." if k == "eigen" else "")}
          for k, a in _AI.items()] + [
         {"naam": "AI_EIGEN_ADRES", "label": "Adres eigen server", "geheim": False, "patroon": r"^https?://\S{3,300}$",
          "voorbeeld": "https://…/v1", "uitleg": "Alleen bij aanbieder eigen: het adres tot en met /v1."},
     ]})
# Spraakherkenning voor het portoverkeer (porto.py, spraak.py; Boaz 18-12-2026).
from .spraak import AANBIEDERS as _SPRAAK  # noqa: E402

DIENSTEN.append(
    {"id": "spraak", "naam": "Spraakherkenning (portoverkeer)", "test": True,
     "uitleg": "Schrijft elke opgenomen porto-uitzending uit voor de live log; de tekst blijft goud tot iemand hem "
               "naleest. Leeg = niet uitschrijven (de opnames komen wel binnen). Waar de audio heen gaat: "
               + "; ".join(f"{a['naam']}: {a['waar']}" for a in _SPRAAK.values()) + ".",
     "nodig": ["SPRAAK_AANBIEDER"],
     "velden": [
         {"naam": "SPRAAK_AANBIEDER", "label": "Spraakherkenner", "geheim": False, "keuzes": list(_SPRAAK),
          "uitleg": "openai (gebruikt de OpenAI-sleutel van de AI-agent hierboven) of eigen (een server die de "
                    "OpenAI-vorm spreekt, bv. Whisper op de laptop in de meldkamer)."},
         {"naam": "SPRAAK_MODEL", "label": "Model", "geheim": False, "patroon": r"^[A-Za-z0-9._:/@-]{2,100}$",
          "voorbeeld": "gpt-4o-transcribe", "uitleg": "Leeg = gpt-4o-transcribe bij OpenAI, whisper-1 bij eigen."},
         {"naam": "SPRAAK_ADRES", "label": "Adres eigen spraakserver", "geheim": False,
          "patroon": r"^https?://\S{3,300}$", "voorbeeld": "http://192.168.1.20:8000/v1",
          "uitleg": "Alleen bij eigen: het adres tot en met /v1."},
         {"naam": "SPRAAK_EIGEN_SLEUTEL", "label": "Sleutel eigen spraakserver", "geheim": True,
          "uitleg": "Alleen als je eigen server een sleutel vraagt."},
     ]})
VELDEN: dict[str, dict] = {v["naam"]: v | {"dienst": d["id"]} for d in DIENSTEN for v in d["velden"]}
MAX = 4096
VERS = 15.0               # seconden dat de ontsleutelde waarden in het geheugen blijven
ONTGRENDELD = 600.0       # seconden na de code uit de authenticator-app

# ---------------------------------------------------------------- versleutelen


def hoofdsleutel() -> tuple[bytes, str] | None:
    """De sleutel waarmee alles versleuteld wordt, uit SAK_SLEUTEL (minstens 32
    tekens; Render maakt er een met generateValue). Met een vingerafdruk, zodat
    we zien of een rij met deze of met een andere hoofdsleutel is versleuteld."""
    s = os.environ.get("SAK_SLEUTEL", "").strip()
    if len(s) < 32:
        return None
    k = HKDF(algorithm=hashes.SHA256(), length=32, salt=b"sak", info=b"sak.sleutel v1").derive(s.encode())
    return k, hashlib.sha256(b"vingerafdruk" + k).hexdigest()[:8]


def versleutel(naam: str, waarde: str) -> tuple[bytes, bytes, str]:
    h = hoofdsleutel()
    if h is None:
        raise RuntimeError("geen hoofdsleutel")
    nonce = os.urandom(12)
    return nonce, AESGCM(h[0]).encrypt(nonce, waarde.encode(), naam.encode()), h[1]


def ontsleutel(r: dict) -> str | None:
    h = hoofdsleutel()
    if h is None or r["hoofdsleutel"] != h[1]:
        return None
    try:
        return AESGCM(h[0]).decrypt(bytes(r["nonce"]), bytes(r["versleuteld"]), r["naam"].encode()).decode()
    except (InvalidTag, ValueError):
        return None

# ---------------------------------------------------------------- lezen (de rest van SAK)


_slot = threading.Lock()
_cache: dict = {"tot": 0.0, "waarden": {}, "onleesbaar": set()}


def vergeet() -> None:
    with _slot:
        _cache["tot"] = 0.0


def _stand() -> dict:
    with _slot:
        if time.monotonic() < _cache["tot"]:
            return _cache
        try:
            # NIET uit de pool: wie hier komt houdt vaak al een verbinding vast (een scherm
            # dat gesprekken laadt). Met een volle pool wachtte dan iedereen op elkaar en
            # stond de meldkamer stil (25-12-2026). Eén eigen verbinding, kort open.
            with psycopg.connect(database_url(), row_factory=dict_row, connect_timeout=3) as con:
                rijen = con.execute("select naam, nonce, versleuteld, hoofdsleutel from sak.sleutel").fetchall()
            waarden, onleesbaar = {}, set()
            for r in rijen:
                w = ontsleutel(r)
                if w is None:
                    onleesbaar.add(r["naam"])
                else:
                    waarden[r["naam"]] = w
            _cache.update(waarden=waarden, onleesbaar=onleesbaar)
        except Exception:
            # Database even weg (of de migratie draait nog): wat we hadden blijft,
            # en wat we niet hadden komt uit de omgeving. Nooit een storing hierdoor.
            pass
        _cache["tot"] = time.monotonic() + VERS
        return _cache


def waarde(naam: str, standaard: str = "") -> str:
    """Ingevuld op de Systeempagina, anders de omgeving, anders `standaard`."""
    if naam in VELDEN:
        w = _stand()["waarden"].get(naam)
        if w is not None:
            return w
    return os.environ.get(naam, standaard)

# ---------------------------------------------------------------- de pagina


def _toon(veld: dict, w: str) -> str:
    if not veld["geheim"]:
        return w
    return f"••••{w[-4:]}" if len(w) >= 12 else "•••• (ingevuld)"


def beheerder(g: dict = Depends(sak_gebruiker)) -> dict:
    if g["sakRol"] != "beheerder":
        raise HTTPException(403, {"fout": "Alleen de beheerder ziet en wijzigt de sleutels van externe diensten."})
    return g


def overzicht(con, request: Request) -> dict:
    h = hoofdsleutel()
    rijen = {r["naam"]: r for r in con.execute(
        "select s.naam, s.nonce, s.versleuteld, s.hoofdsleutel, s.gewijzigd, g.naam as door"
        " from sak.sleutel s left join auth.gebruiker g on g.id = s.door")}
    basis = str(request.base_url).rstrip("/")
    diensten = []
    for d in DIENSTEN:
        velden, gevuld = [], {}
        for v in d["velden"]:
            r = rijen.get(v["naam"])
            w = ontsleutel(r) if r else None
            env = os.environ.get(v["naam"], "")
            if r and w is None:
                bron, toon = "onleesbaar", None
                gevuld[v["naam"]] = bool(env)
            elif r:
                bron, toon = "hier", _toon(v, w)
                gevuld[v["naam"]] = bool(w)
            elif env:
                bron, toon = "server", _toon(v, env)
                gevuld[v["naam"]] = True
            else:
                bron, toon = "leeg", None
                gevuld[v["naam"]] = False
            velden.append({k: v.get(k) for k in ("naam", "label", "uitleg", "geheim", "keuzes", "voorbeeld")}
                          | {"bron": bron, "toon": toon, "server": bool(env),
                             "gewijzigd": {"door": r["door"], "tijd": r["gewijzigd"].isoformat()} if r else None})
        ontbreekt = [VELDEN[n]["label"] for n in d.get("nodig", []) if not gevuld[n]]
        diensten.append({"id": d["id"], "naam": d["naam"], "uitleg": d["uitleg"], "test": bool(d.get("test")),
                         "compleet": not ontbreekt if d.get("nodig") else None, "ontbreekt": ontbreekt,
                         "webhooks": [{"label": w["label"], "url": basis + w["pad"]} for w in d.get("webhooks", [])],
                         "velden": velden})
    s = os.environ.get("SAK_SLEUTEL", "").strip()
    geschiedenis = con.execute(
        "select l.tijd, l.actie, l.details, g.naam from audit.log l left join auth.gebruiker g on g.id = l.gebruiker_id"
        " where l.actie like 'systeem.%%' order by l.id desc limit 15").fetchall()
    from . import whatsapp
    return {"hoofdsleutel": "ok" if h else ("te kort" if s else "ontbreekt"),
            "whatsapp": {"aangesloten": whatsapp.aangesloten(), "aanbieder": whatsapp.instelling()["aanbieder"]},
            "diensten": diensten,
            "geschiedenis": [{"tijd": r["tijd"].isoformat(), "actie": r["actie"], "door": r["naam"],
                              "veld": (r["details"] or {}).get("naam"), "dienst": (r["details"] or {}).get("dienst"),
                              "ok": (r["details"] or {}).get("ok")} for r in geschiedenis]}


# Ontgrendeld per sessie (in het geheugen: na een herstart opnieuw de code).
_ontgrendeld: dict[str, float] = {}


def _sessie(sak_sessie: str | None) -> str:
    return _hash_token(sak_sessie or "")


def _moet_ontgrendeld(sak_sessie: str | None) -> None:
    if _ontgrendeld.get(_sessie(sak_sessie), 0) < time.monotonic():
        raise HTTPException(403, {"fout": "Vul eerst de code uit je authenticator-app in.", "ontgrendel": True})


@router.get("/api/sak/systeem")
def lees(request: Request, sak_sessie: str | None = Cookie(default=None), g: dict = Depends(beheerder)):
    with pool().connection() as con:
        o = overzicht(con, request)
    over = _ontgrendeld.get(_sessie(sak_sessie), 0) - time.monotonic()
    return o | {"ontgrendeld": max(0, int(over))}


class Code(BaseModel):
    code: str = Field(max_length=12)


@router.post("/api/sak/systeem/ontgrendel")
def ontgrendel(body: Code, request: Request, sak_sessie: str | None = Cookie(default=None),
               g: dict = Depends(beheerder)):
    ip = _ip(request)
    with pool().connection() as con:
        r = con.execute("select id, totp_geheim, mislukt, geblokkeerd_tot from auth.gebruiker where id = %s",
                        (g["id"],)).fetchone()
        if r["geblokkeerd_tot"] and r["geblokkeerd_tot"] > nu():
            _weiger(con, 401, {"fout": "Te veel foute codes. Probeer het over een kwartier opnieuw."})
        if not r["totp_geheim"] or not pyotp.TOTP(r["totp_geheim"]).verify(body.code.strip(), valid_window=1):
            _mislukt(con, {"id": r["id"], "mislukt": r["mislukt"]}, ip, "systeem.code_fout")
            _weiger(con, 401, {"fout": "Deze code klopt niet."})
        con.execute("update auth.gebruiker set mislukt = 0 where id = %s", (g["id"],))
        _audit(con, g["id"], "systeem.ontgrendeld", ip)
    # Opruimen van verlopen sessies, dan deze erbij.
    t = time.monotonic()
    for k in [k for k, v in _ontgrendeld.items() if v < t]:
        _ontgrendeld.pop(k, None)
    _ontgrendeld[_sessie(sak_sessie)] = t + ONTGRENDELD
    return {"ontgrendeld": int(ONTGRENDELD)}


@router.post("/api/sak/systeem/vergrendel")
def vergrendel(sak_sessie: str | None = Cookie(default=None), g: dict = Depends(beheerder)):
    _ontgrendeld.pop(_sessie(sak_sessie), None)
    return {"ontgrendeld": 0}


def _veld(naam: str) -> dict:
    v = VELDEN.get(naam)
    if v is None:
        raise HTTPException(404, {"fout": "Deze sleutel kent SAK niet."})
    return v


class Zet(BaseModel):
    waarde: str = Field(max_length=MAX)


@router.put("/api/sak/systeem/{naam}")
def zet(naam: str, body: Zet, request: Request, sak_sessie: str | None = Cookie(default=None),
        g: dict = Depends(beheerder)):
    v = _veld(naam)
    _moet_ontgrendeld(sak_sessie)
    w = body.waarde.strip()
    if not w:
        raise HTTPException(422, {"fout": "Leeg opslaan kan niet. Wil je terug naar de server, kies dan Wissen."})
    if any(ord(ch) < 32 for ch in w):
        raise HTTPException(422, {"fout": "Er staat een regeleinde of tab in. Plak alleen de sleutel zelf."})
    if v.get("keuzes") and w not in v["keuzes"]:
        raise HTTPException(422, {"fout": f"Kies uit: {', '.join(v['keuzes'])}."})
    if v.get("patroon") and not re.match(v["patroon"], w):
        raise HTTPException(422, {"fout": f"Dit ziet er niet uit als een {v['label'].lower()}. {v.get('uitleg', '')}".strip()})
    if hoofdsleutel() is None:
        raise HTTPException(409, {"fout": "De hoofdsleutel (SAK_SLEUTEL) staat nog niet op de server. Zonder die sleutel "
                                          "slaat SAK geen geheimen op."})
    nonce, geheim, vinger = versleutel(naam, w)
    with pool().connection() as con:
        voor = con.execute("select 1 from sak.sleutel where naam = %s", (naam,)).fetchone()
        con.execute("insert into sak.sleutel (naam, nonce, versleuteld, hoofdsleutel, laatste, lengte, door)"
                    " values (%s, %s, %s, %s, %s, %s, %s)"
                    " on conflict (naam) do update set nonce = excluded.nonce, versleuteld = excluded.versleuteld,"
                    "   hoofdsleutel = excluded.hoofdsleutel, laatste = excluded.laatste, lengte = excluded.lengte,"
                    "   door = excluded.door, gewijzigd = now()",
                    (naam, nonce, geheim, vinger, w[-4:] if len(w) >= 12 else "", len(w), g["id"]))
        _audit(con, g["id"], "systeem.sleutel_gezet", _ip(request), naam=naam, dienst=v["dienst"],
               was="hier" if voor else ("server" if os.environ.get(naam) else "leeg"))
    vergeet()
    with pool().connection() as con:
        return overzicht(con, request)


@router.delete("/api/sak/systeem/{naam}")
def wis(naam: str, request: Request, sak_sessie: str | None = Cookie(default=None), g: dict = Depends(beheerder)):
    """Terug naar wat op de server staat (of leeg)."""
    v = _veld(naam)
    _moet_ontgrendeld(sak_sessie)
    with pool().connection() as con:
        weg = con.execute("delete from sak.sleutel where naam = %s returning naam", (naam,)).fetchone()
        if weg:
            _audit(con, g["id"], "systeem.sleutel_gewist", _ip(request), naam=naam, dienst=v["dienst"])
    vergeet()
    with pool().connection() as con:
        return overzicht(con, request)

# ---------------------------------------------------------------- verbinding testen


def _haal(url: str, kop: str) -> dict:
    req = urllib.request.Request(url, headers={"Authorization": kop, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            d = json.loads(e.read() or b"{}")
        except ValueError:
            d = {}
        m = d.get("message") or (d.get("error") or {}).get("message") or e.reason
        raise RuntimeError(f"{e.code}: {m}")


def _test(dienst: str) -> str:
    from . import whatsapp
    c = whatsapp.instelling()
    if dienst == "twilio":
        if not (c["twilio_sid"] and c["twilio_token"]):
            raise RuntimeError("Account SID en auth token zijn nodig.")
        kop = "Basic " + base64.b64encode(f"{c['twilio_sid']}:{c['twilio_token']}".encode()).decode()
        d = _haal(f"{c['twilio_api']}/2010-04-01/Accounts/{urllib.parse.quote(c['twilio_sid'])}.json", kop)
        return f"Twilio kent dit account: {d.get('friendly_name') or c['twilio_sid']} (status {d.get('status', 'onbekend')})."
    if dienst == "meta":
        if not (c["token"] and c["telefoon_id"]):
            raise RuntimeError("Toegangssleutel en telefoonnummer-id zijn nodig.")
        d = _haal(f"{c['api']}/{urllib.parse.quote(c['telefoon_id'])}?fields=display_phone_number,verified_name",
                  f"Bearer {c['token']}")
        return f"Meta kent dit nummer: {d.get('verified_name', '')} {d.get('display_phone_number', '')}".strip() + "."
    if dienst == "ai":
        from . import ai_beheer
        return ai_beheer.proefbericht()
    if dienst == "spraak":
        from . import spraak
        tekst, door = spraak.schrijf_uit(spraak.stilte(), "audio/wav", [])
        return f"De spraakherkenner antwoordt ({door})" + (f": \"{tekst[:80]}\"." if tekst else ", en hoorde stilte.")
    raise HTTPException(404, {"fout": "Voor deze dienst is er geen test."})


@router.post("/api/sak/systeem/test/{dienst}")
def test(dienst: str, request: Request, g: dict = Depends(beheerder)):
    """Vraagt de dienst zelf of de sleutels kloppen. Verstuurt niets."""
    try:
        bericht, ok = _test(dienst), True
    except HTTPException:
        raise
    except Exception as e:     # netwerk, sleutel fout: als antwoord, niet als storing van SAK
        bericht, ok = f"Niet gelukt: {str(e)[:200]}", False
    with pool().connection() as con:
        _audit(con, g["id"], "systeem.getest", _ip(request), dienst=dienst, ok=ok)
    return {"ok": ok, "bericht": bericht}
