# Werkafspraken

Nieuwe repo, schone bouw. De CODE uit de vorige Phylax komt hier niet in —
dat is Boaz' eis en die staat in `docs/beslissingen.md`. De LESSEN wel: die
zijn met geld en uren betaald.

## De bronnen, in deze volgorde

1. `docs/handoff/*/specs/*.md` — **bindend voor het uiterlijk**, tot op de pixel.
2. `docs/handoff/*/0*.md` + `design-tokens.json` — het systeem erachter. Voor
   **gedrag** gaat de tekst vóór het prototype.
3. `docs/handoff/*/screens/*.png` — alleen om visueel te vergelijken.

**Tegenstrijdig of ontbrekend? Vragen, niet gokken.** Dat staat zo in het
pakket en het geldt hier onverkort.

## Fouten komen hier direct in

Maak je een fout, dan schrijf je hem NU in dit bestand — niet aan het eind,
niet in een samenvatting. Eén regel is genoeg: wat je aannam, en wat het was.
Daarna pas een test die hem vangt, in dezelfde commit als de reparatie.

| wat er mis was | hoe het is vastgesteld |
|---|---|
| **een gefilterd invoerveld verloor stil cijfers** | 2FA-veld: `value={code}` + filter in `onChange` + `maxLength`. Strip je een letter, dan blijft de state gelijk, dus React trekt de DOM NIET bij — en `maxLength` telt die letter wél mee. `a1b2c3d4e5f6` gaf `123` in plaats van `123456`. Precies in het veld waar iemand niet kan inloggen en niet weet waarom. Oplossing: `e.target.value` meteen gelijktrekken, niet op een render rekenen |
| **een `<button>` binnen een `<label>`** | "Wachtwoord vergeten?" stond in het label van het wachtwoordveld. Dubbel stuk: de klik gaat door naar het invoerveld, én de knop valt uit de toegankelijkheidsboom omdat de labeltekst de naam van het VELD wordt. Gevonden doordat S6 de knop niet kon vinden |
| initialen afgeleid uit het e-mailadres | `m.devries@…` gaf "MD", de spec toont "MV". Nederlandse achternamen hebben tussenvoegsels; die horen er niet in. Nu uit de NAAM: eerste woord + laatste woord |
| **een weigering draaide de eigen teller terug** | API: `raise HTTPException` binnen `with pool().connection()` rolt de transactie terug, dus de teller voor mislukte pogingen en de auditregel verdwenen stil. De blokkade na vijf fouten werkte nooit. Gevangen door `test_blokkade_na_vijf_fouten…`. Oplossing: `_weiger()` commit eerst, dan pas weigeren |
| **de bouw werkte alleen op de Mac** | `tsconfig.node.json` vraagt `types: ["node"]`, maar `@types/node` stond niet in de afhankelijkheden. Op een schone machine (en dus op elke server) faalde `npm run build`. Nu als devDependency |
| **het accountscherm toonde voorbeelddata als echte gegevens** | naam, "Phylax: onderzoeker" en twee sessies kwamen uit `seed.ts`, ongeacht wie er was ingelogd. Met de echte API zichtbaar fout. Nu uit de sessie en `/api/auth/sessies` |
| **een invoerveld duwde de meldpagina uit beeld** | twee `<input>`s naast elkaar in een raster (Voornaam, 06-nummer): een input heeft een eigen standaardbreedte, dus de pagina werd op 402 breed 580 breed. Gezien op de schermafdruk, niet in een test. Nu `width:100%; min-width:0`, en de test controleert dat er niets horizontaal uitsteekt |
| **iconnamen in de naam van een knop** | Material Symbols werkt met ligaturen: `<span>directions_walk</span>`. Zonder `aria-hidden` heet de knop "directions_walk Op straat" voor een schermlezer, en vond de test twee knoppen. Iconen zijn nu `aria-hidden` |
| **een route at een andere op** | `GET /api/publiek/{org}/{proj}` stond vóór `/api/publiek/media/{id}`, dus het logo werd opgevraagd als meldpagina "media/<id>" en gaf JSON. FastAPI kiest de eerste route die past. Gevangen door `test_minerva_pagina_staat_klaar…` |
| **de hartslag van de meldkamerstroom kon 20 s wegblijven** | SSE: een hartslag alleen als `notifies(timeout=10)` niets opleverde. Kwam er net vóór de tien seconden een melding, dan begon het venster opnieuw en zat er tot 20 s tussen twee hartslagen; de client noemt 25 s stilte "verbinding kwijt", dus dat zat te krap. Gezien bij het nalezen van de lus. Nu na ELK venster een hartslag |
| **de QR voor inchecken was een kapot plaatje** | `segno … svg_inline()` laat `xmlns` weg; inline in HTML werkt dat, als los bestand in een `<img>` niet. De e2e zei "zichtbaar" want een kapot plaatje is ook zichtbaar. Gezien op de schermafdruk. Nu `save(kind="svg")`, en de test controleert `naturalWidth` |
| **e2e-bestanden draaiden tegelijk op één database** | `opdrachten.spec` zet aan het begin al het personeel op non-actief; de beheertest die tegelijk liep zag zijn verse aanmelding als "Ingetrokken". Playwright draait bestanden parallel. Nu `workers: 1` in `playwright.api.config.ts` |
| **een lege groep liet Beheer leeg crashen** | `array_agg(...) filter (...)` over nul rijen is `null`, geen lege lijst; het scherm deed `teamleiders.length` en tekende niets. De API-test controleerde alleen een groep mét teamleider. Nu `coalesce(..., '{}')` en een test voor de lege groep |
| **een overdracht maakte de meldkamer zwart** | de tijdlijn bouwt per logregel een object met ALLE soorten; `opdracht.uitgezet` deed `details.aan.join()`, en bij `overgedragen` is `aan` een tekst. Elke melding met een overdracht crashte het hele scherm. Gezien in de e2e (lege schermafdruk). Nu `lijst()` die alles aankan, en de e2e faalt op elke `pageerror` |
| **een verstuurd bericht ontbrak in het antwoord** | `bericht_meldkamer` gaf de lijst terug van binnen de open `with`-transactie; de lijst haalt hem op over een ándere verbinding, die de insert nog niet ziet. Gevangen door de draadtest in `test_hulp_berichten.py`. Nu pas na de commit de lijst ophalen |
| **e2e nam aan dat Sine Regno het eerste project is** | de API-tests maken eigen opdrachtgevers in dezelfde database ("Club …"); Beheer en Materiaal kozen dan dat project en de testpersonen stonden er niet in. Drie e2e-tests faalden. Nu kiest elke test het project zelf met `sineRegno()` en `?project=` |
| **de offline geopende app toonde een oude taakstand** | de telefoon bewaarde taken en stand alleen na een geslaagde ophaalactie; een tik op "Ontvangen" kwam daarna, dus offline openen gaf weer de bevestigknop. Gevangen door de e2e voor slecht bereik. Nu wordt de stand bij ELKE wijziging bewaard |
| **e2e-tests telden samen tegen de meldlimiet** | elke test postte vanaf hetzelfde adres op de publieke meldpagina; met de nieuwe pilottests erbij kregen de laatste twee een 429. Volledige e2e-run. Nu stuurt elke test een eigen `x-forwarded-for` (`eigenAfzender()`) |
| **elke open stroom hield een eigen databaseverbinding** | `LISTEN` per telefoon: 80 telefoons gaven 91 verbindingen en 50 s wachttijd, op een database die er ~100 aankan. Ik had alleen met één telefoon getest. Gevonden met de belastingtest (`python -m sak_api.belasting`). Nu één luisteraar per proces (`omroep.py`), seintjes gefilterd per telefoon, en de app bundelt ze |
| **tegelijk inchecken liet het geheugen vollopen** | argon2 vraagt 64 MB per hash; 80 aanmeldingen tegelijk gaven 635 MB op een server van 512 MB. Belastingtest, RSS gemeten. Nu hooguit twee hashes tegelijk en `MALLOC_ARENA_MAX=2`: 204 MB |
| ik nam aan dat een hulpfunctie de hele rij teruggaf | `verslag.py` riep `_eigen()` aan (de toegangscontrole voor een opdracht) en las daarna `status`; `_eigen` geeft alleen `toegewezen` en `project_id`. KeyError, dus een 500 bij elk verslag. Gevangen door `test_verslag_met_personen_en_foto_staat_bij_de_melding…`. Nu na de controle een eigen `select *` |
| e2e nam aan dat alleen zijn eigen onveilige situaties open stonden | `onveilig.spec` deed "Alles kiezen" uit; staat niet alles aan (eerdere tests lieten niet-overgedragen situaties achter), dan doet `uncheck()` niets en gingen er vreemde situaties mee. Alleen in de volledige run. Nu zet de test per rij zelf aan of uit |
| ik nam aan dat `Vapid01` de gewone VAPID-handtekening was | `py_vapid.Vapid01` geeft de oude kop `Authorization: WebPush …` (concept-01); bij `aes128gcm` hoort RFC 8292, `vapid t=…, k=…`, en Apple weigert de oude vorm. De opname-test had het niet gezien; een nep-pushdienst op localhost die de koppen leest wel (`test_echte_versleuteling…`). Nu `Vapid02` |
| `= any((select array …))` is geen array-vergelijking | voor de push van een bericht aan samengevoegde groepen schreef ik `groep_id = any((select groep_ids …))`; Postgres leest dat als `any(subquery)` en vergelijkt uuid met uuid[]: fout, en het bericht zelf ging niet meer. Gevangen door de bestaande test `test_groepen_samenvoegen…`. Nu `in (select unnest(groep_ids) …)` |
| mijn testdata brak een test van een ander onderdeel | `test_kaart` zette oefenstappen met soort `'x'` in de gedeelde database; de oefenlus van `test_oefening` las ze en gaf een KeyError. Alleen in de volledige run. Nu realistische testdata (een echte soort) |
| een haven die dag en nacht open is, toonde "open tot 00:00" | open = dicht = 00:00 op elke dag. Klopt technisch, leest als "gaat zo dicht". Gezien op de schermafdruk. Nu `openTot: null` en "Dag en nacht open"; `test_havens` controleert het |
| opnieuw versturen van een melding gaf de chatsleutel niet terug | `melden()` gaf bij een bekend id alleen het nummer; kwam het eerste antwoord niet aan, dan kon de melder nooit chatten. Gevangen door de bestaande `test_opnieuw_versturen…` (die vergeleek de twee antwoorden). Nu krijgt opnieuw versturen een nieuwe sleutel en vervalt de oude |
| e2e/API-test zocht "Jan Beveiliger" op naam | elke `opzet` maakt een nieuwe Jan in dezelfde database; `next(... naam == "Jan Beveiliger")` pakte die van een eerdere test. Alleen in de volledige run. Nu op id (`opzet["jan_id"]`) |
| ik nam aan dat een nieuwe knop geen bestaande test raakte | de afloopknoppen "Overgedragen aan de politie/EHBO" in de meldkamer maakten `getByRole('button', { name: 'Overgedragen' })` in `rapport.spec` dubbelzinnig. Alleen in de volledige e2e-run. Nu `exact: true` |
| e2e nam aan dat er geen open hulpvragen van eerdere tests stonden | de alarmbalken tonen er hooguit drie, opgepakt achteraan; door hulpvragen uit de API-tests viel de balk van de nieuwe test buiten beeld. Alleen in een vuile database. Nu zet `audit.spec` open hulpvragen eerst dicht |
| ik nam aan dat een snelkeuze in de actiebalk geen bestaande test raakte | de snelkeuze toont nu ook vrije mensen, dus `getByRole('button', { name: /^Eva Jansen/ })` in `opdrachten.spec` vond twee knoppen. Volledige e2e-run. Nu zoekt de test binnen het uitzetvak (`[data-uitzetten]`) |
| ik nam aan dat `npx tsc --noEmit -p apps/suite` typecheckte | `apps/suite/tsconfig.json` heeft `files: []` met alleen references: dat commando controleert NIETS en zegt altijd ok. Een ontbrekende `vraag` in Beheer kwam er zo doorheen; pas `tsc -p apps/suite/tsconfig.app.json` (of `npm run build`, dat `tsc -b` doet) ving hem. Nu altijd het app-config of de build |
| ik nam aan dat de logboeken nog geen bescherming hadden | migratie 027 vulde de hashketen met `update sak.melding_log`, maar die tabel weigert al elke update (`audit.weiger_wijziging`). De tests zagen het niet: `conftest` migreert een LEGE database. Live had de server bij de eerste start niet kunnen opstarten. Gevonden toen de hashketentest dezelfde weigering gaf. Nu zet de migratie de bescherming even uit binnen de eigen transactie, en een migratie die bestaande rijen aanraakt test ik op een gevulde database (tests van de basisbranch erop, dan pas de nieuwe migratie) |
| ik schreef `versionCode (env ?: "1").toInteger()` in Gradle | Groovy leest `versionCode (x)` als de aanroep `versionCode(x)` en roept `.toInteger()` aan op het resultaat: "Value is null", de APK-bouw faalde. Gezien in de GitHub-run (lokaal is er geen Android-SDK). Nu eerst `def bouwNummer = …` en dan `versionCode bouwNummer` |
| ik nam aan dat alle referentiemetingen van een project van één telefoon kwamen | verdieping: "laatste referentiemeting" toonde de meting van een eerdere referentietelefoon. Elke barometer wijkt anders af, dus ijken met telefoon A en rekenen met telefoon B geeft een verkeerde verdieping. Gezien in de e2e (tweede run, zelfde database). Nu draagt elke meting de telefoon, en een ijking telt alleen bij dezelfde referentie op dezelfde verdieping; `test_andere_referentietelefoon…` |
| ik nam aan dat FastAPI formulieren kon lezen | de Twilio-webhook deed `await request.form()`; dat vraagt `python-multipart`, dat niet in de afhankelijkheden staat: elke Twilio-melding was een 500 geworden. Gevangen door `test_whatsapp_twilio.py`. Nu ontleedt de webhook het formulier zelf (`parse_qsl`) |
| ik nam aan dat een beheerder de mobiele meldkamer via de link of de URL zou vinden | de Android-app en de tegel "Mobiel" openen `/sak/mobiel`, de app voor beveiligers; een beheerder zonder plek als personeel kreeg daar alleen "Geen toegang", zonder weg naar `/sak/meldkamer/mobiel`. Boaz liep er zelf tegenaan bij het testen. Nu wijst dat scherm een beheerder of centralist de mobiele meldkamer aan; e2e in `meldkamer-mobiel.spec` |
| ik nam aan dat een rijkere keuzelijst in Beheer niets kostte | de rollen per werkplek (16 rollen in 8 groepen) staan in elke rij van de personeelstabel; met ~500 mensen in een vuile database tekende elke opslag in Beheer duizenden opties opnieuw en kwam "Opgeslagen" na meer dan 5 s. Gezien in de e2e (rapport, dashboard) die op main wel slaagden. Nu `RolOpties` gememoïseerd |
| ik nam aan dat securityassistancekit.nl voor de publieke website was | het is het domein van de meldkamer/SAK-app; de publieke site heeft veiliguit-veiligthuis.nl. PR 34 zette het domein én de SAK-naam op de verkeerde site. Boaz zag het. Nu staat elk domein bij zijn eigen dienst in `render.yaml`, en vraag ik bij een domein eerst waar het heen moet |
| ik nam aan dat de gespreksrij na het binnenkomen van een bericht actueel was | de ontvangstbevestiging las het 24-uursvenster uit de rij die `_binnen` vóór `update ... laatst_in` ophaalde: venster dicht, dus "mislukt" (geen sjabloon). Gevangen door `test_whatsapp_melder_krijgt_updates…`. Nu haalt `na_binnen` de rij opnieuw op, en een automatisch antwoord krijgt `clock_timestamp()` zodat het ná het bericht staat |
| mijn tests lieten berichten klaarstaan voor de postbode | `test_whatsapp_taken` liet taakberichten op 'wacht'; de volgende testfile zette Twilio aan en de postbode verstuurde ze daar, naar andere nummers. Alleen in de volledige run. Nu zet de test na afloop wat nog wacht op mislukt |
| ik haalde een "overbodige" namespace uit een SVG met sed | `xmlns:c2pa` weggehaald uit het lichte SAK-schild, maar verderop in het bestand staat `<c2pa:manifest>`: ongeldige XML, dus een kapot plaatje op de voorpagina. Gezien op de schermafdruk. Nu het origineel ongewijzigd, en de voorpagina-test controleert `naturalWidth` van het logo |
| ik nam aan dat alleen `goto('/')` op de oude doorsturing van "/" naar Inloggen leunde | ik zocht letterlijk naar `goto('/')`; de e2e-helper `inloggen(page, a, '/')` doet hetzelfde via een parameter. Na de voorpagina (PR 38) faalden tien e2e-specs tegen de echte API, die ik niet had gedraaid (geen Postgres hier). Een andere draad zag het. Nu gaat de helper bij '/' naar /inloggen; bij een gedragswijziging zoek ik ook naar helpers die de route als argument krijgen, en draai ik de e2e tegen de API |
| ik nam aan dat alle tests al de nieuwe Afsluiten-knop gebruikten | PR 20 kwam tegelijk met de werkstroom binnen en zocht nog `Afsluiten: opgelost`; na beide merges was `shift-gesprek.spec` rood, en `Melding gedaan` viel weg achter "Hele tijdlijn". Gemeld door een andere draad. Na een merge van main: de e2e opnieuw draaien, niet alleen de eigen specs |
| ik nam aan dat een nieuw WhatsApp-gesprek alleen de berichten bevatte die de test stuurde | de ontvangstbevestiging (standaard aan) staat er automatisch tussen; mijn rapporttest vergeleek de eerste twee berichten en faalde. Gevangen door de test zelf. Nu filtert de test op `automatisch` |
| ik nam aan dat anonimiseren de hele berichttekst wist | `schoon()` haalt namen en nummers eruit, de rest van de tekst blijft. Mijn test op het verlopen gesprek zocht een willekeurig woord en faalde. Gevangen door de test zelf. Nu controleert hij naam en nummer |
| weer: mijn testdata brak een test van een ander onderdeel | in `test_onveilig` meldde een beveiliger een onveilige situatie met "bel 0612345678" in de tekst; `test_teamleider_ziet_afgehandelde…` controleert dat er geen 06-nummer in de afgehandelde lijst staat en zag het mijne. Alleen in de volledige run. Nu een tekst zoals een beveiliger hem typt, zonder telefoonnummer |
| ik nam aan dat de stille test altijd drie modellen vergelijkt | met één model (eigen adres) zei de uitleg "duidelijk vaker dan elk goedkoper model": een vergelijking die nooit gemaakt was. Gezien op de schermafdruk van Systeem. Nu zegt de uitleg "enige model" of "ook het goedkoopste"; `test_tekentoets_en_keuze…` |
| mijn testgesprekken gebruikten het WhatsApp-nummer van een andere test | `test_ai_leren` maakte gesprekken met 31612345678; `test_whatsapp_taken` zoekt het laatste gesprek van dát nummer en vond het mijne, in een ander project. Alleen in de volledige run. Nu krijgt elk testgesprek een eigen nummer |
| ik nam aan dat het logboek op Systeem vanzelf bijwerkte | alleen de sleutelvelden laadden de pagina opnieuw; na de werkinstructie of de stille test bleef het logboek oud. De e2e slaagde eerst toevallig, de tweede run niet. Nu roepen de AI-onderdelen `opGewijzigd` aan |
| ik nam aan dat de server alles van `services/api` had | de Dockerfile kopieert alleen `sak_api` en `klanten`; `ai/testset.json` stond niet in de container, dus de stille test gaf live een 500 (lokaal en in de tests bestond het bestand wel). Boaz zag het op productie. Nu staat de testset in de Dockerfile en controleert `test_de_container_krijgt_de_testset_mee` dat |
| ik nam aan dat Playwright `toBeDisabled()` een uitgeschakelde `<option>` herkent | de P3-keuze in Testset aanvullen had `disabled`, de e2e zei "enabled". Gevangen door de test zelf. Nu leest de test `option.disabled` met `evaluate` |
| ik nam aan dat in de e2e alleen mijn test AI-voorstellen maakte | de server van de e2e draait de lus van `ai_voorstel` ook; zodra de schakelaar aan stond pakte die het gesprek met het (daar niet ingestelde) echte model, dus stand "uit" en mijn nep-voorstel kwam nooit. Gevangen door de test zelf. Nu ruimt de test een niet-klaar voorstel op en maakt hem opnieuw |
| ik nam aan dat een zwevend kaartje rechtsonder niets in de weg zat | de kaartjes "Nieuw bericht" lagen over het Gesprekken-paneel, juist waar je het gesprek afhandelt; twee bestaande WhatsApp-e2e's konden "Gesprek sluiten" en "Gesloten" niet meer aanklikken. Alleen met ongelezen gesprekken van eerdere tests in de database. Nu geen kaartje voor het evenement waarvan Gesprekken al open staat, de kaartjes schuiven links van de panelen, en de lege ruimte ertussen vangt geen klikken |
| ik nam aan dat de enige websocket op de voorpagina van de app zelf kwam | de test "demo's raken nooit API of websocket" ving `ws://…?token=` van de Vite-ontwikkelserver (herladen). Gevangen door de test zelf. Nu telt de test die ene niet mee; elke andere websocket blijft een fout |
| ik nam aan dat de lokale `origin/main` actueel was | in deze draad begon ik op een `origin/main` van PR 37, twintig PR's terug; de routelijst miste de AI-routes. Gezien doordat de importregel van `main.py` anders was dan een minuut eerder. Nu eerst `git fetch origin main`, dan pas een branch |
| ik nam aan dat de ruimtecontrole na de rolcontrole kwam | `ruimte.zet` draait in `sak_gebruiker`, dus vóór de `beheerder`-afhankelijkheid van Systeem: een centralist kreeg "alleen de superadmin" in plaats van "Alleen de beheerder". Gevangen door `systeem.spec` (e2e). Nu laat de regel "systeem" een niet-beheerder door naar de eigen weigering van het endpoint |
| weer: ik nam aan dat de gespreksrij na het binnenkomen actueel was | de welkomstboodschap bij aanmelden met een groepscode ging met de rij van vóór `update ... laatst_in`: venster "dicht", dus mislukt (geen sjabloon). Dezelfde fout als bij de ontvangstbevestiging. Gevangen door `test_aanmelden_met_code…`. Nu haalt `_binnen` de rij opnieuw op vóór het welkom; elk automatisch antwoord na een binnenkomend bericht: eerst de rij opnieuw ophalen |
| weer: mijn e2e zocht een persoon op naam | "Fatima de Wit" stond er al uit mijn eigen API-tests in hetzelfde evenement: strict mode, twee rijen. Nu zoekt de e2e op de laatste vier cijfers van het nummer en binnen het blok van de eigen taak |
| ik nam aan dat "Basis" een gereserveerde roepnaam was | in `test_klaarzetten` als voorbeeld van een gereserveerde roepnaam; `roepnamen.json` reserveert alleen "Meldkamer" en "Alle posten". Gevangen door de test zelf. Nu eerst de ontologie lezen, dan pas een voorbeeld kiezen |
| ik nam aan dat een gesprek nooit zijn eigen voorbeeld kon zijn | de voorbeelden (ai_leren) lazen ALLE berichten van een ingedeeld gesprek; appt hetzelfde nummer daarna opnieuw, dan stond het nieuwe bericht al gelabeld in de voorbeelden van zijn eigen voorstel. Gevangen door `test_hetzelfde_nummer_opnieuw…`. Nu alleen berichten tot `ingedeeld`, en nooit het eigen gesprek of de eigen melding |
| mijn test liet een push-abonnement van de meldkamer staan | `test_push_meldkamer` liet een abonnement met een nep-sleutel achter; daarna kreeg `test_rood_oranje_en_ehbo…` (test_push) een push extra naar de meldkamer en telde 2 in plaats van 1. Gevangen in dezelfde run. Nu ruimt een autouse-fixture de abonnementen na elke test op |
| ik nam aan dat elk Material-icoon op de meldpagina werkte | de meldpagina heeft een eigen kleine iconenfont met alleen de iconen uit `apps/sak-public/iconen/lijst.txt`; het nieuwe `info` stond er als het woord "INFO". Gezien op de schermafdruk. Nu in de lijst en de font opnieuw gemaakt; de e2e meet de breedte van het icoon |
| een nieuwe regio maakte een oude zoekopdracht dubbelzinnig | de kaartjes "Nieuwe berichten" (PR 57) zijn een `region`; `getByRole('region', { name: 'Berichten' })` in hulp/rapport/werkplekken vond er twee zodra er een ongelezen gesprek in de database stond. Alleen in de volledige run (shift-gesprek laat er een achter). Nu `exact: true` |
| ik draaide de e2e tegen de API zonder de meldpagina te bouwen | `playwright.api.config.ts` serveert `apps/sak-public/dist` (PUBLIEK_DIR); `npm run build -w @sak/suite` bouwt die niet. Negen e2e's rond de meldpagina werden rood en ik zocht de fout eerst in de PR's. Gezien doordat `dist` ontbrak. Nu eerst ook `npm run build -w apps/sak-public` |
| ik importeerde `sleutels` bovenaan `spraak.py`, terwijl `sleutels.py` de AANBIEDERS uit `spraak.py` leest | kringimport: werd `porto` als eerste geladen, dan faalde de import. De volledige app laadde toevallig in de goede volgorde. Gevangen door `test_portoverkeer.py` (los gedraaid). Nu importeert `spraak.instelling()` sleutels pas binnen de functie |
| ik nam aan dat een vaste testdatum (18-12 22:00 UTC) in het verleden lag | het kastje stuurde hem als begintijd; de server weigert een begin in de toekomst (422). Gevangen door `test_porto_kastje.py`. Nu kiest de test een tijd vlak voor nu |
| ik liet een aanvinkvakje pas omslaan na het antwoord van de server | `checked={stand.aan}` zonder meteen bij te werken: React zet het vakje na de klik terug tot de server antwoordt, dus Playwright `check()` zag "did not change its state" (alleen in de volledige run, met een drukke server). Nu zet de klik de stand meteen, en de e2e wacht op `toBeChecked` |
| ik nam aan dat de strook alleen voorstellen voor een melding hoefde te tonen | een appje dat de AI als los bericht zag, of een voorstel dat mislukte (model niet ingesteld, storing, limiet), stond alleen in Gesprekken; in de mobiele meldkamer zag Boaz dus niets en leek de AI dood. Een storing die eruitziet als leegte. Nu toont de strook elk WhatsApp-voorstel (met "Toch melding"), wat mislukte met de reden, en aan welk evenement het WhatsApp-nummer hangt; `test_ook_geen_melding_volgens_de_ai…` en de mobiele e2e |
| ik zette de tijd van de laatste uitzending als `voorval_tijd` van een melding uit de portolog | de meldkamer leest een voorval_tijd vóór de binnenkomst als "getikt op de telefoon, stond in de wachtrij" en toonde dat in goud. Gezien op de schermafdruk. Nu `now()`; de tijden van de uitzendingen staan in de tekst en in Portoverkeer, en `test_portolog_krijgt_een_voorstel…` controleert het |
| ik nam aan dat een tegel zonder live-vlag "geen beeld" betekende | met een dode mediadienst zei elke tegel op Beeld "de bodycam neemt nu niet op": een storing die eruitziet als rust, precies regel 2. Gezien op de schermafdruk van de e2e. Nu "Onbekend: de mediadienst antwoordt niet" in rood, en `beeld.spec` controleert het |
| ik nam aan dat `inloggen()` wachtte tot de sessie er was | `beeld.spec` vroeg meteen daarna `/api/sak/projecten` op en kreeg nog geen sessie (`flatMap` van undefined). Eén keer rood bij de tweede run. Nu eerst `toHaveURL` op de bestemming, dan pas `sineRegno()` |
| ik nam aan dat "er is maar één telefoonlijn, dus die" een veilige terugval was | de webhook nam bij een onbekend "To" de enige lijn; zo kwam een oproep voor een ander nummer toch binnen bij een evenement. Gevangen door `test_niet_aan_of_valse_handtekening…` (eerste test in een schone database: één lijn). Nu alleen op het nummer zelf; bij SIP staat het nummer in het SIP-adres (docs/telefoon.md) |
| ik nam aan dat de herkenner de soort uit Content-Type haalde | `spraak.schrijf_uit` noemde alles behalve wav/ogg/webm `uitzending.bin`; de OpenAI-vorm leest de soort aan de bestandsnaam, dus een mp3 (straks van de telefoonlijn, nu van het kastje) was geweigerd. Gezien bij het nalezen voor mp3 uit het kastje. Nu `spraak.extensie()`, en `test_een_mp3_gaat_als_mp3_naar_de_herkenner` |
| ik nam aan dat het project van de `beheer`-fixture per test nieuw was | het is één vast project (uuid5) voor alle tests; mijn opslagtest zette beeld aan en `test_beeld` verwachtte daarna "standaard uit". Gevangen in dezelfde run. Nu zet een autouse-fixture in `test_beeld_opslag` het project terug |
| ik nam aan dat een opname van de telefoon net als die van de bodycam beeld bevatte | de bodycam in de e2e zond H.264, de telefoon (Chrome, WHIP) VP8; MediaMTX neemt in fMP4 geen VP8 op en liet het beeld stil weg: de opname had alleen geluid. Gevangen toen de e2e voor geluid ook de telefoonopname met ffprobe las. Nu kiest de telefoon H.264, en de e2e controleert beeld én geluid in de telefoonopname |
| ik nam aan dat de eerste opname in de lijst die van de eerste start was | de lijst staat nieuwste eerst; toen de e2e langer doorliep (personeelsknop erbij) pakte hij een stuk van de herstart zónder geluid en zag geen geluidsspoor. Gevangen door de test zelf. Nu zoekt de test de oudste |
| ik nam aan dat de uitslag van "Wis al het beeld" bleef staan | na het wissen was de lijst leeg, en de lege stand van Opnames tekende een ander stuk scherm: de melding "beeld gewist" verdween meteen. Gevangen door `beeld.spec`. Nu staat het wisvak in beide standen op dezelfde plek (vaste `key`) |
| ik nam aan dat alleen bekeken zoekbeelden van AI in de opslag stonden | een plaatje dat niet te lezen was (leeg of half geüpload) of dat een mislukte beeldklus al uploadde, bleef in de objectopslag staan: precies wat "niet bewaren wat niets is" moest voorkomen. Gezien in de e2e toen een uitgezette bodycam een kort stuk opleverde (3 plaatjes over in plaats van 1). Nu weg bij het bekijken, bij het afsluiten, en opruimen haalt na 5 minuten alles weg wat geen treffer is; `test_plaatjes_van_een_mislukte_stap…` |
| ik nam aan dat een opengeklapt lijstje bleef staan na een omweg via een andere pagina | met Bediening als eigen pagina laadt Beeld opnieuw en zijn de opnames weer dicht; de e2e wachtte eindeloos op "Langer bewaren". Gevangen door de test zelf. Nu klapt de test ze weer open |
| ik nam aan dat `page.goto()` naar dezelfde URL de routerstand wiste | na "Ander account" (state `ander`) gaf `goto('/inloggen')` nog steeds het formulier: Chrome houdt `history.state` bij een navigatie naar dezelfde URL. En in de nepsessie overleeft niets een `goto`. Gevangen door de eigen acceptatietest "onthoud mij". Nu navigeert de test binnen de app of naar een andere route |
| ik nam aan dat een projectaccount zonder project in de database kon | mijn test voor "nooit onthouden" voegde er een in zonder `project_id`; de check `projectaccount_heeft_project` weigerde. Gevangen door de test zelf. Nu met een bestaand project |
| ik nam aan dat een knop die zijn eigen tekst wisselt niemand stoorde | de geluidsknop in de kop van de meldkamer wordt bij de eerste klik op de pagina van "Klik voor geluid" "Geluid aan"; korter, dus de kop past op één regel en alles eronder schuift 39 px omhoog tussen indrukken en loslaten. Die eerste klik viel naast zijn doel: "Maak melding" op een portolog-voorstel deed niets (`portoverkeer.spec`, ook rood op main), en de nieuwe knop Bediening ook. Gevonden met `elementFromPoint` na `mouse.down()`. Nu heeft de knop een vaste breedte (die van de langste tekst); `bediening.spec` klikt als eerste op de pagina en controleert dat de tekst past |
| ik las mijn eigen uitvoer af met `head` erachter | in het vorige project: 275 treffers, ik hield er 40 en noemde de rest afwezig. **Een afgekapte uitvoer is geen uitvoer** — tel bij een brede zoekopdracht eerst hoeveel treffers er zijn |

