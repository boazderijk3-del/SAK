"""Downloadpagina /app voor de Android-app (docs/android.md)."""
from fastapi.testclient import TestClient


def test_downloadpagina_zonder_inloggen_met_apk_en_eerlijke_waarschuwing(app_schoon, monkeypatch):
    c = TestClient(app_schoon)
    r = c.get("/app")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    t = r.text
    assert 'href="https://github.com/boazderijk3-del/SAK/releases/download/android/sak.apk"' in t
    # Regel 2: wat de app nog niet kan, staat erbij (geen push zonder FCM).
    assert "nog geen pushmeldingen" in t
    assert "/sak/mobiel" in t and "http://testserver/app" in t

    monkeypatch.setenv("SAK_APK_URL", "https://voorbeeld.nl/a.apk?x=1&y=2")
    assert 'href="https://voorbeeld.nl/a.apk?x=1&amp;y=2"' in c.get("/app").text


def test_qr_naar_de_downloadpagina_is_een_los_bruikbaar_svg(app_schoon):
    r = TestClient(app_schoon).get("/app/qr.svg")
    assert r.status_code == 200 and r.headers["content-type"] == "image/svg+xml"
    assert 'xmlns="http://www.w3.org/2000/svg"' in r.text


def test_app_is_geen_opdrachtgevernaam(app_schoon):
    from sak_api.klanten import GERESERVEERD
    assert "app" in GERESERVEERD


def test_artikelen_is_geen_opdrachtgevernaam():
    # /artikelen/<slug> zijn de artikelen van de voorpagina; een opdrachtgever
    # met de slug "artikelen" zou ze als meldpagina opeten (twee delen in de URL).
    from sak_api.klanten import GERESERVEERD
    assert "artikelen" in GERESERVEERD
