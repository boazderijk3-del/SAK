"""De API, en in productie ook de webapp zelf.

Eén dienst die zowel /api als de gebouwde frontend serveert: één adres, dus
geen CORS en het sessiekoekje kan `SameSite=Strict`. Splitsen kan later.
"""
import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import klaarzetten, getikt, media, havens, contact, kaart, dienst, onveilig, verslag, anonimiseren, auth, klant, oefening, berichten, dashboard, gevonden, hulp, db, incidenten, opdrachtgevers, rapport, sancties, klanten, materiaal, meldkamer, opdrachten, personeelsbeheer, publiek, push, shift, telling, gesprek, whatsapp, androidapp, verdieping, standaardtaken, teamleider, sleutels, whatsapp_taken, ai_beheer, ai_leren, ai_testset, ai_voorstel, roepnamen, ruimte, porto, beeld, beeld_ai, beeld_bolo, camera_kastje, telefoon


@asynccontextmanager
async def levensduur(app: FastAPI):
    gedraaid = db.migreer()
    if gedraaid:
        print("migraties gedraaid:", ", ".join(gedraaid), flush=True)
    print("klanten:", ", ".join(klanten.synchroniseer()) or "geen", flush=True)
    # Publieke meldingen van vóór de soort-indeling krijgen alsnog hun soort (soorten.py).
    with db.pool().connection() as con:
        from . import soorten
        if n := soorten.vul_aan(con):
            print("soort aangevuld bij", n, "publieke meldingen", flush=True)
    # Doorzetten naar de teamleider na de termijn: de server bepaalt het (08-…).
    stop = asyncio.Event()
    lus = asyncio.create_task(opdrachten.doorzet_lus(stop))
    # Bewaartermijnen: dagelijks anonimiseren (11-…).
    anon = asyncio.create_task(anonimiseren.lus(stop))
    # Generale repetitie: oefenmeldingen op hun tijd.
    oefen = asyncio.create_task(oefening.lus(stop))
    # De melder vanzelf op de hoogte (melder.py) en WhatsApp versturen.
    from . import whatsapp
    melder = asyncio.create_task(whatsapp.lus(stop))
    # Herhalende standaardtaken terug in de lijst (standaardtaken.py).
    herhaal = asyncio.create_task(standaardtaken.lus(stop))
    # AI-voorstellen bij WhatsApp-gesprekken, alleen waar het evenement ze aan heeft (ai_voorstel.py).
    voorstel = asyncio.create_task(ai_voorstel.lus(stop))
    # Portoverkeer uitschrijven, alleen wat binnenkwam bij een evenement dat het aan heeft (porto.py).
    porto_lus = asyncio.create_task(porto.lus(stop))
    # Camerabeeld: elke 10 s nakijken wat er live is bij de mediadienst (beeld.py); niets als die niet is ingesteld.
    beeld_lus = asyncio.create_task(beeld.lus(stop))
    # Zoeken met AI in opgeslagen beeld: alleen wat de meldkamer vroeg (beeld_ai.py).
    beeld_ai_lus = asyncio.create_task(beeld_ai.lus(stop))
    # BOLO op live beeld: alleen zolang er een loopt (beeld_bolo.py).
    beeld_bolo_lus = asyncio.create_task(beeld_bolo.lus(stop))
    # De telefoonlijn live uitschrijven, met dezelfde herkenner (telefoon.py).
    telefoon_lus = asyncio.create_task(telefoon.lus(stop))
    yield
    stop.set()
    await lus
    await anon
    await oefen
    await melder
    await herhaal
    await voorstel
    await porto_lus
    await beeld_lus
    await beeld_ai_lus
    await beeld_bolo_lus
    await telefoon_lus
    db.sluit()


