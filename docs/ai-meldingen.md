# AI-voorstel voor meldingen

Plan: https://claude.ai/artifact/95CaZ8ygMVjcbttTmuVfqF (14-12-2026). Kort: een
binnenkomend bericht krijgt een ingevuld voorstel voor een melding; de
centralist controleert en zet uit. De AI maakt niets aan en verstuurt niets.

## Waar we staan: fase 1 en 2 (stille test)

Nog geen voorstellen in de meldkamer. Er is:

| bestand | wat |
|---|---|
| `services/api/sak_api/taalmodel.py` | de laag: berichten erin, vast formulier eruit; pseudonimiseren en `nazorg` (niets verzinnen, prioriteit nooit onder de soort) |
| `services/api/sak_api/ai_proef.py` | de stille test: drie modellen op de testset, uitslag als tabel |
| `services/api/ai/testset.json` | 300 verzonnen berichten: generale repetitie, WhatsApp, portolog, eigen waarneming, lastige gevallen, en (16-12) straattaal, studentenafko's, jargon, drama, vage plekken, dronken typen, Engels, berichten in stukjes, en studentenapp gemengd (straattaal + afko's + spelfouten door elkaar). Elk met `stijl` en `deel` (oefen/toets) |
| `services/api/sak_api/ai_beheer.py` | de stille test vanaf de Systeempagina, op de server zelf |

Het voorstel kiest de **soort uit de soortenlijst van het project** (`soorten.lijst`,
met de standaardprioriteit van de opdrachtgever), dezelfde lijst waaruit de
meldkamer nu kiest. De incidentontologie (`ontologie.json`) komt pas bij incidenten.

## Een AI-agent aansluiten (Beheer > Systeem > AI-agent)

De beheerder kiest een aanbieder en een model en vult de sleutel in (versleuteld
opgeslagen, zoals de WhatsApp-sleutels). Elke aanbieder zit achter dezelfde laag
(`taalmodel.maak()`), dus wisselen is een keuze op de pagina, geen code.

| aanbieder | waar het bericht verwerkt wordt | sleutel |
|---|---|---|
| Anthropic (Claude) | VS / wereldwijd | `ANTHROPIC_API_KEY` |
| OpenAI | VS | `OPENAI_API_KEY` |
| Mistral | EU (Frankrijk) | `MISTRAL_API_KEY` |
| Google Gemini | wereldwijd | `GEMINI_API_KEY` |
| Eigen adres | waar die server staat (bijv. eigen laptop of EU-cloud) | `AI_EIGEN_SLEUTEL` + `AI_EIGEN_ADRES` |

Alles behalve Anthropic gaat via de gangbare vorm `/chat/completions` met een
vast JSON-formulier; zo werkt ook elke eigen server die die vorm spreekt
(vLLM, Ollama, Azure, een EU-cloud).

- **Testen** stuurt één oefenbericht en toont wat het model ervan maakt.
- **Stille test starten** (beheerder, na ontgrendelen) draait de hele testset
  op de server: de drie Claude-modellen als de Anthropic-sleutel er staat, plus
  het gekozen model van een andere aanbieder. Uitslag, keuze en verslag staan
  daarna op de pagina en in het logboek. Er komt niets in de meldkamer.

## De test draaien vanaf de opdrachtregel

```bash
cd services/api
pip install -r requirements.txt
export ANTHROPIC_API_KEY=...          # of: ant auth login
python -m sak_api.ai_proef overzicht  # de testset als tabel, om na te lopen
python -m sak_api.ai_proef draai      # Haiku 5.5, Sonnet 5.5, Opus 5.5; uitslag in ai/uitslag/
```

Kosten van één volledige run (300 berichten × 3 modellen): enkele dollarcenten
tot hooguit een paar dollar. `ai/uitslag/` staat niet in git.

## De regels van de uitslag

- Oefen en toets: de werkinstructie schrijf je met het **oefendeel** ernaast. Poort en
  keuze tellen alleen het **toetsdeel**; anders meet je je eigen spiekbriefje. Het
  verslag laat per stijl zien waar een model struikelt, en oefen tegen toets.

- Poort naar fase 3: soort en plek goed in minstens 9 van de 10 meldingen, en
  geen enkele P1 gemist.
