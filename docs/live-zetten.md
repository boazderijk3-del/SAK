# Live zetten (testversie richting de pilot)

Eén container: de API (`services/api`, FastAPI) serveert ook de gebouwde
webapp. Eén adres, dus geen CORS, en het sessiekoekje kan `SameSite=Strict`.

## Op Render (voorstel, nog niet besloten: `beslissingen.md` #2 en #3)

1. Maak een account op render.com en koppel GitHub (repo `SAK`).
2. **New → Blueprint**, kies de repo. Render leest `render.yaml` en maakt:
   - webdienst `sak` (Docker, Frankfurt, $7/mnd), deployt bij elke push op `main`;
   - Postgres `sak-db` (Frankfurt, $6/mnd), alleen bereikbaar vanuit Render.
3. Migraties draaien vanzelf bij het opstarten van de API.
4. Eerste account: in de webdienst → **Shell**:

   ```bash
   python -m sak_api.beheer nieuw-account --naam "Boaz de Rijk" \
       --email jouw@adres.nl --rol sak=beheerder
   ```

   Het wachtwoord wordt gevraagd. De uitvoer is een `otpauth://`-link:
   voer het `secret=` deel handmatig in je authenticator-app in, of zet de link
   om naar een QR-code.

   Daarna, één keer, jezelf superadmin maken (ruimtes voor andere bedrijven,
   noodtoegang; zie `services/api/sak_api/ruimte.py`). Er kan er maar één zijn:

   ```bash
   python -m sak_api.beheer superadmin --email jouw@adres.nl
   ```

   Log daarna opnieuw in; in Beheer staat dan de knop **Ruimtes**.

4. Personeel regel je in **Beheer** (`/sak/beheer`, voor beheerder en
   centralist): maak een dienstcode, laat mensen de QR scannen (naam + pincode
   van 5 cijfers), en geef ze een rol en een positie. Vaste medewerkers voeg je
   daar toe met hun e-mail. Intrekken werkt direct.

   Rollen op het account: `beheerder`, `centralist`, `personeel`. Een account
   met de oude rol `meldkamer` is bij migratie 008 `beheerder` geworden.

   Vanaf de opdrachtregel kan het ook nog:

   ```bash
   python -m sak_api.beheer nieuw-account --naam "Eva Jansen" --email eva@... --rol sak=personeel
   python -m sak_api.beheer personeel --email eva@... --project minerva/sine-regno \
       --rol EHBO --post Garderobe
   ```

   Rollen in een project: Teamleider, Beveiliger, Evenementen Beveiliger,
   Horeca Portier, Support, EHBO, Hondengeleider Surveillance Hond,
   Hondengeleider Speurhond. De teamleider
   krijgt een opdracht die na 180 s niet bevestigd is. Personeel komt na het
   inloggen direct op `/sak/mobiel` en kan niet in de meldkamer.

   Alleen om te testen, vier testmedewerkers in één keer (wachtwoorden en
   tweestapslinks worden getoond):

   ```bash
   python -m sak_api.beheer testploeg --project minerva/sine-regno
   ```

`/api/gezond` raakt de database echt; Render gebruikt hem als gezondheidscheck.

## Eigen domein: securityassistancekit.nl en .online

Besloten 14-12-2026: de SAK-app (dienst `sak`) staat ook op
`securityassistancekit.nl` (`domains` in `render.yaml`; `www` stuurt Render
door naar het hoofddomein). `securityassistancekit.online` stuurt TransIP door
naar .nl: het Render-plan heeft twee eigen domeinen, en de tweede is voor
veiliguit-veiligthuis.nl. Wie niet is ingelogd, ziet op `/` de voorpagina
(`schermen/Voorpagina.tsx`, onderdelen in `src/voorpagina/`): een verkoopsite
met demo's die alleen in de browser draaien (nooit API, websocket of database),
de pakketten, artikelen op `/artikelen/<slug>` en een aanvraagformulier dat
naar `/api/contact` gaat (te lezen in Beheer → Website), en de weg naar Inloggen (e-mail,
wachtwoord, authenticator) en naar Inchecken (naam en pincode; het toestel
onthoudt de laatste dienstcode, `sak/dienstcode.ts`). Ingelogd blijft `/` de
programmakeuze. Dit is ook de site die Meta naast de
WhatsApp-weergavenaam "SAK Security Assistance Kit" legt.

