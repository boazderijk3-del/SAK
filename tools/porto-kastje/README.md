# Porto-kastje

Een laptop of Raspberry Pi in de meldkamer die het portoverkeer naar SAK stuurt.
Hij luistert naar één porto (of het basisstation), knipt elke uitzending los en
stuurt hem naar SAK. SAK schrijft hem uit en zet hem in de live log
(Meldkamer > Portoverkeer). Alleen Python 3.10 of nieuwer, geen extra pakketten.

## 1. Aansluiten

**Kenwood (analoog), luisterporto.** De 2,5 mm-plug van de K-aansluiting is de
luidsprekeruitgang. Gebruik een kabel van 2,5 mm naar 3,5 mm en steek hem in de
**lijningang (blauw)** of de **microfooningang** van een USB-geluidskaartje
(~€10). De 3,5 mm-plug (microfoon/PTT) gebruik je niet: het kastje zendt nooit.
Zet het volume van de porto op ongeveer de helft en laat het daar staan.

**Basisstation (Motorola).** Veel basisstations hebben achterop een
accessoire-aansluiting met *RX audio* (ontvangen geluid, vast niveau). Die
gaat naar de lijningang. Welke pinnen dat zijn hangt af van het type: stuur het
typenummer, dan zoeken we het uit. Zit er alleen een luidspreker op, dan werkt
de luidsprekeruitgang ook, net als bij de luisterporto.

Tip: zet bij een luidsprekeruitgang een kleine verzwakker of een geluidskaartje
met lijningang ertussen; te hard geluid vervormt en wordt slechter verstaan.

## 2. Kastje aanmaken in SAK

Meldkamer > Portoverkeer > *Kastje toevoegen*. Je krijgt één keer een sleutel
(`porto_…`). Zet daar ook *Opnemen voor dit evenement* aan; zolang dat uit
staat, bewaart SAK niets.

## 2b. Eerst de keten proberen, zonder porto

Neem met je telefoon een zin op ("Unit 3 voor meldkamer, ruzie bij de
garderobe") en stuur die als proef:

```bash
python3 kastje.py --server https://securityassistancekit.nl --sleutel porto_... --kanaal 1 --proef zin.m4a
```

Hij zegt wat SAK ervan vond: *Aangekomen* (de tekst staat binnen een paar
seconden in Portoverkeer, en de AI kan er een melding van voorstellen), of
waarom niet (opnemen staat uit, sleutel onbekend). Een m4a of mp3 vraagt
ffmpeg; een WAV van 16 kHz mono kan ook zonder.

## mp3 of WAV

Staat **ffmpeg** op de machine (`brew install ffmpeg`, `sudo apt install
ffmpeg`), dan stuurt het kastje elke uitzending als mp3 van 32 kbit/s: ~14 MB
per uur spreektijd. Zonder ffmpeg wordt het WAV: ~115 MB per uur. Installeer
hem dus: de audio staat in de database van SAK, naast de rest van de
meldkamer. SAK heeft een vangnet (standaard 250 MB audio, `PORTO_AUDIO_MAX_MB`):
daarboven wordt nog uitgeschreven, maar bewaart SAK de audio van nieuwe
uitzendingen niet meer. Portoverkeer toont hoeveel er staat.
`--formaat wav` of `--formaat mp3` dwingt een keuze af.

## 3. Geluid meten en de drempel kiezen

Laat iemand over de porto praten en kijk naar de balkjes:

```bash
# Linux / Raspberry Pi (zoek de kaart met: arecord -l)
arecord -D plughw:1 -f S16_LE -r 16000 -c 1 -t raw | python3 kastje.py --server x --meten
```

Stilte moet onder de 0,01 blijven en praten ruim boven de 0,05 komen. Kies
`--drempel` daartussen (standaard 0,02). Ruist het kanaal (squelch open),
zet dan de squelch van de porto hoger, niet de drempel.

## 4. Starten

```bash
export SAK_PORTO_SLEUTEL=porto_...
# Linux / Raspberry Pi
arecord -D plughw:1 -f S16_LE -r 16000 -c 1 -t raw | \
  python3 kastje.py --server https://securityassistancekit.nl --kanaal 1

# Windows (ffmpeg; de naam van de ingang staat in: ffmpeg -list_devices true -f dshow -i dummy)
python kastje.py --server https://securityassistancekit.nl --kanaal 1 ^
  --bron "ffmpeg -loglevel error -f dshow -i audio=\"Line In (USB Audio Device)\" -ac 1 -ar 16000 -f s16le -"

# macOS (ffmpeg; ingangen: ffmpeg -f avfoundation -list_devices true -i "")
python3 kastje.py --server https://securityassistancekit.nl --kanaal 1 \
  --bron "ffmpeg -loglevel error -f avfoundation -i :1 -ac 1 -ar 16000 -f s16le -"
```

Elke uitzending staat eerst in `~/sak-porto` en gaat dan naar SAK. Valt het
internet weg, dan blijven ze daar en gaan ze later alsnog, oudste eerst.
Elke 15 seconden meldt het kastje zich; is hij 2 minuten stil, dan toont de
meldkamer een rode balk "Kastje … geeft geen teken van leven".

Weigert SAK de sleutel (kastje ingetrokken), dan stopt het kastje en zegt
het waarom. Uitzendingen die SAK nooit zal aannemen, krijgen `.geweigerd`.

## 5. Vanzelf starten op een Raspberry Pi

`/etc/systemd/system/sak-porto.service`:

```ini
[Unit]
Description=SAK porto-kastje
After=network-online.target sound.target

[Service]
Environment=SAK_PORTO_SLEUTEL=porto_...
ExecStart=/bin/sh -c 'arecord -D plughw:1 -f S16_LE -r 16000 -c 1 -t raw | python3 /home/pi/kastje.py --server https://securityassistancekit.nl --kanaal 1'
Restart=always
RestartSec=5
User=pi

[Install]
WantedBy=multi-user.target
```

`sudo systemctl enable --now sak-porto`

## Uitschrijven

Dat doet SAK, niet het kastje. Kies op de Systeempagina bij
*Spraakherkenning (portoverkeer)*:

- `openai`: de dienst van OpenAI (VS), met de OpenAI-sleutel van de AI-agent.
- `eigen`: een server die de OpenAI-vorm spreekt (`POST …/v1/audio/transcriptions`),
  bijvoorbeeld Whisper op een laptop in de meldkamer. Dan verlaat de audio het
  gebouw niet. SAK moet die server wel kunnen bereiken.

Elke herkenner krijgt de roepnamen en posten van het evenement mee, zodat
"Unit 3" en "Garderobe" goed geschreven worden.

## Instellingen

| optie | standaard | wat |
|---|---|---|
| `--drempel` | 0,02 | geluid (0..1) waarboven een uitzending begint |
| `--naloop` | 800 ms | zo lang stil = uitzending af (een adempauze knipt niet) |
| `--voorloop` | 300 ms | zoveel van vóór het begin gaat mee, zodat het eerste woord heel is |
| `--min` | 400 ms | korter is een klik of ruis en gaat weg |
| `--max` | 60 s | langer wordt in stukken geknipt |
| `--map` | `~/sak-porto` | buffer voor wat nog niet verstuurd is |
