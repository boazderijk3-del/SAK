# GPS bij de hulpknop en de Bluetooth-noodknop

Stand 13-12-2026. Besluit 25 in `beslissingen.md`. Verdieping: `docs/verdieping.md`.

## Wat het doet

**GPS bij elke hulpknop.** Drukt iemand op Spoed, Assistentie, Hulp of EHBO (in
Chrome of in de app), dan meet de telefoon één keer de plek en stuurt die achter
de hulpvraag aan. De hulpvraag zelf wacht er nooit op. De meldkamer ziet:

- `GPS ±14 m` met de coördinaten (link naar OpenStreetMap), wanneer bepaald en
  langs welke weg (browser, app, noodknop);
- **goud** als de plek ruim is (meer dan 30 m, binnen bijna altijd) of ouder dan
  een minuut bij de druk: daar moet een mens naar kijken;
- **goud** "Geen GPS: …" met de reden (geen toestemming, geen plek gevonden,
  kan niet). Een lege plek is een antwoord (regel 1).

Toestemming vraagt de telefoon op een rustig moment: een gouden balk "Locatie
aanzetten" op Taken. Bij een hulpknop vraagt hij **nooit**: een popup midden in
een noodgeval is erger dan geen plek. Niet aangezet = de meldkamer ziet dat.

Geen tracking: alleen op het moment van de druk. Er is geen spoor van waar
iemand de avond was.

**Bluetooth-noodknop.** Een Shelly BLU RC Button 4 (ZB) aan de telefoon
gekoppeld. Van boven naar beneden:

| knop | wordt |
|---|---|
| 1 | Spoed (rood, P1) |
| 2 | Assistentie (oranje, P2) |
| 3 | Hulp (groen, P3) |
| 4 | EHBO |

Sanitair zit niet op de knop: dat vraagt een keuze (pauze, wc, eten) en is geen
nood. Eén keer kort drukken is genoeg; dubbel, lang of vasthouden telt ook.

Wat de drager voelt, zonder te kijken:

- **kort trillen**: de telefoon heeft de druk gehoord;
- **twee keer lang**: de meldkamer heeft hem;
- **drie keer heel lang**: niet gelukt (uitgelogd, geen rol, of een kwartier geen
  bereik). Dan de portofoon.

De meldkamer krijgt een gewone hulpmelding met kanaal **Noodknop (Bluetooth)**,
dus ook de noodbalk en de pushmelding aan de teamleider. Daarachter de plek: GPS
en, als hij aan staat, de verdieping.

## Hoe

`android/.../NoodknopDienst.java` is een dienst op de voorgrond (vaste melding
"Noodknop staat aan"), zodat Android hem met het scherm uit niet stillegt. Hij
scant naar het Bluetooth-adres van de gekoppelde knop. De knop zendt bij een druk
~1,5 s een BTHome-bericht uit (`BtHome.java`, ontsleutelen met AES-CCM, getest
tegen het voorbeeld uit de specificatie in `BtHomeTest.java`).

Bij een druk verstuurt de **app zelf** `POST /api/mobiel/hulp` (`via: noodknop`)
met het cookie van de pagina, steeds opnieuw met hetzelfde id tot hij binnen is
(één melding, ook na tien pogingen). Daarna `POST /api/mobiel/hulp/{id}/positie`
met GPS (`Plek.java`, hooguit 15 s wachten) en luchtdruk. De pagina hoeft niet
open te staan.

Tegen een nagedane druk: bij een versleutelde knop moet de teller oplopen, en
een bericht met de verkeerde sleutel doet niets. **Een onversleutelde knop kan
iedereen in de buurt nadoen**: versleutel hem in de Shelly-app en koppel met de
sleutel.

Een storing ziet er niet uit als stilte (regel 2). De vaste melding en de kaart
op Taken worden goud bij: Bluetooth uit, toestemming weg, de knop langer dan 40
minuten niet gehoord (hij stuurt elke 15 minuten een teken van leven), of de
laatste druk niet aangekomen.

## Klaarzetten (per telefoon, vóór de dienst)

1. Nieuwe APK installeren (de oude kent GPS en de noodknop niet).
2. Shelly-app: de knop toevoegen, firmware bijwerken (BTHome volgens
   gebruikers vanaf 1.7.4), **versleuteling aan**, de sleutel (32 tekens)
   overnemen. Koppel hem niet aan een Zigbee-hub: SAK luistert alleen naar
   Bluetooth, en of de ZB-versie in Zigbee-stand Bluetooth blijft uitzenden is
   niet bevestigd.
3. SAK → Taken → "Bluetooth-noodknop: Koppelen" → Toestemming geven → sleutel
   invullen → "Zoek mijn knop" → één keer drukken → Koppelen.
4. "Accubesparing uit voor SAK" (anders kan Android het netwerk dichtzetten in
   diepe slaap).
5. **Proef** (1 minuut): druk op alle vier de knoppen. De meldkamer krijgt niets;
   de kaart toont welke knop gehoord is.
6. Eén echte proef met de meldkamer erbij, met het scherm uit en de telefoon in
   de zak.

Na een herstart van de telefoon luistert de knop pas weer als SAK één keer open
is geweest (Android staat een dienst op de voorgrond vanuit het niets niet toe).

## Wat nog niet getest is

Gebouwd zonder knop in handen. Getest: het ontsleutelen (spec-voorbeeld), de
server, de schermen (met een nep-brug in `e2e-api/noodknop.spec.ts`). **Niet**
getest: een echte Shelly, het scannen met het scherm uit op een echte telefoon,
het accuverbruik (scannen op de snelste stand), Doze na een uur in de zak, en
hoe ver de knop reikt door een jas heen. Dat is de eerste proef met de drie
knoppen.

## Voor later

- Overheidsaccounts (politie, handhaving) die noodknopalarmen zien zonder interne
  gegevens: filter op `kanaal = 'noodknop'` (thread "Meer teams en werkplekken").
- Een eigen knop met vijf knoppen en een trilmotor die zoemt als de meldkamer
  hem heeft (na de pilot).
- iPhone: kan pas met een native iOS-app.