app = FastAPI(title="SAK API", lifespan=levensduur, docs_url="/api/docs", openapi_url="/api/openapi.json")
# Tiktijd van de telefoon (X-Getikt, X-Verstuurd): zie getikt.py.
app.add_middleware(getikt.TiktijdMiddleware)
app.include_router(auth.router)
app.include_router(media.router)
app.include_router(publiek.router)
app.include_router(meldkamer.router)
app.include_router(opdrachten.router)
app.include_router(dashboard.router)
app.include_router(personeelsbeheer.router)
app.include_router(roepnamen.router)
app.include_router(porto.router)
app.include_router(beeld.router)
app.include_router(beeld_ai.router)
app.include_router(beeld_bolo.router)
app.include_router(camera_kastje.router)
app.include_router(telefoon.router)
app.include_router(klaarzetten.router)
app.include_router(materiaal.router)
app.include_router(berichten.router)
app.include_router(hulp.router)
app.include_router(rapport.router)
app.include_router(incidenten.router)
app.include_router(gevonden.router)
app.include_router(sancties.router)
app.include_router(opdrachtgevers.router)
app.include_router(klant.router)
app.include_router(oefening.router)
app.include_router(verslag.router)
app.include_router(dienst.router)
app.include_router(onveilig.router)
app.include_router(push.router)
app.include_router(telling.router)
app.include_router(shift.router)
app.include_router(gesprek.router)
app.include_router(whatsapp.router)
app.include_router(whatsapp_taken.router)
app.include_router(havens.router)
app.include_router(kaart.router)
app.include_router(contact.router)
app.include_router(androidapp.router)
app.include_router(standaardtaken.router)
app.include_router(teamleider.router)
app.include_router(verdieping.router)
app.include_router(ai_beheer.router)
app.include_router(ai_leren.router)
app.include_router(ai_testset.router)
app.include_router(ai_voorstel.router)   # vóór sleutels: /systeem/ai/... is geen sleutelnaam
app.include_router(sleutels.router)
app.include_router(ruimte.router)


@app.get("/api/gezond")
def gezond():
    # Raakt de database echt. Een gezondheidscheck die alleen "ik leef" zegt,
    # is groen terwijl elke pagina een fout geeft.
    with db.pool().connection() as con:
        con.execute("select 1")
    return {"ok": True}


@app.get("/api/versie")
def versie():
    """Welke bundel de webapp nu is. Een telefoon die nog de vorige draait,
    ziet zo dat er een nieuwe staat (versie.tsx)."""
    return {"bundel": _bundel()}


def _bundel() -> str | None:
    if STATISCH is None or not (STATISCH / "index.html").is_file():
        return None
    m = re.search(r'src="/assets/([^"]+\.js)"', (STATISCH / "index.html").read_text())
    return m.group(1) if m else None


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
def onbekend(rest: str):
    return JSONResponse({"fout": "onbekend adres"}, status_code=404)


def _map(env: str) -> Path | None:
    v = os.environ.get(env)
    return Path(v) if v and Path(v).is_dir() else None


STATISCH = _map("STATIC_DIR")       # Suite (inloggen, meldkamer, ...)
PUBLIEK = _map("PUBLIEK_DIR")       # publieke meldpagina, een eigen, kleine bundel

# Paden van de suite zelf. Een opdrachtgever met zo'n slug zou de suite
# overschaduwen; ssot.opdrachtgever.slug mag ze dus niet zijn (zie beheer.py).
GERESERVEERD = klanten.GERESERVEERD

if PUBLIEK:
    app.mount("/publiek-assets", StaticFiles(directory=PUBLIEK / "publiek-assets"), name="publiek-assets")

if STATISCH:
    app.mount("/assets", StaticFiles(directory=STATISCH / "assets"), name="assets")

    @app.get("/{pad:path}")
    def spa(pad: str):
        delen = [d for d in pad.split("/") if d]
        # /{opdrachtgever}/{project} is de publieke meldpagina (09-…, Regels).
        if PUBLIEK and len(delen) == 2 and delen[0] not in GERESERVEERD and publiek.project_bestaat(*delen):
            return FileResponse(PUBLIEK / "index.html", headers={"Cache-Control": "no-cache"})
        # Elk scherm heeft een URL (architectuur.md §5). Een herlaad op
        # /sak/meldkamer moet de app geven, geen 404.
        bestand = (STATISCH / pad).resolve()
        if pad and bestand.is_file() and STATISCH.resolve() in bestand.parents:
            return FileResponse(bestand)
        return FileResponse(STATISCH / "index.html", headers={"Cache-Control": "no-cache"})
