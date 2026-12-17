"""Inloggen: eigen accounts + TOTP (docs/beslissingen.md #1).

Regels uit suite/00-suite-start.md die hier zwaar wegen:
- Zeg nooit welk van de twee fout is (e-mail of wachtwoord).
- Zeg nooit of een adres bestaat.
- Na 12 uur opnieuw inloggen.
"""
import hashlib
import secrets
import threading
import uuid
from datetime import datetime, timedelta, timezone

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError
from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from pydantic import BaseModel

from .db import pool

router = APIRouter(prefix="/api/auth")


class _Begrensd:
    """argon2 met een rij ervoor. Elke hash vraagt 64 MB geheugen; 60
    dagkrachten die tegelijk de QR scannen gaven 60 hashes tegelijk, en de
    server van 512 MB liep vol (belastingtest 09-12-2026). Nu hooguit twee
    tegelijk; de rest wacht een fractie van een seconde."""

    def __init__(self, tegelijk: int = 2) -> None:
        self._ph = PasswordHasher()
        self._slot = threading.BoundedSemaphore(tegelijk)

    def hash(self, wachtwoord: str) -> str:
        with self._slot:
            return self._ph.hash(wachtwoord)

    def verify(self, h: str, wachtwoord: str) -> bool:
        with self._slot:
            return self._ph.verify(h, wachtwoord)


ph = _Begrensd()

KOEKJE = "sak_sessie"
SESSIEDUUR = timedelta(hours=12)
TWOFA_DUUR = timedelta(minutes=5)
MAX_MISLUKT = 5
BLOKKADE = timedelta(minutes=15)

# Een hash om tegen te vergelijken als het adres niet bestaat, zodat een
# onbekend adres even lang duurt als een fout wachtwoord. Anders verraadt de
# reactietijd welke adressen bestaan.
_NEP_HASH = ph.hash(secrets.token_hex(16))


def nu() -> datetime:
    return datetime.now(timezone.utc)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _audit(con, gebruiker_id, actie: str, ip: str, **details) -> None:
    import json
    con.execute("insert into audit.log (gebruiker_id, actie, details, ip) values (%s, %s, %s, %s)",
                (gebruiker_id, actie, json.dumps(details), ip))


def _ip(request: Request) -> str:
    # Achter de proxy van de host staat het echte adres in X-Forwarded-For.
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")


def _zet_koekje(response: Response, request: Request, token: str, duur: timedelta) -> None:
    response.set_cookie(KOEKJE, token, max_age=int(duur.total_seconds()), httponly=True,
                        secure=request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https",
                        samesite="strict", path="/")


def gebruiker_publiek(r: dict) -> dict:
    return {"naam": r["naam"], "email": r["email"], "rollen": r["rollen"], "soort": r.get("soort", "vast"),
            "superadmin": bool(r.get("superadmin")),
            "wachtwoordGewijzigd": r["wachtwoord_gewijzigd"].isoformat() if r.get("wachtwoord_gewijzigd") else None}


def nieuw_account(naam: str, email: str, wachtwoord: str, rollen: dict) -> tuple[str, str]:
    """Maakt een account met een vers TOTP-geheim. Geeft (id, otpauth-uri)."""
    geheim = pyotp.random_base32()
    gid = str(uuid.uuid4())
    import json
    with pool().connection() as con:
        con.execute("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, totp_geheim, rollen)"
                    " values (%s, %s, %s, %s, %s, %s)",
                    (gid, naam, email, ph.hash(wachtwoord), geheim, json.dumps(rollen)))
        _audit(con, gid, "account.aangemaakt", "", email=email, rollen=rollen)
    uri = pyotp.TOTP(geheim).provisioning_uri(name=email, issuer_name="SAK")
    return gid, uri


class Inlog(BaseModel):
    email: str
    wachtwoord: str


class Code(BaseModel):
    code: str


FOUT = {"fout": "E-mailadres of wachtwoord klopt niet."}


def _weiger(con, status: int, body: dict):
    """Eerst vastleggen, dan pas weigeren.

    Een exceptie binnen `with pool().connection()` draait de transactie terug.
    Zonder deze commit verdwenen de teller voor mislukte pogingen en de
    auditregel stil: de blokkade na vijf fouten werkte nooit."""
    con.commit()
    raise HTTPException(status, body)


