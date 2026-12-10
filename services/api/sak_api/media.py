"""Het origineel van een foto (audit 12, Boaz 10-12-2026).

De app verkleint een foto tot 1600 px voor het scherm. Daarmee gaan de EXIF en
de oorspronkelijke vingerafdruk verloren. Daarom stuurt de app eerst het
origineel hierheen, onveranderd; de verkleinde kopie wijst er daarna naar
(zie `opslag.origineel_uit`). Lukt het origineel niet (geen bereik, te groot),
dan gaat de foto zonder; de herkomst zegt dan eerlijk "origineel niet bewaard".
"""
from datetime import datetime, timezone

from fastapi import APIRouter, Cookie, Header, HTTPException, Request

from . import opslag
from .auth import huidige_gebruiker
from .db import pool
from .meldkamer import sak_rol

router = APIRouter()


@router.post("/api/media/origineel")
async def origineel(request: Request, sak_sessie: str | None = Cookie(default=None),
                    x_bestandstijd: str | None = Header(default=None)):
    g = huidige_gebruiker(sak_sessie)
    if not g:
        raise HTTPException(401, {"fout": "Log opnieuw in."})
    if sak_rol(g) in (None, "klant"):
        raise HTTPException(403, {"fout": "Alleen voor de beveiliging."})
    data = await request.body()
    bestandstijd = None
    if x_bestandstijd:
        try:
            bestandstijd = datetime.fromisoformat(x_bestandstijd.replace("Z", "+00:00"))
            if bestandstijd.tzinfo is None or bestandstijd > datetime.now(timezone.utc):
                bestandstijd = None
        except ValueError:
            pass
    with pool().connection() as con:
        try:
            return opslag.bewaar_origineel(con, data, g["id"], bestandstijd)
        except ValueError as e:
            raise HTTPException(422, {"fout": "Het origineel kon niet worden bewaard (jpeg, png, webp of heic, tot 15 MB).",
                                      "reden": str(e)})
