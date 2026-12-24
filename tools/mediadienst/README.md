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

## Beeld opslaan

Boaz 24-12-2026: alle beelden opslaan, binnen de termijn te downloaden, daarna weg. Zo werkt het:

```
mediadienst ── stuk van 1 minuut (mp4) ──▶ objectopslag (S3, EU)
     │                                        ▲
     └─ "mag dit bewaard?" ─▶ SAK ── ondertekende uploadlink (15 min)
```

- MediaMTX knipt elke bron in stukken van een minuut (`record: true` in `mediamtx.yml`). Na elk stuk vraagt
  `opslaan.sh` aan SAK of het bewaard wordt. Ja: het stuk gaat **rechtstreeks** naar de objectopslag, nooit
  door de SAK-server. Nee (beeld uit, opslaan uit, geen opslag gekoppeld): het stuk wordt gewist.
- Lukt de upload niet (SAK of opslag even weg), dan blijft het stuk op de schijf en probeert `inhalen.sh` het
  elke 10 minuten opnieuw. Na 6 uur ruimt MediaMTX het op (`recordDeleteAfter`). In SAK heet zo'n stuk na een
  uur "opslaan mislukt", in rood: nooit een stil gat.
- De termijn staat per evenement op de pagina Beeld: gewoon beeld en beeld bij een melding
  (allebei standaard 90 dagen, Boaz 24-12; knop "Langer bewaren" per stuk). Elke 10 minuten verwijdert SAK wat over de termijn is,
  ook uit de objectopslag. Downloaden en langer bewaren staan in het logboek.
- Geluid alleen van een bron met "geluid toestaan" (telefoon standaard aan, de rest uit). Bij een bron zonder geluid haalt
  `opslaan.sh` het eruit (ffmpeg, zonder hercodering); zonder ffmpeg wordt zo'n stuk niet bewaard.
- De telefoon zendt H.264: MediaMTX neemt in fMP4 geen VP8 op, en dan stond er alleen geluid in de opname.
- Later AI-vragen over het beeld: de stukken staan als gewone mp4 met bron en tijd, dus dat kan erbovenop.
  Dat is wel een nieuw doel: eerst de DPIA bijwerken.

**Aanmaken (eenmalig, ~10 minuten)**

1. Hetzner Cloud → Object Storage → bucket `sak-beeld`, locatie Falkenstein (fsn1), **privé** (geen publieke toegang).
2. Object Storage → S3-sleutels → een sleutel en geheim maken (alleen deze bucket).
3. Vangnet in de bucket: een lifecycle-regel "verwijder na 366 dagen", voor als SAK ooit niet opruimt.
4. Op Render (dienst `sak`) bij een onderhoudsmoment: `BEELD_S3_ADRES=https://fsn1.your-objectstorage.com`,
   `BEELD_S3_BAK=sak-beeld`, `BEELD_S3_REGIO=fsn1`, `BEELD_S3_SLEUTEL=…`, `BEELD_S3_GEHEIM=…`.

Zonder stap 4 zegt de pagina Beeld "geen objectopslag gekoppeld" en wist de mediadienst elk stuk; live kijken werkt.
`MTX_RECORD=no` in `.env` zet opnemen op de mediadienst helemaal uit.

**Kosten** (Hetzner Object Storage, prijzen december 2026: €6,49 per maand voor 1 TB opslag en 1 TB verkeer naar
buiten, daarboven ongeveer €6,50 per TB per maand). Een stream van 720p is ongeveer 2 Mbit/s = 0,9 GB per uur.

| wat | opslag | per maand |
|---|---|---|
| een evenementweekend, 10 bronnen × 15 uur | ~150 GB | binnen de €6,49 |
| 3 maanden bewaren, ~4 evenementen per maand | ~1,8 TB | ~€12 |
| 6 vaste camera's dag en nacht, 90 dagen | ~11,7 TB | ~€75 |

**AP en DPIA**: de AP houdt voor camerabeeld vier weken aan, tenzij er een incident is; Boaz koos 24-12
drie maanden voor alles als standaard, dus die termijn moet in de DPIA onderbouwd worden. De termijn
is per evenement aan te passen.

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

- Een stuk aan een bepaalde melding koppelen vanuit het scherm (de API kan het al: `meldingId` bij "Langer bewaren").
- Een adapter per bodycammerk en het camerakastje: wachten op merk en type.