`sak-4oh2.onrender.com` blijft gewoon werken. De Android-app
(`android/capacitor.config.json`), de WhatsApp-webhooks (Meta en Twilio), de
VAPID-afzender en `VITE_API` van de website wijzen daar nog naar; die pas je
pas aan op een onderhoudsmoment, en dan allemaal tegelijk. Let op: het
inlogkoekje hoort bij één adres, dus wie op het nieuwe domein werkt, logt daar
opnieuw in.

DNS bij TransIP: A `@` → `216.24.57.1`, CNAME `www` → `@` (of
`sak-4oh2.onrender.com.`), geen AAAA. Daarna in Render → `sak` → Settings →
Custom Domains op **Verify**.

## Een meldpagina voor een klant

Een nieuwe opdrachtgever, locatie of opdracht maak je in Beheer → Opdrachten
(`/sak/opdrachten`, alleen de beheerder): naam, huisstijlkleur en logo; per
opdracht eenmalig (datum, open/dicht) of doorlopend (een discotheek: vaste
openingstijden per weekdag). De meldpagina staat dan op `/{slug}/{opdracht}`.
Een klant uit een bestand (hieronder) blijft uit dat bestand komen; Beheer
past die huisstijl niet aan.

Klanten die al bestonden staan in `services/api/klanten/<slug>/`:
`klant.json` (naam, projecten, thema) en optioneel `logo.png` (wit op
transparant) en `sfeerfoto.jpg`. Bij het opstarten zet de API dat in de
database. Een thema met te weinig contrast (wit op `primair` of `inkt` onder
4,5:1) of een slug die van de suite is, laat de start mislukken: liever een
mislukte deploy dan een onleesbare meldpagina.

De pagina staat daarna op `/{slug}/{project}`, bv. `/minerva/sine-regno`.

## Lokaal

```bash
# database (eenmalig)
createdb sak
cd services/api && python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
DATABASE_URL=postgresql://localhost/sak .venv/bin/pytest            # API-tests
DATABASE_URL=postgresql://localhost/sak .venv/bin/uvicorn sak_api.main:app --port 8000

# webapp tegen die API (zonder VITE_SESSIE=api draait de nepversie)
VITE_SESSIE=api npm run dev:suite
```

De acceptatietests S1–S7 draaien tegen de nepversie: ze toetsen de schermen,
niet de server. De server heeft zijn eigen tests in `services/api/tests`.

## Wat nog niet in de spec staat (ter beoordeling)

- Foutteksten "E-mailadres of wachtwoord klopt niet." (wel in de spec),
  "Deze code klopt niet. …" en "Geen verbinding met de server. …" (niet in de
  spec). Een storing mag er niet uitzien als een fout wachtwoord.
- Accountscherm: de plaats bij een sessie (spec: "Utrecht") vraagt een
  geo-opzoeking op het ip-adres. Die is er niet; er staat nu het ip-adres.
- Een TOTP-instelscherm bestaat niet in het ontwerp. Accounts krijgen hun
  geheim via de opdrachtregel tot er een beheerscherm is (SAK M1).
- Hulpknoppen in SAK Mobiel (Boaz, 08-12-2026, geen ontwerp): rood (P1, rennen),
  oranje (P2, lopen), groen (P3, geen haast), Sanitair (pauze/wc/eten, de
  centralist geeft akkoord of laat wachten) en EHBO (telt als categorie EHBO).
  Elk wordt een melding op de positie van de medewerker. Rood en EHBO die nog
  niemand oppakte staan als balk boven in de meldkamer. Sanitair telt niet mee
  in de statistiek van het dashboard.
