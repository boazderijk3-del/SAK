# Mediadienst voor camerabeeld en bodycams

Fase 1 van "Camera's en bodycams in de meldkamer" (voorstel 24-12-2026, `services/api/sak_api/beeld.py`).

Het beeld loopt **nooit** door de SAK-server op Render (512 MB, de meldkamer draait erop). Deze mediadienst
(MediaMTX, open source) draait op een eigen kleine server en neemt het beeld aan. SAK beslist wie zendt
en wie kijkt: bij elke verbinding vraagt de mediadienst het aan `POST /api/beeld/toegang`.

```
camera / bodycam / telefoon ──zenden──▶ mediadienst ──WebRTC──▶ browser van de meldkamer
                                          │   ▲
                         seintje "live"   │   │  "mag deze sleutel dit?"
                                          ▼   │
                                        SAK (Render)
```

## Wat Boaz moet aanmaken (eenmalig, ~20 minuten)

1. **Server**: bij Hetzner Cloud een CX23 (2 vCPU, 4 GB, ~€6 per maand inclusief IPv4, 20 TB verkeer),
   locatie Falkenstein of Neurenberg, image Ubuntu 24.04, met Docker ("Apps" → Docker CE).
   Noteer het publieke IPv4-adres.
2. **Firewall** (Hetzner → Firewalls) inkomend open: TCP 22 (ssh), TCP 80 en 443 (https, certificaat),
   UDP 8189 en TCP 8189 (WebRTC-beeld), TCP 8554 (RTSP), UDP 8890 (SRT), TCP 1935 (RTMP).
   Dicht laten: 9997 (API, alleen via https/Caddy) en 8889 (alleen via Caddy).
3. **DNS** bij TransIP: een A-record `beeld` → het IPv4-adres, dus `beeld.securityassistancekit.nl`.
4. **Geheim**: maak er een met `openssl rand -hex 32`. Hetzelfde geheim komt op twee plekken.
5. **Op de server**: deze map erop zetten (git clone of scp), `cp .env.voorbeeld .env`, de vier waarden invullen,
   en `docker compose up -d --build`. Caddy haalt zelf het certificaat.
6. **Op Render** (dienst `sak`, Environment) bij een onderhoudsmoment:
   `BEELD_ADRES=https://beeld.securityassistancekit.nl` en `BEELD_SLEUTEL=<het geheim>`. Opslaan herstart de server.

Zonder stap 6 merkt SAK er niets van: de pagina Beeld zegt dan "nog geen mediadienst gekoppeld" en de rest
werkt gewoon. Beeld staat per evenement **uit** tot de meldkamer het op de pagina Beeld aanzet.

## Testen

1. Meldkamer → **Beeld** → camerabeeld aan → een bron "Telefoon" toevoegen.
2. Open de link "Telefoon als camera" op een telefoon en druk **Start camera**.
3. In de meldkamer verschijnt een gouden regel "Telefoon … live"; klik **Bekijk**.
4. Zet de telefoon op slot of druk **Stoppen**: de tegel zegt "Geen beeld".
5. Stop de mediadienst (`docker compose stop mediamtx`): binnen ~10 s staat er rood "Beeld kwijt".

Automatisch: `apps/suite/e2e-api/beeld.spec.ts` doet dit met een echte MediaMTX op localhost
(`MEDIAMTX=/pad/naar/mediamtx`, en `ffmpeg` op het pad). Zonder MEDIAMTX test hij alleen de standen zonder beeld.

## Een vaste camera of een bodycam aansluiten

Een bron toevoegen geeft één keer een sleutel en de adressen:

| manier | wanneer | versleuteld |
|---|---|---|
| WHIP (`https://…/<pad>/whip`) | telefoon, browser, ffmpeg 8+, OBS | ja (https + WebRTC) |
| RTSP (`rtsp://sak:<sleutel>@…:8554/<pad>`) | vaste camera, kastje op het eigen netwerk | **nee** |
| SRT / RTMP | bodycams en encoders die dat kunnen | **nee** in fase 1 |

RTSP, SRT en RTMP zijn in fase 1 onversleuteld: niet open over 4G of internet gebruiken. Voor vaste camera's
komt een kastje op locatie (zoals `tools/porto-kastje`) dat de camera's op het lokale netwerk ophaalt en via
WHIP doorstuurt. Welke bodycam welk protocol kan, hangt af van het merk: zie de vragen aan de leverancier in
het voorstel.

## Wat bewust niet in fase 1 zit

- Opnemen: SAK bewaart geen beeld (`record: false`). De bodycam neemt zelf op.
- Geluid: de telefoon-zender stuurt het niet, de meldkamer speelt het niet af.
- Een fragment aan een melding hangen (komt achter de opslaginterface, besluit #4 staat OPEN).
- Een adapter per bodycammerk en het camerakastje: wachten op merk en type.