## Vijf regels die het ontwerp dragen

Uit `docs/architectuur.md`. Een scherm dat deze overtreedt is niet af.

1. **Een leeg vak is een antwoord.** "Niets gevonden" blijft staan, mét wat
   leeg daar betekent.
2. **Een storing ziet er nooit uit als leegte.** Elk scherm dat gegevens toont
   kan drie standen: gevuld, leeg, en stuk. Een meldkamer met een lege lijst
   door een dode websocket is de gevaarlijkste fout die dit product kan maken.
3. **Elke waarde draagt zijn herkomst.** Melding → incident → onderzoek dragen
   **id's, nooit kopieën**.
4. **Goud betekent: hier moet nog een mens naar kijken.** De vijf tokenrollen
   (teal, paars, goud, groen, rood) dragen betekenis, geen smaak.
5. **Geen verzonnen cijfers.** Geen risicoscore. Geen getal dat zich als
   oordeel voordoet.

## Hoe je controleert

```bash
npm run tokens              # design-tokens.json -> css-variabelen
npm run build -w @sak/suite # typecheck + bundel
npm run test  -w @sak/suite # acceptatietests S1-S7
(cd apps/suite && DATABASE_URL=postgresql://localhost/sak npx playwright test -c playwright.api.config.ts)  # meldkamer tegen de echte API
cd services/api && DATABASE_URL=postgresql://localhost/sak pytest   # API, tegen echte Postgres
```

