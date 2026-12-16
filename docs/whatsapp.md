# WhatsApp aansluiten

De code staat klaar (`services/api/sak_api/whatsapp.py`). Zolang de sleutels
hieronder leeg zijn, doet WhatsApp niets: de webhook geeft 404, de meldkamer
toont "nog niet aangesloten" en de chat via de meldpagina werkt gewoon.

Er is gekozen voor de **WhatsApp Cloud API van Meta zelf**, zonder tussenpartij
(Twilio, MessageBird enz.). Je betaalt dan alleen Meta, per bericht, zonder
abonnement. Een tussenpartij kan later: alles wat met Meta praat zit in dit ene
bestand.

## Wat het kost (Meta-tarieven Nederland, december 2026, controleer vóór gebruik)

- Berichten die bínnenkomen: gratis.
- Antwoorden binnen 24 uur na het laatste bericht van die persoon
  ("servicevenster"): gratis tekst. Knoppen (bijvoorbeeld "Ja, ik ben veilig") ook.
- Een bericht ná die 24 uur mag alleen met een vooraf goedgekeurd **sjabloon**
  (categorie "utility"): ongeveer € 0,04 per afgeleverd bericht.
- Je betaalt via een betaalmethode in Meta Business Manager. Geen vaste kosten.

## Stappen (eenmalig, ongeveer een uur)

1. **Meta Business-account** op business.facebook.com (met je bedrijfsnaam).
2. **App maken** op developers.facebook.com → My Apps → Create app → type
   "Business" → product **WhatsApp** toevoegen.
3. **Telefoonnummer**: een eigen nummer dat nog níet in de gewone WhatsApp-app
   zit (bijvoorbeeld een losse prepaid simkaart of een vast nummer). Toevoegen
   onder WhatsApp → API Setup, bevestigen met sms of spraakoproep. Noteer het
   **Phone number ID** (een lang getal, niet het 06-nummer zelf).
4. **Blijvende sleutel**: Business Settings → Users → System users → nieuwe
   systeemgebruiker (Admin) → Add assets: de app → Generate token met de rechten
   `whatsapp_business_messaging` en `whatsapp_business_management`, verloopt
   "Never". Dit is de **token**. (De tijdelijke token op de API Setup-pagina
   verloopt na 24 uur, niet gebruiken.)
5. **App secret**: App settings → Basic → App secret → Show.
6. **Verifieer-woord**: verzin zelf een lange willekeurige tekst. Die vul je
   op twee plekken in: bij Render en bij Meta.
7. **Op de Systeempagina** (Beheer → Systeem, zie [systeem.md](systeem.md)) of
   **in Render** (dienst `sak` → Environment) vullen. De Systeempagina hoeft
   geen herstart en gaat voor wat in Render staat:

   | sleutel | wat |
   |---|---|
   | `WHATSAPP_TOKEN` | de blijvende token uit stap 4 |
   | `WHATSAPP_TELEFOON_ID` | het Phone number ID uit stap 3 |
   | `WHATSAPP_APP_GEHEIM` | het app secret uit stap 5 |
   | `WHATSAPP_VERIFIEER` | het verifieer-woord uit stap 6 |
   | `WHATSAPP_SJABLOON` | optioneel, naam van het sjabloon (stap 10) |
   | `WHATSAPP_TAAL` | optioneel, taal van het sjabloon, standaard `nl` |

   Opslaan herstart de server: doe dit op een onderhoudsmoment, niet tijdens
   het feest.
8. **Webhook bij Meta**: WhatsApp → Configuration → Webhook → Edit:
   Callback URL `https://sak-4oh2.onrender.com/api/whatsapp/webhook`,
   Verify token = het verifieer-woord. Daarna bij Webhook fields **messages**
   aanzetten (Subscribe).
9. **In SAK**: Beheer → WhatsApp → kies de opdracht die nieuwe gesprekken
   krijgt (bijvoorbeeld Sine Regno). Stuur vanaf je eigen telefoon een
   berichtje naar het nummer: het verschijnt in de meldkamer onder Gesprekken.
10. **Sjabloon (optioneel)**: alleen nodig om iemand te berichten die langer dan
    24 uur niets stuurde. WhatsApp Manager → Message templates → nieuw,
    categorie **Utility**, taal Nederlands, tekst met precies één invulplek,
    bijvoorbeeld: `Bericht van de beveiliging: {{1}}`. Na goedkeuring de naam
    in `WHATSAPP_SJABLOON` zetten.

## Of via Twilio

