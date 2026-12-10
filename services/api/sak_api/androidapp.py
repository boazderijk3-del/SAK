"""Downloadpagina voor de Android-app (10-12-2026, docs/android.md).

/app is een losse, kleine pagina zonder inloggen: een beveiliger opent hem
op zijn telefoon (via de QR in Beheer of van een collega) en installeert de
APK. De APK zelf staat niet op deze server: GitHub bouwt hem en zet hem op
een vaste plek (release "android"). Zo groeit de container niet en raakt een
nieuwe bouw de live server niet.

Eerlijk over wat de app nog niet kan (CLAUDE.md regel 2): zonder FCM geen
pushmeldingen in de app. Dat staat op de pagina, met Chrome als alternatief.
"""
from __future__ import annotations

import html
import io
import os

import segno
from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, Response

router = APIRouter()

STANDAARD_APK = "https://github.com/boazderijk3-del/SAK/releases/download/android/sak.apk"


def apk_adres() -> str:
    """Waar de nieuwste APK staat. Overschrijfbaar met SAK_APK_URL."""
    return os.environ.get("SAK_APK_URL") or STANDAARD_APK


def _basis(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}"


@router.get("/app/qr.svg")
def app_qr(request: Request):
    buf = io.BytesIO()
    # Los bestand: MET xmlns, anders tekent een <img> het niet (CLAUDE.md).
    segno.make(f"{_basis(request)}/app", error="m").save(
        buf, kind="svg", scale=8, border=2, xmldecl=False, dark="#000", light="#fff")
    return Response(buf.getvalue(), media_type="image/svg+xml",
                    headers={"Cache-Control": "public, max-age=3600"})


@router.get("/app", response_class=HTMLResponse)
def app_pagina(request: Request):
    pagina = _PAGINA.replace("{{APK}}", html.escape(apk_adres(), quote=True)) \
                    .replace("{{ADRES}}", html.escape(f"{_basis(request)}/app"))
    return HTMLResponse(pagina, headers={"Cache-Control": "no-cache"})


_PAGINA = """<!DOCTYPE html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SAK op je telefoon</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#0a0c0e;color:#e6e9ec;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:520px;margin:0 auto;padding:28px 20px 40px;display:flex;flex-direction:column;gap:18px}
  h1{font-size:26px;line-height:1.2;margin:0}
  h2{font-size:18px;margin:0 0 6px}
  p{margin:0}
  .kaart{border:1px solid #2c343c;border-radius:12px;padding:16px;background:#111519;display:flex;flex-direction:column;gap:10px}
  .knop{display:block;text-align:center;text-decoration:none;font-weight:700;font-size:18px;padding:16px;border-radius:8px;background:#e6e9ec;color:#0a0c0e}
  .knop.tweede{background:transparent;color:#e6e9ec;border:1px solid #2c343c;font-size:16px;padding:12px}
  ol{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:6px}
  .let{border-color:#f2b33d;background:rgba(242,179,61,.08)}
  .klein{font-size:13px;color:#8a949e}
  .qr{width:180px;height:180px;background:#fff;border-radius:8px;align-self:center}
  .verborgen{display:none}
  code{font:600 13px ui-monospace,monospace;word-break:break-all;color:#c3cad1}
</style>
</head>
<body>
<main>
  <h1>SAK op je telefoon</h1>

  <section class="kaart" id="android" aria-label="Android">
    <h2>Android</h2>
    <a class="knop" href="{{APK}}" data-apk>Download de app</a>
    <ol>
      <li>Tik op <strong>Download de app</strong> en open het bestand <code>sak.apk</code>.</li>
      <li>Vraagt je telefoon om <strong>installeren uit onbekende bron</strong> toe te staan: zet dat aan voor je browser en ga terug.</li>
      <li>Tik op <strong>Installeren</strong> en daarna op <strong>Openen</strong>.</li>
      <li>Meld je aan zoals altijd: dienstcode en pincode, of de QR bij de ingang.</li>
    </ol>
    <p class="klein">Zegt je telefoon dat de app niet over een eerdere versie heen kan? Verwijder de oude SAK-app eerst. Je gegevens staan op de server, niet in de app.</p>
  </section>

  <section class="kaart let" aria-label="Let op">
    <h2>Let op: meldingen</h2>
    <p>In de app komen nog geen pushmeldingen binnen. Krijg je op de dienst een opdracht met je scherm uit, dan hoor je die alleen via Chrome. Gebruik op de dienst daarom Chrome met <strong>Meldingen aanzetten</strong>, tot de meldkamer zegt dat de app dat ook kan.</p>
    <a class="knop tweede" href="/sak/mobiel">Open SAK in de browser</a>
  </section>

  <section class="kaart" id="iphone" aria-label="iPhone">
    <h2>iPhone</h2>
    <p>Er is (nog) geen iPhone-app. Open SAK in <strong>Safari</strong>, tik op <strong>Deel</strong> en kies <strong>Zet op beginscherm</strong>. Open SAK daarna vanaf het beginscherm en zet daar meldingen aan.</p>
    <a class="knop tweede" href="/sak/mobiel">Open SAK in Safari</a>
  </section>

  <section class="kaart" aria-label="Doorgeven">
    <h2>Doorgeven aan een collega</h2>
    <img class="qr" src="/app/qr.svg" alt="QR-code naar deze pagina">
    <p class="klein" style="text-align:center"><code>{{ADRES}}</code></p>
  </section>
</main>
<script>
  // Toon het eigen toestel bovenaan; de rest blijft staan.
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    var m = document.querySelector('main'), i = document.getElementById('iphone');
    m.insertBefore(i, m.children[1]);
  }
</script>
</body>
</html>
"""