- Berichten (P2000-stijl): de meldkamer stuurt aan iedereen, een groep of één
  persoon, eventueel met P1/P2/P3; personeel schrijft alleen terug naar de
  meldkamer. De tabbalk van SAK Mobiel heeft daarom nu Taken en Berichten (de
  spec heeft ook Kaart, Registers en de knop Melden; die zijn er nog niet). De
  snelle berichten zijn "Op post", "Rustig", "Begrepen" en "Druk hier": de spec
  noemt ook "Assistentie nodig" en "Pauze", maar dat zijn nu de hulpknoppen.
- Beveiligingsrapport (`/sak/rapport?project=…`, link "Rapport" in de meldkamer):
  samenvatting (alleen tellingen), onveilige situaties met het moment van
  overdracht aan de organisatie, EHBO, alle meldingen met foto's, opdrachten,
  afhandeling en logboek, personeel (aanmelden, inloggen, rol/positie/groep-
  wissels, intrekkingen, sanitair), materiaal, telling, chat en één volledige
  tijdlijn. Afdrukken of opslaan als PDF via de browser; de chat ook als CSV.
  Elke keer dat het rapport wordt opgevraagd, staat in audit.log.
- Incidenten (`/sak/incidenten`): melding → incident (INC-jjjj-nnnn) → dossier
  als een persoon in meer incidenten staat. Indeling OPSEC uit
  `sak_api/ontologie.json`; de hoofdcategorie "Buiten" is voorlopig tot Boaz
  hem invult. EHBO ziet alleen medische incidenten en daarvan alleen de
  zorgvragers. Elke inzage en export staat in het logboek.
- Anonimiseren draait dagelijks: publieke meldingen na 3 maanden
  (`thema.bewaartermijn`), al het andere na het verenigingsjaar (aangenomen:
  1 september). Een gemarkeerd dossier, of iemand met een lopende sanctie,
  blijft staan. Notities in het meldingenlogboek worden niet geschoond.
- Sancties: boete, ontzegging, ontzegging en boete, royement; een ontzegging met
  begin en einddatum (of een aantal dagen) gaat vanzelf van de lijst. De deur
  (tab "Deur" op de telefoon) ziet alleen naam, vereniging, lidnummer, foto en
  tot wanneer, nooit de reden; elke zoekopdracht staat in audit.log.
- Berichten zijn draden: een reactie hoort bij het eerste bericht en gaat naar
  wie dat bericht kreeg. Foto's (tot 3 MB, verkleind op het toestel) en
  filmpjes (mp4/mov/webm tot 20 MB) staan voorlopig in Postgres
  (`opslag`-interface; opslag is OPEN in `beslissingen.md`).
- Klant-meekijkers: Beheer → Opdrachten → "Meekijkers" per opdrachtgever (alleen
  de beheerder). Een meekijker logt in met wachtwoord en tweestaps en komt op
  `/klant`: aantallen per categorie en de laatste meldingen, zonder tekst,
  namen of telefoonnummers. Het klantrapport (`/klant/rapport`, voor de
  meldkamer `/sak/klantrapport?project=…`) is het beveiligingsrapport zonder
  notities en persoonsgegevens, plus terugkerende knelpunten: dezelfde plek en
  soort twee keer of vaker binnen een evenement, of bij twee of meer
  evenementen van dezelfde opdrachtgever. Alleen bij onveilige situaties staat
  de omschrijving erin, geschoond. Intrekken sluit de sessies meteen.
- Slecht bereik op de telefoon: statuswissels, hulpknoppen, tekstberichten,
  verslagen bij een uitvraag, gevonden voorwerpen en kapot materiaal gaan
  zonder verbinding in een wachtrij op het toestel en worden alsnog verstuurd
  (op volgorde, met hetzelfde id, dus nooit dubbel). Een rode knop in de
  wachtrij geeft een rode waarschuwing: "roep het om via de portofoon".
  Berichten met foto of film vragen nog wel verbinding. Een service worker
  (`sw.js`) bewaart de app zelf, zodat hij ook zonder bereik opent met de
  laatst bekende taken; de API wordt nooit uit de cache gehaald.
- Beheer toont per persoon of de telefoon verbonden is (online als de app in
  de laatste 45 s contact had).