**Een script draaien is geen controleren.** Een test die groen is zegt dat die
test slaagt. Open het scherm, kijk ernaar, en leg het naast `screens/`.

**Deze Mac draait macOS 12 en Playwright levert daar geen eigen browsers.** De
tests draaien tegen de geïnstalleerde Chrome (`channel: 'chrome'`).
Schermvergelijkingen (acceptatietest V1) horen daarom op één vaste omgeving,
niet op de laptop — anders vergelijk je twee verschillende Chromes.

## Waar wat staat

```
apps/suite        Suite Start: inloggen, tweestaps, programmakeuze, account
services/api      FastAPI + Postgres: inloggen (TOTP), sessies, auditlog; serveert ook de webapp
Dockerfile, render.yaml   één container, zie docs/live-zetten.md
packages/tokens   design-tokens.json -> css-variabelen + ts-constanten (gegenereerd)
docs/handoff      het ontwerppakket, ongewijzigd
docs/architectuur.md   de keten, de twee helften, de vier soorten opslag
docs/opslag.md         waar bestanden heen gaan, en de val met het bewaarslot
docs/native.md         waarom native, en wat er zonder Apple-account kan
docs/beslissingen.md   wat besloten is en wat bewust OPEN staat
apps/suite/src/voorpagina  verkoopsite op "/" (niet ingelogd): demo's alleen in de browser, artikelen, aanvraagformulier
apps/website           publieke website (missie, meldkaart, contact), zie docs/website.md
apps/suite/src/sak/Bediening.tsx  per evenement aan/uit (beeld, portolog, AI, meldingen); de werkpagina's zijn om te werken, sleutels blijven op Systeem
tools/porto-kastje     het kastje dat portoverkeer naar SAK stuurt (alleen standaard-Python), zie de README
tools/mediadienst      MediaMTX + Caddy voor camerabeeld en bodycams, op een eigen server; het beeld gaat nooit via SAK (beeld.py), zie de README
apps/suite/src/handboek  handboek (markdown) + rondleiding op de telefoon; verandert een scherm, werk dan de tekst bij
```

Staat een beslissing op **OPEN**, bouw dan niets dat die keuze vastlegt — zet
er een interface tussen.
