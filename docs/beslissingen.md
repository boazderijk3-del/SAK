# Beslissingen

Eén regel per beslissing: datum, keuze, reden. Gevraagd door
`docs/handoff/suite/02-repo-en-infra.md`.

Een beslissing die hier niet staat, is niet genomen. Staat er "OPEN", bouw dan
niets dat die keuze vastlegt — zet er een interface tussen.

| datum | # | onderwerp | keuze | reden |
|---|---|---|---|---|
| 21-10-2026 | — | scope eerste build | **M0 + Phylax M1 + SAK M1** | Boaz: *"ik wil eerst een clean programma waarmee ik kan werken"* |
| 21-10-2026 | — | code uit de oude Phylax | **niets overnemen** | Boaz: *"we gaan nog geen scrips of parsers toevoegen uit de vorige phylax"*. Geldt ook voor ontleders waar veel werk in zit. De LESSEN uit het oude `CLAUDE.md` gelden wel |
| 21-10-2026 | 1 | inloggen | **eigen accounts + TOTP**, SSO later | Zoals het pakket voorstelt. De SSO-knop staat al in het ontwerp maar verschijnt alleen als SSO is ingesteld, dus die kan erbij zonder het scherm te verbouwen |
| 21-10-2026 | — | Ophanim | **wacht op ontwerpen** | Er zit geen Ophanim-ontwerp in het pakket; Boaz levert het aan. Tot die tijd: de gestippelde "later"-kaart, niet klikbaar. Er wordt niets geraden |
| 08-12-2026 | 2 | hosting | **Render, Frankfurt** (webdienst + Postgres, ~$13/mnd) | Boaz: weinig uitgeven, maar stabiel. Gratis varianten slapen in of pauzeren. Eén container (`Dockerfile`, `render.yaml`): verhuizen naar een andere EU-host is een dag werk |
| 08-12-2026 | 3 | database | **één Postgres**, schema's `auth`, `audit`, `ssot`, `sak` | Zoals het pakket voorstelt; Firestore viel af omdat de 180-s-escalatie en transacties (uitgifte materiaal) serverkant horen |
| — | 4 | bestandsopslag (WORM) | **OPEN** | blokkeert pas bij M3 (materiaal). Tot die tijd achter een interface. *Voorlopig:* operationele media (foto bij melding, logo) in Postgres via `sak_api/opslag.py` |
| — | 5 | realtime | **OPEN** | blokkeert pas bij SAK Meldkamer |
| 21-10-2026 | 6 | mobiel | **native, via Capacitor** (+ Tauri voor de meldkamer-pc) | De spec eist push op een VERGRENDELD toestel en escalatie na 180 s; een PWA op iOS kan dat niet garanderen, en kan ook geen achtergrond-GPS of gegarandeerde opslag. Zie `native.md`. Bouwen blijft web-eerst: de schil komt bij SAK M3. **Android-schil eerst** (gratis, push werkt via FCM); iOS voorlopig als webapp op het beginscherm; het Apple-account pas bij een betalende opdrachtgever |
| — | 7 | taalmodel | **OPEN** | blokkeert pas bij Phylax M6. Achter een interface |
| — | 8 | OCR | **OPEN** | blokkeert pas bij M3. Achter een interface |
| — | 9 | kaarttegels | **OPEN** | blokkeert pas bij SAK Kaart. *Voorlopig:* PDOK BRT-achtergrondkaart (gratis, geen account), alleen in `apps/sak-public/src/kaart.ts` |
| — | 10 | logging en audit | **OPEN** | blokkeert bij M2; de tabelvorm wordt bij M0 al goed neergezet (append-only) |
| — | 11 | white-label domeinen | **OPEN** | blokkeert pas bij de publieke meldpagina |
| — | 12 | geocoding meldkaart | **OPEN** | blokkeert pas bij de meldkaart |
| — | 13 | portofoon opnemen en uitschrijven | **OPEN** | wens Boaz 09-12-2026, op de lijst. Blokkeert niets voor de pilot. Open: welke portofoons, aftakken waar, opslag, bewaartermijn, melden aan wie op het kanaal zit |
| 09-12-2026 | 14 | mergen rond live | **niet tijdens het feest; na go-live alleen op onderhoudsmomenten** | Boaz. Een merge op `main` zet Render meteen live en herstart de server |
| 09-12-2026 | 15 | openbare meldkaart | **blokken van ~150 m zonder drempel, met de drie niveaus (rauw, verifieerbaar, bevestigd); een melding direct op de kaart (vijf minuten verversen)** | Boaz: elke melding telt, maar "ik wil niet laten zien waar iemand net alleen liep". Wijkt af van `handoff/sak/10-meldkaart.md` (drempel 3). Ik stelde eerst 24 uur, daarna 1 uur vertraging voor; Boaz koos 09-12 06:16 voor direct. Het blok is de bescherming; een vertraging kan terug via `kaart.py` (`VERTRAGING_UUR`). Nooit tijd, tekst, naam, 06, foto of id |
| 09-12-2026 | 16 | WhatsApp-aanbieder | **voorlopig Meta Cloud API direct, uit tot Boaz sleutels invult** | Boaz wil pay-as-you-go. Geen abonnement, inkomend gratis, antwoord binnen 24 uur gratis. Alles wat met Meta praat zit in `whatsapp.py`, zodat een tussenpartij later kan. Zie `docs/whatsapp.md`. Personeel via WhatsApp nog niet (06 + toestemming nodig) |
| 09-12-2026 | 17 | shifttijden | **begin/einde per persoon in het beveiligersrapport, nooit in het klantrapport; vergeten einde blijft leeg (geen verzonnen tijd)** | Boaz 09-12 21:37 |