- Generale repetitie: Beheer → "Generale repetitie" start een oefening van
  15 tot 90 minuten. Zeven nepmeldingen (onwel, onveilige situatie, ruzie, …)
  komen verspreid binnen via de gewone meldpagina-route, met "OEFENING" in de
  tekst. Doe dit in een aparte oefenopdracht, dan blijven ze uit het echte
  rapport. Stoppen kan altijd; wat al binnen is, blijft staan.

Wensen Boaz 09-12-2026:

- Berichten tonen datum en tijd ("9 dec 00:29").
- Herkomst van informatie (chain of custody): elke notitie in de meldkamer
  vraagt "via" (portofoon, telefoon, mondeling, eigen waarneming,
  camerabeelden, anders); zonder kan hij niet worden opgeslagen. Bij elke
  melding toont "Herkomst van de informatie" hoe de melding binnenkwam
  (meldpagina, hulpknop, taak teamleider, app) en elke stap daarna met wie,
  wanneer en via wat. Elke foto krijgt een sha256-vingerafdruk, wie hem
  instuurde, en wie hem wanneer heeft bekeken. Het openen van de herkomst
  komt zelf ook in het auditlog.
- Op de telefoon bij een lopende opdracht: "Niets aan de hand, vervolg"
  (één tik: verslag "niets", opdracht afgerond, gaat via de wachtrij) en
  "Verslag": wat er gebeurde, personen met een rol (slachtoffer,
  dader/verdachte, getuige, zorgvrager, melder, betrokkene) en
  naam/omschrijving, tot 6 foto's (letsel, situatie) en "er moet nog iets
  gebeuren". Met foto's alleen met bereik; zonder foto's via de wachtrij. De
  meldkamer ziet dit onder "Verslagen van het team", vervolg in goud. De
  personen blijven in het verslag; wil de centralist ze vastleggen, dan zet
  hij de melding om naar een incident.
- Gevonden voorwerpen: personeel ziet de lijst op de telefoon (zoeken, nog
  hier / meegegeven) en kan iets meegeven. Verplicht: naam ophaler en welke
  legitimatie is gezien; telefoon en "hoe bewezen" mogen leeg. Er worden
  bewust geen documentnummers opgeslagen (AVG). Wie het meegaf en wanneer
  wordt vastgelegd; dubbel meegeven kan niet.
- Diensten: Beheer → Diensten, "Dienst openen" aan het begin van de avond,
  "Dienst sluiten" aan het eind. Bij sluiten wordt het rapport van precies
  dat tijdvak vastgelegd en blijft het zo. Een open dienst toont "Rapport tot
  nu". Eén open dienst per opdracht tegelijk.
- Het meldformulier zegt "Op straat" in plaats van "onderweg" (botste met de
  opdrachtstatus Onderweg); oude meldingen zijn mee omgezet.

- Rapport onveilige situaties (Boaz 09-12-2026, later die nacht): Rapport →
  "Onveilige situaties" (`/sak/onveilig`). Kies de situaties (standaard: wat
  nog niet is overgedragen, per dienst of de hele opdracht), en vul eerst in
  wat ermee gebeurt, aan wie (naam, functie, organisatie), wie dat is
  (ondernemer, festivalorganisatie, verenigingsbestuur) en hoe. Pas dan komt de
  uitdraai, met een nummer (OV-0001) en een vak voor naam en handtekening van
  de ontvanger. Het werkblad zelf kan niet worden afgedrukt. De uitdraai ligt
  vast zoals hij is overgedragen; elke situatie krijgt in haar logboek
  "overgedragen", dus ook het beveiligings- en klantrapport tonen het. Getekend
  of bevestigd: "Ontvangst vastleggen". Geen namen van melders of
  contactgegevens, geen foto's.

- Teller aan de deur (Boaz 09-12-2026): op de telefoon, tab Deur. Kies "In
  en uit" (één telefoon telt beide) of splits: de een "Alleen in", de ander
  "Alleen uit". Elke tik telt meteen; 8 s na de laatste tik gaat de stand
  vanzelf naar de server (ook zonder bereik, via de wachtrij), of direct met
  "Nu doorgeven". Elke teller heeft een naam (standaard de post, met "(in)" of
  "(uit)" erachter); binnen op het dashboard = de som van de laatste stand van
  elke teller, met de tellers eronder. Een teller telt alleen op; terug kan tot
  wat al is doorgegeven. De meldkamer kan op het dashboard nog steeds een
  algemene telling invoeren.
