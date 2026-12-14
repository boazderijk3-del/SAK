# Android-app (schil om de live telefoonpagina)

Stand 10-12-2026. Achtergrond en afwegingen: `docs/native.md`, vooral
"Twee manieren om de webinterface in de schil te zetten" en audit 21.

## Wat het is

`android/` is een Capacitor-app die **de live pagina `/sak/mobiel` opent**
(`server.url` in `android/capacitor.config.json`). De app bevat zelf geen
webcode. Daardoor:

- **De live login verandert niet.** De pagina draait op hetzelfde adres als in
  Chrome; cookies en sessies zijn gewoon first-party. Geen CORS, geen
  `SameSite=None`.
- **Elke webupdate is meteen in de app.** Geen nieuwe APK nodig na een merge.
- **Render merkt er niets van.** De map staat buiten de npm-workspaces
  (`apps/*`), de Dockerfile kopieert hem niet en de root-lockfile is ongewijzigd.
- Zonder verbinding bij het openen toont de app `www/offline.html`
  ("Spoed? Gebruik je portofoon."). Eenmaal geopend werkt de bestaande
  offline-opslag van de pagina zoals in Chrome.

## Wat het (nog) niet kan

**Push.** Android-WebView kent geen Web Push. In de app ziet de beveiliger dus
"Deze browser kan geen meldingen ontvangen. Houd de app open en luister naar
de portofoon." Push in de app vraagt Firebase Cloud Messaging: een tweede
pushpad naast de VAPID-push in `push.py`, achter een schakelaar, plus een
Firebase-project van Boaz (`google-services.json` en een serviceaccount).
**Tot dat er is, is Chrome met "Meldingen aanzetten" de betere keuze op de
dienst.**

Geen GPS-tracking: GPS alleen op het moment van een hulpknop of noodknop
(`docs/noodknop.md`).

## Bouwen

Het Android-SDK is in de ontwikkelcontainer niet bereikbaar, dus GitHub bouwt
de APK: workflow `.github/workflows/android.yml` (bij een wijziging in
`android/` of met de hand via Actions → Android-app → Run workflow). De APK
staat daarna als download bij die run (30 dagen).

- Zonder secrets: een **debug-APK**. Elke bouw heeft een andere sleutel, dus
  een nieuwe versie installeert pas na het verwijderen van de oude.
- Met secrets `SAK_ANDROID_SLEUTEL` (keystore, base64) en
  `SAK_ANDROID_SLEUTEL_WACHTWOORD` (alias `sak`): een **release-APK met vaste
  sleutel**, die over de vorige heen installeert. Die keystore nooit kwijtraken
  en nooit in de repo zetten.

Lokaal (met Android Studio en Node 24):

```bash
cd android && npm ci && npx cap sync android && npx cap open android
```

## Uitdelen: de downloadpagina /app

`https://<server>/app` (geen inloggen) heeft een downloadknop, de stappen
voor het installeren, de eerlijke waarschuwing over push, uitleg voor de iPhone
en een QR om door te geven. Dezelfde QR staat in Beheer onder "App op de
telefoon". De knop wijst naar de vaste plek
`https://github.com/boazderijk3-del/SAK/releases/download/android/sak.apk`
(overschrijfbaar met env `SAK_APK_URL`). Bij elke bouw op `main` zet de job
`publiceer` de nieuwe APK daar neer; de server zelf verandert niet. Die plek
bestaat pas na de eerste bouw op `main` na het mergen.

Omdat de app de live pagina laadt, is een nieuwe APK zelden nodig: alleen bij
een wijziging in `android/`. Zonder vaste sleutel moet een nieuwe APK over een
oude heen eerst de oude verwijderen; de pagina zegt dat.

## Installeren op een toestel

APK downloaden op de telefoon → openen → "Installeren uit onbekende bron"
toestaan voor de browser of bestandsbeheerder → installeren. Inloggen zoals
altijd (inchecken met dienstcode en pin of QR).

## Luchtdruk (verdieping bij de hulpknop)

`SensorenPlugin.java` leest de barometer en geeft hem alleen aan de eigen
server door. Zie `docs/verdieping.md`. Vraagt geen toestemming.

## GPS en Bluetooth-noodknop

Dezelfde brug (`window.SAKSensoren`) geeft GPS bij een hulpknop en regelt de
noodknop (`Plek.java`, `Noodknop.java`, `NoodknopDienst.java`, `BtHome.java`).
Vraagt toestemming voor locatie, Bluetooth en meldingen, op een knop in de app.
Zie `docs/noodknop.md`. De workflow draait eerst `testDebugUnitTest`.

## Volgende stappen (alleen op verzoek)

1. FCM-push achter een schakelaar (server + app), proef op staging.
2. Eigen icoon en naam.
3. Play Store (eenmalig ~25 dollar) of blijven bij een losse APK.