## Waarom de meeste hier OPEN staan

Het pakket zet twaalf keuzes open en vraagt ze vooraf te bespreken. Van die
twaalf blokkeren er maar twee de eerste build: inloggen (want Suite Start ís
het inlogscherm) en de database (want bij M0 liggen de schema's vast).

De rest te vroeg vastleggen is duurder dan hem openhouden: een keuze die je
maakt voordat je het probleem hebt, maak je op een aanname. Elk OPEN punt dat
later code raakt, krijgt nu een interface, zodat de aanbieder kan wisselen
zonder het scherm te verbouwen. Dat is wat het pakket zelf voorstelt voor
taalmodel en OCR, en het geldt net zo goed voor opslag en kaarttegels.
| 10-12-2026 | 18 | rapporten en anonimiseren | **rapporten nooit anonimiseren; alleen site en live informatie** | Boaz 10-12 (audit 6): *"dat zou rampzalig zijn"*. Vastgelegd dienstrapport, incidentrapport en uitdraai van een overdracht blijven staan (bewaarplicht). De bestaande termijnen gelden voor de melding in de meldkamer, het gesprek, foto's, personenregister en verhalen. De meldpagina zegt dat nu ook |
| 10-12-2026 | 19 | 112 op de meldpagina | **alleen bij een melding op straat** (`toon112: true` blijft: altijd) | Boaz 10-12 (audit 11): binnen loopt het via de beveiliging, niet elke dronken student hoeft een ambulance te bellen |
| 10-12-2026 | 20 | teamleider en letsel | **teamleider ziet geen letsel** | Boaz 10-12 (audit 16). Geen zorgvragers en hun verhalen, geen ambulance/vervoerd/ziekenhuis, bij een medisch incident geen foto's van het incident. De API dwingt het af (`zicht = 'teamleider'`) |
| 10-12-2026 | 21 | uiterlijk SAK | **iets moderner: hoeken 8 (knoppen) en 12 (kaarten), status en prioriteit als pillen, kopjes in gewone zinnen; kleuren ongewijzigd** | Boaz 10-12 (keuze "Alles: workflow en ronder uiterlijk" op het voorstel). Wijkt bewust af van `docs/handoff/sak/design-tokens.json` (`radius.default: 0`) en van de specs die daarop steunen. Het pakket blijft ongewijzigd; de afwijking staat op één plek: `apps/suite/src/stijl/sak-modern.css` (alleen op `/sak/…`) en `apps/suite/src/sak/stijl.ts`. Suite Start houdt zijn eigen spec |
| 10-12-2026 | 22 | werkstroom | **minder klikken: telefoon "Ontvangen, ik ga" (ontvangen + onderweg), één knop voor de volgende stap, afronden met één tik op de afloop; meldkamer met actiebalk bovenaan, afsluiten in één klik met de afloop, notitie standaard via portofoon** | Boaz 10-12. Gemeten met `e2e-api/stroom.spec.ts`: telefoon 6 → 4 tikken, meldkamer 2 (blijft). De test faalt als het weer oploopt. Afronden met alleen een afloop is nu een geldig verslag (API) |
| 10-12-2026 | 23 | Android-app | **voorstel, wacht op Boaz: schil die de live pagina `/sak/mobiel` opent (Capacitor, map `android/`); live login en server ongewijzigd; push via FCM pas na een Firebase-project** | Boaz 10-12: "kijken of we de android native versie al live kunnen krijgen". Zie `docs/android.md`. Een ingebouwde app vraagt CORS en `SameSite=None` op de live login: niet vóór de pilot |
| 10-12-2026 | 24 | verdieping bij de hulpknop | **stap 1: verdieping uit de luchtdruk (Android-app), met referentietelefoon en ijken; uit per evenement tot beheer hem aanzet. Telefoons van personeel meten alleen bij ijken en hulpknop, nooit tussendoor** | Boaz 10-12 ("ga door" op het voorstel). Minimaal doel verdieping, ruimte is stap 2 (inmeetronde, wifi en/of bakens). Zie `docs/verdieping.md`. Geen vraag "waar ben je" op de telefoon (Boaz 10-12). iPhone en Chrome: geen verdieping |
| 13-12-2026 | 25 | naam en logo | **SAK = Security Assistance Kit; het logo van Boaz (schild met S) staat naast het woordmerk, als tabblad- en app-icoon en (licht) op de website** | Boaz 13-12 (keuze op de vraag "Assistance of Awareness"). Wijkt af van het pakket ("Security Awareness Kit" in `handoff/suite` en `handoff/sak`); het pakket blijft ongewijzigd. Vectoren in `apps/suite/src/beeld/`, het schild als `SakSchild`. De website houdt "Veilig Uit, Veilig Thuis" in de kop (de stichting) |
| 13-12-2026 | 26 | werkplekken | **Naast beveiliging en zorg: schoonmaak, site crew, licht en geluid, stroom, kassa, en extern (politie, handhaving, straatcoach). Facilitaire teams: taken, berichten, hulpknoppen, gevonden voorwerp toevoegen; geen deurlijst, geen lost & found-lijst of meegeven. Extern: "hetzelfde als een beveiliger, maar heel weinig interne informatie": alleen de melding van een opdracht, aangeven of je gaat, foto en notitie; de noodknoppen als P2000-lijst zonder naam; geen berichten aan iedereen** | Boaz 13-12. Rechten per werkplek op één plek: `services/api/sak_api/werkplekken.py`, afgedwongen door de server. Mijn keuzes, nog niet door Boaz bevestigd: extern krijgt "iedereen" niet; alle facilitaire teams (niet alleen schoonmaak) mogen een voorwerp toevoegen; extern ziet alleen rood, niet oranje of EHBO |
| 13-12-2026 | 27 | hoofd beveiliging en service medewerker | **Hoofd beveiliging: teamleider over alle groepen, altijd de mobiele meldkamer van zijn evenement, en in Beheer personeel indelen en intrekken (geen centralisten of beheerders). Service medewerker: personeel in- en uitchecken (shifts) en spullen uitgeven en innemen; geen meldkamer** | Boaz 13-12 (keuzes "Ook Beheer erbij" en "Nieuwe rol Service medewerker"; "Centralist mag dat ook"). De server dwingt het af met een lijst routes per rol: `services/api/sak_api/veld.py`. Mijn keuze, nog niet bevestigd: de hoofd beveiliging mag ook wat de service medewerker mag |
| 13-12-2026 | 28 | teamleider als meldkamer | **Per evenement aan te zetten in Beheer ("Kleine ploeg"). Aan: teamleiders krijgen de mobiele meldkamer van alleen dat evenement, met de contactgegevens van melders (het is meldkamerwerk)** | Boaz 13-12: "Teamleiders moeten bij kleine teams als meldkamer kunnen fungeren". Standaard uit |
| 13-12-2026 | 29 | standaardtaken | **Klaargezet werk per evenement; met één tik een gewone nieuwe melding (type Taak) die naar de standaardtaak wijst. Herhalen: elke N minuten (5–1440), eventueel alleen tussen twee tijden (Amsterdamse tijd); staat de vorige nog open, dan komt er geen tweede bij; starten zet er meteen één in de lijst** | Boaz 13-12. Mijn keuzes, nog niet bevestigd: geen tweede zolang de vorige open staat; meteen één bij starten |