- Pushmeldingen: op de telefoon "Meldingen aanzetten" (een tik is nodig, de
  browser vraagt toestemming). Daarna trilt de telefoon bij een nieuwe opdracht,
  een opdracht die naar je is doorgezet (180 s) of herverdeeld, en bij een
  bericht, ook met de app dicht. Drukt iemand op rood, oranje of EHBO, dan
  krijgt de teamleider van zijn groep meteen een push (zonder groep-teamleider:
  alle teamleiders van het project), die blijft staan tot erop getikt is.
  Groen en sanitair niet: daar gaat de meldkamer over. Android: Chrome. iPhone: eerst "Zet op
  beginscherm" (iOS 16.4 of nieuwer), dan vanaf het beginscherm aanzetten.
  "Proefmelding" stuurt er een naar je eigen toestel. De sleutels (VAPID) maakt
  de server zelf en bewaart ze in de database; wie ze zelf wil beheren zet
  `VAPID_PRIVATE` (PEM) in Render. Dit vervangt de native schil niet
  (`native.md`): Android of iOS kan een webapp in de slaapstand nog steeds
  vertragen. De portofoon blijft de terugval.

Op de lijst, nog niet gebouwd: al het portofoonverkeer opnemen, uitschrijven
(transcriptie) en koppelen aan de opdracht (een feest of festival van één of
meer dagen). Daarvoor eerst: welke portofoons/repeater, waar het geluid
vandaan komt (aftakken op een basisstation of een scanner), opslag en
bewaartermijn, en of iedereen op het kanaal weet dat er wordt opgenomen.

## Belasting

`python -m sak_api.belasting --url … --telefoons 80` (in `services/api`, met
`DATABASE_URL`) zet 80 telefoons tegelijk aan het werk zoals de app dat doet:
inchecken, de live stroom, opdrachten bevestigen, hulpknop, berichten. Draai
hem alleen tegen een test- of oefenomgeving; hij maakt een opdrachtgever
"Belastingtest". Uitslag op 09-12-2026, lokaal, één proces:

| | vóór | na |
|---|---|---|
| fouten | 2225 | 0 |
| mediaan / p95 | 50 s / 64 s | 0,2 s / 1,4 s |
| databaseverbindingen | 91 | 13 |
| geheugen server | 635 MB | 204 MB |

Met 150 telefoons: 0 fouten op het verversen na, p95 2,4 s. De zwaarste
seconde is als alle telefoons tegelijk opnieuw verbinden (na een herstart);
de app wacht dan een willekeurig stukje van 2 s.

## Noodplan tijdens de pilot

- **Niet mergen tijdens het feest.** Render zet elke merge op `main` meteen
  live; de server herstart dan, alle telefoons verbinden opnieuw en zien
  "Er staat een nieuwe versie klaar". Dat werkt, maar doe het niet midden in
  een dienst.
- **Back-ups.** Render maakt doorlopend een back-up van de betaalde database
  (point-in-time recovery). Op een Hobby-workspace kun je 3 dagen terug, en
  niet de laatste 10 minuten. Zo'n herstel maakt een NIEUWE database; daarna
  moet `DATABASE_URL` van de webdienst ernaar wijzen
  ([Render](https://render.com/docs/postgresql-backups)).
- **Na het evenement, dezelfde dag:** sla het beveiligingsrapport en het
  klantrapport op als PDF, en maak in Render → database → Recovery een export
  ("Create export") en download hem. Exports blijven 7 dagen staan; het
  bestand zelf bewaar je zelf.
- **Valt de site weg:** de meldkamer ziet binnen 25 s "Verbinding kwijt", de
  telefoons zetten tikken in de wachtrij. Werk via de portofoon. Kijk in Render
  → sak → Logs; "Manual Deploy" → "Restart service" herstart de dienst. Noteer de tijd.