@router.post("/inloggen")
def inloggen(body: Inlog, request: Request, response: Response):
    ip = _ip(request)
    with pool().connection() as con:
        g = con.execute("select * from auth.gebruiker where lower(email) = lower(%s)",
                        (body.email.strip(),)).fetchone()
        if g is None:
            try:
                ph.verify(_NEP_HASH, body.wachtwoord)
            except (VerifyMismatchError, InvalidHashError):
                pass
            _audit(con, None, "inloggen.onbekend", ip)
            _weiger(con, 401, FOUT)
        if g["ingetrokken"] or (g["geblokkeerd_tot"] and g["geblokkeerd_tot"] > nu()):
            # Zelfde melding als een fout wachtwoord: een blokkade verraadt
            # anders dat het adres bestaat.
            _audit(con, g["id"], "inloggen.geblokkeerd", ip)
            _weiger(con, 401, FOUT)
        try:
            ph.verify(g["wachtwoord_hash"], body.wachtwoord)
        except (VerifyMismatchError, InvalidHashError):
            _mislukt(con, g, ip, "inloggen.fout_wachtwoord")
            _weiger(con, 401, FOUT)

        token = secrets.token_urlsafe(32)
        con.execute("insert into auth.sessie (token_hash, gebruiker_id, stap, verloopt, apparaat, ip)"
                    " values (%s, %s, 'twofa', %s, %s, %s)",
                    (_hash_token(token), g["id"], nu() + TWOFA_DUUR,
                     request.headers.get("user-agent", "")[:200], ip))
        _audit(con, g["id"], "inloggen.wachtwoord_goed", ip)
    _zet_koekje(response, request, token, TWOFA_DUUR)
    # Tweestaps staat voor iedereen aan; er is geen pad dat hem overslaat.
    return {"stap": "twofa"}


def _mislukt(con, g: dict, ip: str, actie: str) -> None:
    n = g["mislukt"] + 1
    blok = nu() + BLOKKADE if n >= MAX_MISLUKT else None
    con.execute("update auth.gebruiker set mislukt = %s, geblokkeerd_tot = coalesce(%s, geblokkeerd_tot)"
                " where id = %s", (0 if blok else n, blok, g["id"]))
    _audit(con, g["id"], actie, ip, pogingen=n, geblokkeerd=bool(blok))


@router.post("/code")
def code(body: Code, request: Request, response: Response, sak_sessie: str | None = Cookie(default=None)):
    ip = _ip(request)
    if not sak_sessie:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    th = _hash_token(sak_sessie)
    with pool().connection() as con:
        s = con.execute("select s.*, g.totp_geheim, g.mislukt, g.geblokkeerd_tot, g.naam, g.email, g.rollen, g.wachtwoord_gewijzigd, g.superadmin"
                        " from auth.sessie s join auth.gebruiker g on g.id = s.gebruiker_id"
                        " where s.token_hash = %s and s.stap = 'twofa' and s.verloopt > now()",
                        (th,)).fetchone()
        if s is None:
            _weiger(con, 401, {"fout": "Log opnieuw in."})
        g = {"id": s["gebruiker_id"], "mislukt": s["mislukt"]}
        if s["geblokkeerd_tot"] and s["geblokkeerd_tot"] > nu():
            _weiger(con, 401, {"fout": "Deze code klopt niet."})
        totp = pyotp.TOTP(s["totp_geheim"]) if s["totp_geheim"] else None
        if totp is None or not totp.verify(body.code.strip(), valid_window=1):
            _mislukt(con, g, ip, "tweestaps.fout")
            _weiger(con, 401, {"fout": "Deze code klopt niet."})
        # Nieuw token na de tweede stap: wie het eerste token heeft
        # afgeluisterd, heeft daarmee niet de volledige sessie.
        con.execute("delete from auth.sessie where token_hash = %s", (th,))
        token = secrets.token_urlsafe(32)
        con.execute("insert into auth.sessie (token_hash, gebruiker_id, stap, verloopt, apparaat, ip)"
                    " values (%s, %s, 'klaar', %s, %s, %s)",
                    (_hash_token(token), s["gebruiker_id"], nu() + SESSIEDUUR, s["apparaat"], ip))
        con.execute("update auth.gebruiker set mislukt = 0, geblokkeerd_tot = null where id = %s",
                    (s["gebruiker_id"],))
        _audit(con, s["gebruiker_id"], "inloggen.gelukt", ip)
    _zet_koekje(response, request, token, SESSIEDUUR)
    return {"gebruiker": gebruiker_publiek(s)}


