# Verdieping bij de hulpknop

Stand 10-12-2026, stap 1 van 2. Besluit 24 in `beslissingen.md`.

## Wat het doet

Drukt een beveiliger met de **Android-app** op Spoed, Assistentie, Hulp of
EHBO, dan ziet de meldkamer naast de post ook de verdieping:

- `Verdieping 3` — zeker genoeg (binnen ~1 m van een hele verdieping);
- `Verdieping 2 of 3` (goud) — ertussenin, bijvoorbeeld op de trap;
- `Verdieping onbekend` (goud) met de reden: niet geijkt, geen referentie,
  geen barometer, geen app, buiten het gebouw.

Eronder staat waar het op rust: wanneer gemeten, wanneer en hoe geijkt, welke
referentiemeting. Geen percentage of score (architectuurregel 5). De
beveiliger ziet niets nieuws en krijgt geen vraag.

## Hoe

Een barometer meet de luchtdruk; per 3,5 m hoogte scheelt dat ~0,4 hPa. Twee
dingen verstoren dat, en allebei halen we eruit:

1. **Het weer** verschuift de druk in een paar uur met meer dan een verdieping.
   Eén telefoon met de app ligt stil op de post (**referentietelefoon**, in
   Beheer aangewezen) en meet elke 30 s. We rekenen alleen met het verschil.
2. **Elke barometer wijkt af** (tot ±1 hPa, dat is ±2,5 verdieping). Die
   afwijking meten we op een **ijkmoment**, als bekend is waar de telefoon is:
   - inchecken in de app (geldt als de ingang, instelbaar);
   - Beheer → "Iedereen staat nu op …" → **Nu ijken** (de briefing). Elke
     telefoon met de app open meet dan één keer. Beheer ziet wie niet geijkt is.

Een ijking telt alleen bij dezelfde referentietelefoon op dezelfde plek
(wissel je hem, dan opnieuw ijken) en maximaal 18 uur.

Na een hulpknop meet de telefoon (mediaan van 2 s) en stuurt dat **ná** de
hulpvraag, als apart verzoek via de wachtrij. De hulpvraag zelf wacht nooit op
de sensor en is ongewijzigd. Opnieuw versturen verandert niets meer.

## Privacy

- Telefoons van personeel meten **alleen** bij een ijkmoment en een hulpknop:
  geen spoor van waar iemand de avond was.
- De referentietelefoon meet doorlopend, maar ligt stil: geen persoonsgegeven.
  Metingen gaan na 2 dagen weg.
- De verdieping bij een hulpmelding hoort bij die melding (logboek, hashketen).

## Wat waar zit

| | |
|---|---|
| `android/.../SensorenPlugin.java` | leest de barometer, alleen op de voorgrond; zet `window.SAKSensoren` neer, **alleen** op het adres van de server (WebMessageListener) |
| `apps/suite/src/sak/sensoren.ts` | de brug aan de webkant; zonder app (Chrome) doet hij niets |
| `apps/suite/src/sak/MobielVerdieping.tsx` | referentie meten, ijken op een seintje, meting starten bij de tik |
| `services/api/sak_api/verdieping.py` | instelling, metingen, ijken, de rekensom (`bereken`) |
| `apps/suite/src/sak/BeheerVerdieping.tsx` | Beheer: aan/uit, pand, referentie, ijken |
| migratie `029_verdieping.sql` | vijf nieuwe tabellen; raakt geen bestaande |

## Klaarzetten voor een evenement

1. Nieuwe APK installeren (de app moet de versie met `SensorenPlugin` zijn).
2. Beheer → Verdieping bij de hulpknop: laagste en hoogste verdieping,
   hoogte per verdieping, referentietelefoon (iemand in het project, bv. een
   projectaccount "Referentie post"), waar die ligt, en waar inchecken is.
   Aanzetten.
3. De referentietelefoon: app open, aan de lader, scherm aan (Android:
   ontwikkelaarsopties → "Stay awake"). Bovenaan staat "Referentietelefoon".
4. Bij de briefing: "Iedereen staat nu op …" → Nu ijken. Kijk wie goud blijft.

## Grenzen

- Alleen Android met de app. iPhone kan het later via een iOS-app (CMAltimeter).
- Goedkope telefoons hebben soms geen barometer: dan "onbekend" met die reden.
- De hoogte per verdieping is één getal; in een oud pand verschillen ze. Stap 2
  (inmeetronde) meet ze per verdieping.
- Nog niet op een echte telefoon in het pand getest. Doe dat vóór de pilot:
  loop met twee telefoons alle verdiepingen af en kijk wat de meldkamer zegt.

## Stap 2 (nog niet gebouwd): de ruimte

Eén inmeetronde door het pand: per ruimte "ik sta hier" tikken, de app legt
wifi (en eventueel bakens van ~€10–15) vast. Bij een hulpknop vergelijkt de
server. Vraagt de locatietoestemming van Android (wifiscans) en antwoorden op:
heeft het pand accesspoints per verdieping, en mogen er bakens hangen.
