"""Tiktijd: wanneer iemand op de telefoon tikte, los van wanneer het binnenkwam
(audit punt 1, Boaz 10-12-2026: "getikt 23:41, binnen 23:45", met seconden,
omdat we later camerabeelden naast het logboek willen leggen).

In een kelder kan een tik minuten in de wachtrij van de telefoon staan
(wachtrij.ts). De telefoon stuurt bij elke actie twee koppen mee:
  X-Getikt     het moment van de tik, op de klok van de telefoon
  X-Verstuurd  het moment van deze poging, op dezelfde klok

Van de klok van de telefoon gebruiken we alleen het VERSCHIL (hoe lang het
wachtte). De tiktijd is dus servertijd min de wachttijd: een telefoon die vijf
minuten verkeerd staat, geeft toch de goede tiktijd. Wat niet klopt (getikt na
verstuurd, of meer dan een dag oud) wordt genegeerd: dan geldt de
ontvangsttijd, zoals altijd. Geen verzonnen tijd.

De waarde staat in een contextvar, zodat `_log` (meldkamer.py) hem bij elke
logregel kan zetten zonder dat elk eindpunt hem hoeft door te geven.
"""
import contextvars
from datetime import datetime, timedelta, timezone

_getikt: contextvars.ContextVar[datetime | None] = contextvars.ContextVar("getikt", default=None)

MAX_WACHT = timedelta(hours=24)
# Pas vanaf dit verschil is "getikt" iets anders dan "binnen" (netwerk en klok).
DREMPEL = timedelta(seconds=2)


def _tijd(s: str) -> datetime | None:
    try:
        t = datetime.fromisoformat(s.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo is not None else None


def uit_koppen(getikt: str | None, verstuurd: str | None, nu: datetime) -> datetime | None:
    if not getikt:
        return None
    t = _tijd(getikt)
    v = _tijd(verstuurd) if verstuurd else t
    if t is None or v is None or t > v:
        return None
    wacht = v - t
    if wacht > MAX_WACHT:
        return None
    return nu - wacht


def getikt() -> datetime | None:
    """De tiktijd van dit verzoek, of None (geen telefoon, of direct verstuurd)."""
    return _getikt.get()


def wachtte() -> bool:
    t = _getikt.get()
    return t is not None and datetime.now(timezone.utc) - t >= DREMPEL


class TiktijdMiddleware:
    """Puur ASGI, zodat de contextvar zeker tot in het eindpunt komt."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        koppen = dict(scope.get("headers") or [])
        g = koppen.get(b"x-getikt")
        v = koppen.get(b"x-verstuurd")
        waarde = uit_koppen(g.decode("latin-1") if g else None, v.decode("latin-1") if v else None,
                            datetime.now(timezone.utc))
        token = _getikt.set(waarde)
        try:
            await self.app(scope, receive, send)
        finally:
            _getikt.reset(token)
