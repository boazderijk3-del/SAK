"""Contactformulier van de publieke website (voorstel 09-12-2026).

De website is een losse statische site op een ander adres; daarom mag dit ene
adres van buiten worden aangeroepen (zonder koekje). De beheerder leest de
berichten in SAK. Geen mailservice: geen extra kosten of accounts.
"""
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .db import pool
from .meldkamer import sak_gebruiker
from .publiek import _afzender, _te_vaak

router = APIRouter()

ROLLEN = ("", "Ondernemer", "Buurt- of burgerwacht", "Beveiliger", "Gemeente of instantie", "Anders")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
BUITEN = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}


class Bericht(BaseModel):
    naam: str = Field(max_length=100)
    organisatie: str = Field(default="", max_length=100)
    rol: str = Field(default="", max_length=40)
    email: str = Field(max_length=200)
    telefoon: str = Field(default="", max_length=30)
    bericht: str = Field(max_length=2000)


@router.options("/api/contact")
def contact_voorvraag():
    return Response(status_code=204, headers=BUITEN)


@router.post("/api/contact")
def contact(b: Bericht, request: Request, response: Response):
    response.headers.update(BUITEN)
    mist = [w for w, ok in (("je naam", b.naam.strip()), ("je e-mailadres", EMAIL.match(b.email.strip())),
                            ("je bericht", b.bericht.strip())) if not ok]
    if mist:
        raise HTTPException(422, {"fout": "Vul nog in: " + ", ".join(mist) + "."}, headers=BUITEN)
    if b.rol not in ROLLEN:
        raise HTTPException(422, {"fout": "Kies wie je bent."}, headers=BUITEN)
    # Dezelfde rem als de meldpagina, met een eigen sleutel: formulier en
    # melden tellen niet tegen elkaar.
    if _te_vaak("contact:" + _afzender(request)):
        raise HTTPException(429, {"fout": "Je hebt net al een paar berichten gestuurd. Probeer het later opnieuw."},
                            headers=BUITEN)
    with pool().connection() as con:
        con.execute("insert into sak.contactbericht (naam, organisatie, rol, email, telefoon, bericht)"
                    " values (%s, %s, %s, %s, %s, %s)",
                    (b.naam.strip(), b.organisatie.strip(), b.rol, b.email.strip(), b.telefoon.strip(), b.bericht.strip()))
    return {"ok": True}


def _beheerder(g: dict = Depends(sak_gebruiker)) -> dict:
    if g["sakRol"] != "beheerder":
        raise HTTPException(403, {"fout": "Alleen de beheerder leest contactberichten."})
    return g


@router.get("/api/sak/contact")
def berichten(g: dict = Depends(_beheerder)):
    with pool().connection() as con:
        rijen = con.execute("select * from sak.contactbericht order by tijd desc limit 500").fetchall()
    return {"berichten": [{**{k: r[k] for k in ("naam", "organisatie", "rol", "email", "telefoon", "bericht", "gelezen")},
                           "id": str(r["id"]), "tijd": r["tijd"].isoformat()} for r in rijen]}


@router.post("/api/sak/contact/{bid}/gelezen")
def gelezen(bid: uuid.UUID, g: dict = Depends(_beheerder)):
    with pool().connection() as con:
        r = con.execute("update sak.contactbericht set gelezen = coalesce(gelezen,"
                        " jsonb_build_object('id', %s::text, 'naam', %s::text, 'tijd', now())) where id = %s returning id",
                        (str(g["id"]), g["naam"], bid)).fetchone()
    if r is None:
        raise HTTPException(404, {"fout": "Dit bericht bestaat niet."})
    return {"ok": True}
