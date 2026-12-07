"""De API, en in productie ook de webapp zelf.

Eén dienst die zowel /api als de gebouwde frontend serveert: één adres, dus
geen CORS en het sessiekoekje kan `SameSite=Strict`. Splitsen kan later.
"""
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import auth, db


@asynccontextmanager
async def levensduur(app: FastAPI):
    gedraaid = db.migreer()
    if gedraaid:
        print("migraties gedraaid:", ", ".join(gedraaid), flush=True)
    yield
    db.sluit()


app = FastAPI(title="SAK API", lifespan=levensduur, docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(auth.router)


@app.get("/api/gezond")
def gezond():
    # Raakt de database echt. Een gezondheidscheck die alleen "ik leef" zegt,
    # is groen terwijl elke pagina een fout geeft.
    with db.pool().connection() as con:
        con.execute("select 1")
    return {"ok": True}


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
def onbekend(rest: str):
    return JSONResponse({"fout": "onbekend adres"}, status_code=404)


STATISCH = Path(os.environ.get("STATIC_DIR", "")) if os.environ.get("STATIC_DIR") else None

if STATISCH and STATISCH.is_dir():
    app.mount("/assets", StaticFiles(directory=STATISCH / "assets"), name="assets")

    @app.get("/{pad:path}")
    def spa(pad: str):
        # Elk scherm heeft een URL (architectuur.md §5). Een herlaad op
        # /sak/meldkamer moet de app geven, geen 404.
        bestand = (STATISCH / pad).resolve()
        if pad and bestand.is_file() and STATISCH.resolve() in bestand.parents:
            return FileResponse(bestand)
        return FileResponse(STATISCH / "index.html", headers={"Cache-Control": "no-cache"})