Sinds 13-12-2026 kan SAK ook via Twilio (Boaz: "de twillio optie moet er ook
gelijk bij worden gebouwd"). Er staat er altijd één aan: Meta, tenzij
`WHATSAPP_AANBIEDER=twilio`. Wisselen = de sleutels in Render aanpassen; de
meldkamer, gesprekken en automatische updates blijven gelijk. Twilio rekent
een eigen bedrag per bericht bovenop de Meta-prijs.

1. **Testen in de sandbox**: Twilio Console → Messaging → Try it out → Send a
   WhatsApp message. Stuur vanaf je telefoon `join <jouw-code>` naar het
   sandboxnummer (+1 415 523 8886). Iedereen die wil testen moet dat eerst doen.
2. **Sandbox settings**: bij "When a message comes in" én bij "Status callback
   URL" invullen: `https://sak-4oh2.onrender.com/api/whatsapp/twilio`, methode POST.
   (Bij een eigen nummer: Messaging → Senders → WhatsApp senders → het nummer
   → dezelfde twee URL's.)
3. **In Render** vullen:

   | sleutel | wat |
   |---|---|
   | `WHATSAPP_AANBIEDER` | `twilio` |
   | `TWILIO_ACCOUNT_SID` | Account SID (begint met AC), op de startpagina van de Console |
   | `TWILIO_AUTH_TOKEN` | Auth Token, op dezelfde plek |
   | `TWILIO_WHATSAPP_NUMMER` | het WhatsApp-nummer bij Twilio, bv. `+14155238886` |
   | `WHATSAPP_SJABLOON` | optioneel: de **Content SID** (begint met HX) van een goedgekeurd sjabloon met één invulplek `{{1}}` |

4. **In SAK**: Beheer → WhatsApp toont "Aangesloten via Twilio". Kies de opdracht.
5. **Eigen nummer**: Messaging → Senders → WhatsApp senders → het aanmeldscherm
   koppelt je Meta Business-account (dat blijft altijd nodig). Daarna
   `TWILIO_WHATSAPP_NUMMER` aanpassen.

Verschil met Meta: Twilio stuurt geen knoppen zonder vooraf gemaakt sjabloon.
De vaste teksten met antwoorden (ben je veilig, kom naar de ingang) gaan als
genummerd lijstje; stuurt de melder alleen het cijfer terug, dan ziet de
meldkamer het antwoord voluit. De handtekening van Twilio (X-Twilio-Signature)
wordt gecontroleerd met het Auth Token; zonder geldige handtekening gebeurt er niets.

## Wat SAK ermee doet

- Een binnenkomend bericht komt in het open gesprek van dat nummer, of opent
  een nieuw gesprek in de gekozen opdracht. De centralist deelt het in: als
  **melding** (wordt een melding met bron WhatsApp), **informatie** of
  **bericht**.
- De meldkamer antwoordt met eigen tekst of een vaste tekst met knoppen
  (komen, waar ben je, signalement, ben je veilig, ingang, klaar). Elk
  verstuurd bericht toont of het verstuurd, afgeleverd, gelezen of mislukt is.
- **De melder hoort vanzelf wat er gebeurt** (Boaz, 10-12-2026): vastgelegd als
  melding, opgepakt, iemand onderweg, afgehandeld, heropend, samengevoegd. Een
  korte vaste tekst, zonder namen, afloop of notities. Ook op de meldpagina-chat.
  Buiten het 24-uursvenster zonder sjabloon gaat het niet, en dat staat dan als
  "niet aangekomen" in de meldkamer (`services/api/sak_api/melder.py`).
- Elk bericht van Meta wordt gecontroleerd op de handtekening (app secret);
  zonder geldige handtekening wordt het geweigerd.
- Anonimiseren (na 3 maanden) wist telefoonnummer, naam en
  persoonsgegevens in de tekst, net als bij de meldpagina.

## Vanuit de meldkamer (14-12-2026)

Boaz: *"in gesprekken een gesprek kunnen starten met een whatsapp nummer
vanuit de meldkamer"*, *"de meldkamer moet ook automatische berichten
sturen"*, en *"taken kunnen toewijzen via whatsapp aan personeel,
organisatie, schoonmaak of dat soort groepen en medewerkers"*. Code:
`services/api/sak_api/whatsapp_taken.py`, scherm: `apps/suite/src/sak/Gesprek.tsx`.

- **Gesprekken → Nieuw**: een nummer, een contact, of (bij een melding) de
  melder die zijn nummer gaf. Loopt er al een gesprek met dat nummer, dan komt
  het bericht daarin.
- **Gesprekken → Contacten**: wie taken via WhatsApp mag krijgen, per
  evenement, met een groep (de werkplekken plus Organisatie en Overig). Alleen
  met toestemming: de centralist vinkt aan dat de persoon het goedvond, of de
  medewerker zet het zelf aan in de app ("Taken ook via WhatsApp krijgen?").
  STOP terugsturen meldt af. Het scherm toont alleen de laatste vier cijfers.
- **Gesprekken → Taken**: een taak aan personen en/of hele groepen. Elke
  persoon krijgt de knoppen **Ik pak het op**, **Klaar** en **Lukt niet**; ook
  "ok", "klaar", "lukt niet" of 1, 2, 3 getypt werkt. De meldkamer ziet per
  persoon de stand (Lukt niet is goud). Elke taak hoort bij een melding; een
  losse taak wordt een nieuwe melding, soort Taak. Heeft iemand ook een
  SAK-account in het evenement, dan is het ook een gewone opdracht en loopt die
  mee (Ontvangen, Afgerond). Zet de meldkamer een gewone opdracht uit naar
  iemand die WhatsApp aanzette, dan krijgt hij die ook via WhatsApp.
  Intrekken stuurt een bericht.
- **Automatisch**: ontvangstbevestiging bij een nieuw gesprek van buiten (aan
  en tekst in Beheer → WhatsApp, standaard aan), "Genoteerd" op een
  taakantwoord, en bericht bij intrekken en afmelden. Statusupdates aan
  melders deed `melder.py` al.

### Sjablonen (nodig voor nieuw gesprek en taken)

WhatsApp laat je iemand die de laatste 24 uur niets stuurde alleen bereiken
met een sjabloon dat Meta goedkeurde. Dat geldt dus voor elk nieuw gesprek en
voor de meeste taken. SAK vraagt zijn eigen sjablonen aan:

| naam | tekst | knoppen | waarvoor |
|---|---|---|---|
| `sak_bericht` | Bericht van de meldkamer: {{1}} … Je kunt hier gewoon antwoorden. | geen | nieuw gesprek, elk ander bericht |
| `sak_taak` | Nieuwe taak van de meldkamer: {{1}} / Plek: {{2}} … | Ik pak het op, Klaar, Lukt niet | taken |
| `sak_gesprek` | Hallo, hier de meldkamer van de beveiliging bij {{1}}. {{2}} … Je kunt gewoon antwoorden op dit bericht. | geen | nieuw gesprek (evenement + tekst); met antwoordknoppen blijft het `sak_bericht` |
| `sak_inzet` | Verzoek van de beveiliging bij {{1}}: {{2}} / Plek: {{3}} … | Ik kom eraan, Afgehandeld, Kan niet | extern personeel vragen om te komen |
| `sak_dienst` | Je wordt verwacht bij {{1}}: {{2}} / Meld je bij: {{3}} … | Ik ben er, Ik kom later, Lukt niet | extern of ingehuurd personeel melden voor een dienst |
| `sak_info` | Informatie van de meldkamer: {{1}} … Vragen? Antwoord gewoon op dit bericht. | geen | Info (informatie doorgeven) |
| `sak_status` | Update over je melding bij de beveiliging: {{1}} … Is er nog iets? Stuur gerust een bericht. | geen | statusupdates aan melders |

Is `sak_info` of `sak_status` (nog) niet goedgekeurd, dan gaat het via
`sak_bericht`. Meta weigert een sjabloon dat met een invulveld begint of
eindigt; daarom staat er altijd tekst omheen.

1. Op de Systeempagina bij Meta: **WhatsApp Business-account-id (WABA)**
   invullen (WhatsApp Manager → Accountoverzicht, of Business Settings →
   WhatsApp-accounts).
2. Beheer → WhatsApp → Sjablonen → **Aanvragen bij Meta**. Meta keurt
   categorie Utility meestal binnen minuten tot een dag goed.
3. **Stand vernieuwen** tot beide "goedgekeurd" zijn. Een ingevuld
   `WHATSAPP_SJABLOON` gaat voor bij gewone berichten.

Zonder goedgekeurd sjabloon weigert "Nieuw gesprek" met die uitleg, en staat
een taak er wel, met "niet aangekomen" en de reden. Bij Twilio maak je het
sjabloon zelf (Content SID); taken gaan daar als genummerd lijstje.

### Op het feest: geen 112 (Boaz, 15-12-2026)

Het nummer is alleen bemand als wij op het evenement zijn, dus wie het appt is
op het feest. Daar loopt het via de beveiliging, niet via 112. Daarom:

- **Ontvangstbevestiging**: zonder 112 ("Is het dringend? Zet erbij waar je
  bent, dan komen we naar je toe."). Migratie 035 vervangt de oude
  standaardtekst; een eigen tekst blijft staan.
- **Niet bemand**: hangt het nummer aan geen evenement (Beheer → WhatsApp →
  "geen"), dan leest niemand mee. Dan gaat er een antwoord mét 112 en het
  algemene politienummer terug, hooguit één keer per 12 uur per nummer. Het
  bericht zelf wordt niet bewaard (alleen een hash van het nummer, 12 uur).
- **Vaste tekst "Buiten ons evenement"** in elk gesprek: met 112, alleen met
  de hand, voor een melding van buiten.
- 112 blijft op de publieke site, en op de meldpagina bij een melding op straat
  (besluit 19).

### Automatische antwoorden en Info

- Beheer → WhatsApp → **Automatische antwoorden**: ontvangstbevestiging en
  niet bemand (aan/uit en tekst), en de **statusupdates aan melders** per stap
  (`{nr}` = meldingnummer; leeg of gelijk = de standaard). Die gelden ook voor
  de chat op de meldpagina.
- Meldkamer → Gesprekken → **Info**: één bericht aan personen en/of hele
  groepen, zonder knoppen. Het komt in het gesprek met elke persoon, dus een
  antwoord komt daar binnen. Per persoon zie je of het lukte.

### Extern personeel aansturen (Boaz, 15-12-2026)

Bij "Taak via WhatsApp" kies je de soort: **Taak** (zoals voorheen), **Inzetverzoek**
(politie, handhaving, straatcoach, inhuur: kun je komen?) of **Melden voor dienst**.
Zelfde stappen in SAK (Opgepakt, Afgerond, Lukt niet), maar met de knoppen en
woorden van die soort; de meldkamer ziet "Komt eraan", "Is er" enz. "1", "2", "3"
terug is de eerste, tweede, derde knop. Melden voor een dienst wordt geen opdracht
in de SAK-app.

### Geheugen: gesprekken blijven bestaan (Boaz, 15-12-2026)

*"Zolang een gesprek bewaard is of open staat, niet is verwijderd of het
evenement nog loopt moet het gesprek ook blijven bestaan. De WhatsApp-gesprekken
moeten ook in de rapportages komen."* Code: `BESTAAT` in `gesprek.py`, migratie 037.

- **Sluiten** haalt een gesprek niet meer weg. Het staat onder **Gesloten** in
  Gesprekken, zolang het evenement loopt (Beheer → Opdrachten: Actief).
  Schrijft hetzelfde nummer weer, dan gaat **datzelfde gesprek** open, met alles
  wat er al in stond. Met de hand: **Weer openen**.
- **Bewaren** (punaise): het gesprek blijft staan, ook als het gesloten is en
  het evenement voorbij. Appt die persoon bij een volgend evenement, dan begint
  daar een nieuw gesprek met de bewaarde erboven ("Eerdere gesprekken met dit
  nummer"). De bewaartermijn blijft gelden: na de termijn wist anonimiseren
  nummer, naam en persoonsgegevens, ook van een bewaard gesprek.
- **Verwijderen**: weg uit de meldkamer; een nieuw bericht begint een nieuw
  gesprek. De berichten blijven bestaan (append-only) en staan in het rapport,
  gemarkeerd "uit de meldkamer verwijderd". Een gesprek bij een melding hoort
  bij die melding en is niet te verwijderen.
- **Rapport**: het beveiligersrapport en het dienstrapport hebben een sectie
  "Gesprekken: WhatsApp en meldpagina", woord voor woord met tijd, wie, en of
  het aankwam; elk bericht staat ook in de tijdlijn, en bij de melding staat een
  verwijzing. Knop **Gesprekken exporteren (CSV)**. Een nummer alleen met de
  laatste vier cijfers. Het klantrapport krijgt geen gesprekken.
- **Bewaarplicht** (besluit 18): het dienstrapport legt bij het sluiten de
  gesprekken woord voor woord vast, en dat blijft zo. Alleen de live weergave
  (meldkamer en het lopende beveiligersrapport) volgt de bewaartermijn.

## Klaar voor de volgende stap

De AI-stap (aparte draad): berichten lezen en een vooraf ingevulde melding
voorstellen. `gesprek.indelen` neemt soort, prioriteit en locatie al aan; de
statusupdate terug aan de melder doet `melder.py`.

## Nog niet gebouwd, bewust

- **Foto's en spraakberichten** tonen: SAK zegt nu eerlijk dat er een foto
  kwam, en vraagt om tekst.
- **Contacten opruimen na het evenement**: een contact blijft tot hij afmeldt.
- **AVG**: Meta wordt verwerker van berichten. Neem WhatsApp op in de
  verwerkersovereenkomst/DPIA en in de privacytekst van de meldpagina vóór je
  het nummer bekendmaakt. Personeel dat taken via WhatsApp krijgt hoort daar
  nu ook bij.