def huidige_gebruiker(sak_sessie: str | None) -> dict | None:
    if not sak_sessie:
        return None
    with pool().connection() as con:
        r = con.execute("update auth.sessie s set laatst_actief = now()"
                        " from auth.gebruiker g"
                        " where s.token_hash = %s and s.stap = 'klaar' and s.verloopt > now()"
                        "   and g.id = s.gebruiker_id and g.ingetrokken is null"
                        " returning g.id, g.naam, g.email, g.rollen, g.wachtwoord_gewijzigd, g.soort, g.project_id,"
                        "   g.ruimte_id, g.superadmin",
                        (_hash_token(sak_sessie),)).fetchone()
    return r


@router.get("/ik")
def ik(sak_sessie: str | None = Cookie(default=None)):
    g = huidige_gebruiker(sak_sessie)
    # 200 met null, geen 401: "niet ingelogd" is een gewoon antwoord, geen storing.
    return {"gebruiker": gebruiker_publiek(g) if g else None}


@router.post("/uitloggen")
def uitloggen(request: Request, response: Response, sak_sessie: str | None = Cookie(default=None)):
    if sak_sessie:
        with pool().connection() as con:
            r = con.execute("delete from auth.sessie where token_hash = %s returning gebruiker_id",
                            (_hash_token(sak_sessie),)).fetchone()
            if r:
                _audit(con, r["gebruiker_id"], "uitloggen", _ip(request))
    response.delete_cookie(KOEKJE, path="/")
    return {"ok": True}


def _apparaat(ua: str) -> str:
    """"Chrome op macOS" uit een user-agent. Grof, en dat is genoeg: het doel
    is dat iemand een toestel herkent dat niet van hem is."""
    browser = ("Edge" if "Edg/" in ua else "Firefox" if "Firefox/" in ua else
               "Chrome" if "Chrome/" in ua else "Safari" if "Safari/" in ua else "Browser")
    os_ = ("iPhone" if "iPhone" in ua else "iPad" if "iPad" in ua else "Android" if "Android" in ua else
           "macOS" if "Mac OS X" in ua else "Windows" if "Windows" in ua else "Linux" if "Linux" in ua else "")
    return f"{browser} op {os_}" if os_ else browser


@router.get("/sessies")
def sessies(sak_sessie: str | None = Cookie(default=None)):
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    eigen = _hash_token(sak_sessie)
    with pool().connection() as con:
        rijen = con.execute("select token_hash, apparaat, ip, laatst_actief from auth.sessie"
                            " where gebruiker_id = %s and stap = 'klaar' and verloopt > now()"
                            " order by laatst_actief desc", (g["id"],)).fetchall()
    # Het id naar buiten is een stuk van de hash, nooit het token zelf.
    return {"sessies": [{"id": r["token_hash"][:16], "apparaat": _apparaat(r["apparaat"]),
                         "ip": r["ip"], "laatstActief": r["laatst_actief"].isoformat(),
                         "huidig": r["token_hash"] == eigen} for r in rijen]}


@router.delete("/sessies/{sid}")
def sessie_afmelden(sid: str, request: Request, sak_sessie: str | None = Cookie(default=None)):
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    if len(sid) != 16 or not all(c in "0123456789abcdef" for c in sid):
        raise HTTPException(404, {"fout": "onbekende sessie"})
    with pool().connection() as con:
        n = con.execute("delete from auth.sessie where gebruiker_id = %s and left(token_hash, 16) = %s"
                        " and token_hash <> %s", (g["id"], sid, _hash_token(sak_sessie))).rowcount
        if n:
            _audit(con, g["id"], "sessie.afgemeld", _ip(request), sessie=sid)
    return {"ok": bool(n)}