- Keuze van het model (Boaz 14-12: "het model dat het vaakst klopt, maar het
  verschil moet significant zijn"): een duurder model wint alleen als het
  minstens 5 per 100 berichten vaker alles goed heeft én de tekentoets p < 0,05
  geeft. Anders het goedkopere.
- In de test staat de terugval naar een ander model bij een weigering bewust
  uit: dan meten we het model zelf. Een weigering telt als fout.

## Inleren (Boaz 15-12: "instructie + leren van correcties")

Op dezelfde plek, onder **Inleren**, per project:

- **Werkinstructie**: gewone taal van de beheerder (wat de soorten hier
  betekenen, bijnamen van plekken, wat altijd P1 is), hooguit 4000 tekens. Gaat
  mee in het vaste deel van elke vraag (`taalmodel.systeem`). Oud en nieuw staan
  in het logboek (`systeem.ai_instructie`).
- **Voorbeelden**: wat de meldkamer zelf indeelde, dus een label van een mens.
  Een ingedeelde WhatsApp (soort, plek en prioriteit zoals ze nú op de melding
  staan), en een meldpagina-melding waarvan de meldkamer de soort veranderde.
  Gelezen uit `sak.gesprek` en `sak.melding` (ids, geen kopie);
  geanonimiseerd telt niet. De beheerder kan een voorbeeld uitzetten
  (`sak.ai_voorbeeld_uit`, migratie 038).
- Per bericht gaan de vijf voorbeelden mee die er het meest op lijken
  (gedeelde woorden, `taalmodel.kies_voorbeelden`). Geen enkel gedeeld woord:
  geen voorbeeld.
- **Stille test met het project**: vink het project aan. Dan gaan de
  werkinstructie en voorbeelden mee, en tellen de voorbeelden die in de lijsten
  van de testset passen ook als testbericht (zonder zichzelf als voorbeeld).
  Zo groeit de testset vanzelf. Let op: dat zijn echte berichten; ze gaan zonder
  telefoonnummer, e-mailadres en naam van de melder naar de aanbieder.
- Een eigen model trainen (ML) pas na de pilot, als er een paar honderd
  voorbeelden zijn.

## Testset aanvullen (16-12)

Onder **Testset aanvullen** op Systeem > AI-agent vult de beheerder zelf
testberichten in: de tekst (elke regel een los appje), kanaal, indeling, soort,
plek, prioriteit, stijl, oefen of toets, en waarom dat het goede antwoord is.
Dezelfde regels als de meldkamer: soort en plek uit de lijsten van de testset,
prioriteit nooit onder de standaard van de soort. Opgeslagen in
`sak.ai_testbericht` (migratie 039), elke toevoeging en verwijdering in het
logboek (`systeem.ai_testbericht`). Ze tellen mee in de volgende stille test
(`ai_testset.aanvullen`). Alleen verzonnen berichten: geen echte namen of nummers.

**Een lijst plakken** (Boaz 16-12: een sjabloon dat hij met Google/Gemini
invult). Het sjabloon staat in Google Drive ("SAK testset sjabloon", tabbladen
Uitleg, Testberichten, Lijsten; kopie in project-files
`ai-meldingen/SAK testset sjabloon.xlsx`, Gemini-opdracht in
`ai-meldingen/gemini-opdracht.txt`). Rijen uit Google Sheets (tabs) of CSV met
de kopregel `bericht, kanaal, indeling, soort, plek, prioriteit, stijl, deel,
opmerking`, of een JSON-lijst, gaan naar `POST /api/sak/systeem/ai/testset/plak`.
Eerst controleren (`toevoegen: false`): per bericht wat niet klopt, met dezelfde
regels als hierboven; soort mag op naam, plek zonder hoofdletters. Daarna gaan
alleen de goede rijen erin; wat al in de testset staat wordt overgeslagen.
Meerdere appjes in één cel: scheiden met ` // ` of ` | `. Gemini verzint, de
beheerder bepaalt het goede antwoord: elke rij nalopen.

## AI-voorstel in de meldkamer (17-12)

Boaz 17-12: "ik wil dat de ai nu al meldingen voorstelt", eerst in de Sine
Regno-oefenomgeving. `ai_voorstel.py`, migratie 040.

- Aan of uit per evenement: Systeem > AI-agent > Inleren > "AI-voorstellen in
  de meldkamer" (`sak.ai_project`, standaard uit, logboek `systeem.ai_voorstellen`).
- Een lus (elke 3 s, los van de postbode) pakt open WhatsApp-gesprekken zonder
  indeling, zodra het laatste bericht 4 s oud is (stukjes eerst laten binnenkomen),
  en vraagt het model van de Systeempagina om een voorstel. Context: soorten van het
  evenement met hun standaardprioriteit, plekken = locaties die de meldkamer hier al
  gebruikte, open meldingen (dubbel), werkinstructie en voorbeelden. Naam en
  nummers gaan er niet in (pseudonimiseer).
- Goud in Gesprekken: soort · plek · prioriteit, samenvatting, citaat per veld,
  wat ontbreekt, en een vervolgvraag in een vak dat de centralist kan aanpassen en
  met één klik stuurt. "Neem over" vult "Nieuwe melding" in; de centralist maakt de
  melding. Kwam er daarna nog een bericht, dan staat er dat er een nieuw voorstel komt.
- Geen voorstel (geen sleutel, storing, maandlimiet $25 voor alle evenementen samen):
  grijs, met de reden, en de meldkamer deelt in zoals altijd.
- Wat de centralist anders koos, staat bij het voorstel (`afwijking`); de melding
  draagt het id van het voorstel in de logregel `binnengekomen`.

## Voorstellen uit meer bronnen, aanpassen en valse meldingen (18-12)

Boaz: "zodat ik kan laten zien dat er voorstelmeldingen worden gedaan vanuit whatsapp",
ook bij de meldpagina's, voorstellen "direct on the spot" aanpassen, en grappenmakers
kunnen afwijzen "dan weet de ai ook dat dat niet met hem te maken heeft".

- **Goud bovenaan de meldingenlijst** (`AiVoorstellen.tsx`, `GET /api/sak/ai/voorstellen`):
  elk open voorstel dat een melding of aanvulling is. WhatsApp: *Maak melding* (één klik,
  met naam en nummer) of *Voeg toe aan M-…*. Meldpagina: *Neem over* zet soort, plek en
  prioriteit van de melding. Altijd ook *Pas aan*, *Niet nodig* en *Valse melding*. Staan
  de voorstellen uit voor het evenement, dan zegt de strook dat (geen lege plek).
- **Meldpagina-meldingen** (bron publiek) krijgen een voorstel als het evenement het aan
  heeft, alleen meldingen van na het aanzetten. In het detail staat het voorstel goud.
- **Hetzelfde nummer opnieuw**: een bericht na een afgehandelde melding begint een nieuw
  gesprek (het oude staat bij "Eerder"); na *los bericht* krijgen latere berichten weer een
  voorstel, met alleen die berichten (`sak.gesprek.ingedeeld`).
- **Aanpassen**: soort, plek en prioriteit vóór het overnemen. Wat anders is dan voorgesteld
  staat in `afwijking`, en de ingedeelde melding wordt een voorbeeld voor de volgende keer.
- **Valse melding**: op het voorstel, of via Afsluiten → *Afwijzen: valse melding (grap)*.
  Bij een meldpagina wordt de melding afgewezen met reden `vals`; bij WhatsApp blijft het
  gesprek (antwoorden kan) als los bericht. Daarna: rode regel "van dit nummer wees de
  meldkamer eerder N meldingen af als vals" bij elk nieuw voorstel van dat nummer (laatste
  90 dagen, laatste negen cijfers), het model krijgt diezelfde regel mee, en de valse
  meldingen staan als voorbeeld "afgewezen als valse melding". **Het model wijst zelf
  nooit af**: een mens beslist, ook bij een bekend nummer.
- **Portolog, later**: `ai_voorstel.vraag_voorstel(project, "porto", regels, kanaal="portofoon",
  bericht_ids=<regel-id's>)` werkt al (bron `porto`, test `test_de_kern_kent_ook_de_portolog…`).
  Wat nog moet zodra de live transcriptie er is (OPEN #13): een stuk log kiezen (glijdend
  venster), routine overslaan, en het voorstel tonen met de opname en de tijd.
