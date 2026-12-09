"""Pushmeldingen op de telefoon (pilot, 09-12-2026).

Zonder push hoort een beveiliger een nieuwe opdracht alleen als de app open
staat. Op een feest zit de telefoon in de zak. Web Push (VAPID) werkt op
Android in Chrome, en op de iPhone vanaf iOS 16.4 als de app op het
beginscherm staat. Zie docs/native.md: de echte garantie op een vergrendeld
toestel blijft de native schil; dit is wat een webapp nu kan.

Wat erin gaat is zo kort mogelijk (titel van de opdracht, begin van een
bericht) en gaat versleuteld via de pushdienst van Google of Apple; die kan het
niet lezen. Geen namen van melders, geen telefoonnummers.

Versturen gebeurt in een eigen draad, zodat een trage pushdienst nooit een
klik in de meldkamer ophoudt. Een abonnement dat de pushdienst niet meer kent
(404/410) wordt weggegooid. Een ingetrokken account krijgt niets.
"""
import base64
import json
import os
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .db import pool
from .opdrachten import personeel_gebruiker

router = APIRouter()
_draden = ThreadPoolExecutor(max_workers=4, thread_name_prefix="push")
_sleutels: dict | None = None


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def sleutels() -> dict:
    """VAPID-sleutelpaar: uit de omgeving (VAPID_PRIVATE als PEM), anders één
    keer gemaakt en bewaard in de database, zodat abonnementen een herstart
    overleven."""
    global _sleutels
    if _sleutels:
        return _sleutels
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    from py_vapid import Vapid02
    pem = os.environ.get("VAPID_PRIVATE")
    if not pem:
        with pool().connection() as con:
            r = con.execute("select waarde from sak.serversleutel where sleutel = 'vapid_private'").fetchone()
            if r:
                pem = r["waarde"]
            else:
                v = Vapid02()
                v.generate_keys()
                pem = v.private_pem().decode()
                con.execute("insert into sak.serversleutel (sleutel, waarde) values ('vapid_private', %s)"
                            " on conflict (sleutel) do nothing", (pem,))
                pem = con.execute("select waarde from sak.serversleutel where sleutel = 'vapid_private'").fetchone()["waarde"]
    v = Vapid02.from_pem(pem.encode())
    publiek = v.public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    _sleutels = {"vapid": v, "publiek": _b64(publiek)}
    return _sleutels


def _echt_versturen(abo: dict, data: dict, ttl: int) -> int | None:
    """Geeft de HTTP-status terug (201 = afgeleverd bij de pushdienst)."""
    from pywebpush import WebPushException, webpush
    try:
        r = webpush({"endpoint": abo["endpoint"], "keys": {"p256dh": abo["p256dh"], "auth": abo["auth"]}},
                    json.dumps(data), vapid_private_key=sleutels()["vapid"],
                    vapid_claims={"sub": os.environ.get("VAPID_SUB", "https://sak-4oh2.onrender.com")},
                    ttl=ttl, headers={"Urgency": "high"}, timeout=10)
        return r.status_code
    except WebPushException as e:
        return e.response.status_code if e.response is not None else None


# Tests vervangen dit door een opnemer; in productie gaat het naar de pushdienst.
verzender = _echt_versturen


def _bezorg(ontvangers: list[str], data: dict, ttl: int) -> None:
    try:
        with pool().connection() as con:
            abos = con.execute(
                "select a.endpoint, a.p256dh, a.auth from sak.push_abonnement a join auth.gebruiker g on g.id = a.gebruiker_id"
                " where a.gebruiker_id = any(%s::uuid[]) and g.ingetrokken is null", (ontvangers,)).fetchall()
        for a in abos:
            status = verzender(a, data, ttl)
            with pool().connection() as con:
                if status in (404, 410):
                    con.execute("delete from sak.push_abonnement where endpoint = %s", (a["endpoint"],))
                elif status and 200 <= status < 300:
                    con.execute("update sak.push_abonnement set laatst_ok = now(), laatste_fout = null where endpoint = %s",
                                (a["endpoint"],))
                else:
                    con.execute("update sak.push_abonnement set laatste_fout = %s where endpoint = %s",
                                (f"{status}", a["endpoint"]))
    except Exception as e:  # noqa: BLE001 — push mag nooit iets anders laten vallen
        print("push mislukt:", repr(e), flush=True)


def stuur(ontvangers, titel: str, tekst: str = "", tag: str = "", soort: str = "opdracht", ttl: int = 300) -> None:
    """Op de achtergrond naar elk toestel van deze mensen. Nooit blokkerend."""
    ids = [str(x) for x in dict.fromkeys(ontvangers) if x]
    if not ids:
        return
    data = {"titel": titel[:80], "tekst": tekst[:140], "tag": tag or str(uuid.uuid4()), "soort": soort,
            "url": "/sak/mobiel"}
    f = _draden.submit(_bezorg, ids, data, ttl)
    _lopend.add(f)
    f.add_done_callback(_lopend.discard)


_lopend: set = set()


def wacht() -> None:
    """Voor tests: wacht tot alles wat nu in de rij staat verstuurd is."""
    for f in list(_lopend):
        f.result(timeout=15)


# ---------------------------------------------------------------- de telefoon meldt zich aan

@router.get("/api/mobiel/push/sleutel")
def sleutel(g: dict = Depends(personeel_gebruiker)):
    return {"sleutel": sleutels()["publiek"]}


class Abonnement(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1000)
    p256dh: str = Field(min_length=10, max_length=200)
    auth: str = Field(min_length=4, max_length=100)


@router.post("/api/mobiel/push")
def aanmelden(body: Abonnement, g: dict = Depends(personeel_gebruiker)):
    if not body.endpoint.startswith("https://"):
        raise HTTPException(422, {"fout": "Dit is geen geldig pushadres."})
    with pool().connection() as con:
        con.execute(
            "insert into sak.push_abonnement (endpoint, gebruiker_id, p256dh, auth) values (%s, %s, %s, %s)"
            " on conflict (endpoint) do update set gebruiker_id = excluded.gebruiker_id, p256dh = excluded.p256dh,"
            " auth = excluded.auth, gemaakt = now(), laatste_fout = null",
            (body.endpoint, g["id"], body.p256dh, body.auth))
        n = con.execute("select count(*) as n from sak.push_abonnement where gebruiker_id = %s", (g["id"],)).fetchone()["n"]
    return {"aan": True, "toestellen": n}


class Afmelden(BaseModel):
    endpoint: str = Field(max_length=1000)


@router.post("/api/mobiel/push/uit")
def afmelden(body: Afmelden, g: dict = Depends(personeel_gebruiker)):
    with pool().connection() as con:
        con.execute("delete from sak.push_abonnement where endpoint = %s and gebruiker_id = %s", (body.endpoint, g["id"]))
    return {"aan": False}


@router.post("/api/mobiel/push/proef")
def proef(g: dict = Depends(personeel_gebruiker)):
    """Een proefmelding naar je eigen toestel(len): werkt het, ook met scherm uit?"""
    stuur([g["id"]], "Proefmelding SAK", "Zo komt een nieuwe opdracht binnen.", tag="proef", soort="proef", ttl=60)
    return {"verstuurd": True}
