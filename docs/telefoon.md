# Telefoonlijn aansluiten

Boaz, 13-12-2026: "ik wil eigenlijk kijken of ik niet een telefoon lijn kan
opzetten tijdens het evenement voor extra ondersteuning. en die moet uiteraard
ook het systeem in". 24-12-2026: live transcriberen van de telefoon.

De code staat in `services/api/sak_api/telefoon.py`. Zolang er geen lijn **aan**
staat (Beheer → Koppelingen → Telefoonlijn), hoort een beller alleen dat het
nummer nu niet bemand is (met 112), en bewaart SAK niets.

## Hoe het loopt

1. Iemand belt **085 369 8368** (bij CheapConnect).
2. CheapConnect schakelt door naar **Twilio** (zie de twee routes hieronder).
3. Twilio vraagt SAK wat er moet gebeuren (`POST /api/telefoon/twilio`). SAK zegt:
   begroeting (met 112 en dat het gesprek wordt uitgeschreven), doorschakelen
   naar de nummers van de meldkamer (gaan tegelijk over), en wie niet binnen de
   belduur opneemt: voicemail.
4. Tegelijk stuurt Twilio het geluid live naar SAK (`wss://…/api/telefoon/stroom`,
   Media Streams). SAK knipt het bij elke stilte in stukjes per kant (beller /
   meldkamer) en laat ze uitschrijven door **dezelfde spraakherkenner als het
   portoverkeer** (Systeem → Spraakherkenning). Een paar seconden na elke zin staat
   de tekst in de meldkamer.
5. In de meldkamer onder **Gesprekken** staat elke beller als gesprek (kanaal
   telefoon), net als WhatsApp: wie opnam, hoe lang, gemist of voicemail, en de
   uitgeschreven zinnen in goud (een machine schreef ze; controleer ze) met een
   afspeelknop. De centralist deelt het in als melding (bron en kanaal
   *telefoon*), informatie of los bericht. Staat de AI-agent aan voor het
   evenement, dan krijgt een telefoongesprek ook een voorstel.

Valt de geluidsstroom weg of staat de herkenner uit, dan loopt het gesprek
gewoon door. De meldkamer ziet dan "geen geluid ontvangen" of "(spraak, niet
uitgeschreven)": nooit een lege plek die eruitziet als "niets gezegd".

## Route A (voorkeur): CheapConnect → Twilio via SIP

Werkt alleen als je bij CheapConnect onder **Follow me (doorschakeling)** een
SIP-adres kunt invullen in plaats van een telefoonnummer. Kosten: CheapConnect
niets (internet), Twilio ongeveer $0,004/min binnen plus $0,024/min voor het
doorschakelen naar een Nederlands 06-nummer.

1. Twilio Console → **Voice → Manage → SIP domains** → nieuw domein, bijvoorbeeld
   `sak-sineregno.sip.twilio.com`.
2. Bij dat domein, **Voice Configuration → A call comes in**:
   `https://sak-4oh2.onrender.com/api/telefoon/twilio`, methode POST.
   **Call status changes**: `https://sak-4oh2.onrender.com/api/telefoon/twilio/status`.
3. **Authentication**: Twilio neemt alleen SIP aan van adressen die je kent. Vraag
   CheapConnect welke IP-adressen hun doorschakelingen gebruiken en zet die in een
   **IP Access Control List** bij het domein.
4. CheapConnect-portal → het 085-nummer → type **Alleen doorschakelen** → Follow
   me: `sip:+31853698368@sak-sineregno.sip.twilio.com`.
5. **Nummerweergave**: Twilio mag bij het doorschakelen alleen een nummer tonen dat
   van jou is. Twilio Console → Phone Numbers → **Verified Caller IDs** → voeg
   +31 85 369 8368 toe (Twilio belt het nummer met een code: zet de Follow me even
   op je eigen 06). Vul daarna op de Systeempagina bij Twilio
   **Nummerweergave bij doorschakelen** in: `+31 85 369 8368`.

## Route B: CheapConnect → een Twilio-nummer

Als CheapConnect geen SIP-adres toestaat. CheapConnect rekent dan het
doorschakelen als een gewoon gesprek (€0,0238/min naar een vast nummer).

1. Koop bij Twilio een nummer met Voice. Een Nederlands nummer vraagt een
   **bundle** (Phone Numbers → Regulatory Compliance: Netherlands, National,
   Individual, met ID en adresbewijs). Niet de "mobiele" 0970-nummers: daar mag
   je niet gewoon mee bellen.
2. Bij dat nummer: **A call comes in** en **Call status changes** zoals bij route A.
3. CheapConnect → Follow me → het Twilio-nummer.
4. Zet in Beheer → Telefoonlijn bij **Nummer** het **Twilio-nummer** (dat is wat
   Twilio als "To" meegeeft). Nummerweergave: het Twilio-nummer zelf.

## In SAK (beide routes)

1. Twilio-account **opwaarderen** (een proefaccount speelt een Engelse proeftekst af
   en belt alleen geverifieerde nummers).
2. Systeem → Twilio: **Account SID** en **Auth token** (staan er misschien al
   voor WhatsApp). Optioneel **Stem van de begroeting** (leeg = Polly.Ruben).
3. Systeem → Spraakherkenning: dezelfde als voor het portoverkeer.
4. Beheer → Koppelingen → **Telefoonlijn**: nummer, evenement, de nummers waar hij
   naar doorschakelt (met een naam, zodat de meldkamer ziet wie opnam), belduur,
   voicemail, eventueel een eigen begroeting. Vink **Aan** aan en sla op.
5. Bel zelf. In de meldkamer staat het gesprek meteen onder Gesprekken.

Twilio → Voice → **Geo permissions**: Nederland (vast en mobiel) moet aan staan,
anders kan Twilio niet doorschakelen naar een 06.

## Wat het kost (Twilio-prijzen oktober 2026, controleer)

- Binnenkomend: via SIP $0,004/min, via een Twilio-nummer $0,0202/min.
- Doorschakelen naar een Nederlands 06: $0,0241/min.
- Geluidsstroom (Media Streams): $0,0044/min.
- Uitschrijven: wat je spraakherkenner kost (OpenAI gpt-4o-transcribe ongeveer
  $0,006/min, of gratis met Whisper op de eigen laptop).
- Voicemail: de opname bij Twilio gooit SAK meteen weg; SAK heeft het geluid al uit
  de stroom.

## Privacy

- De begroeting zegt dat het gesprek wordt uitgeschreven. Een eigen begroeting moet
  dat ook zeggen. Neem de telefoonlijn op in de DPIA.
- Fragmenten afspelen kan alleen de meldkamer (beheerder, centralist), en elk
  afspelen staat in het logboek.
- Anonimiseren (na de bewaartermijn) wist de opnames, de tekst en het nummer van
  de beller; tijden en uitkomst blijven voor de statistiek. Hoe lang de opnames
  precies blijven is, net als bij het portoverkeer, nog OPEN (#13 in
  `docs/beslissingen.md`).

## Nog niet gebouwd, bewust

- Opnemen in de browser van de meldkamer (headset) in plaats van doorschakelen naar
  een telefoon.
- Een keuzemenu ("toets 1 voor EHBO").
- Terugbellen vanuit SAK.
