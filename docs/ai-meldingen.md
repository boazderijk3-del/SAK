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
| `services/api/ai/testset.json` | 101 berichten: generale repetitie, verzonnen WhatsApp, portolog, eigen waarneming, lastige gevallen |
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

Kosten van één volledige run (101 berichten × 3 modellen): enkele dollarcenten
tot hooguit een paar dollar. `ai/uitslag/` staat niet in git.

## De regels van de uitslag

- Poort naar fase 3: soort en plek goed in minstens 9 van de 10 meldingen, en
  geen enkele P1 gemist.
- Keuze van het model (Boaz 14-12: "het model dat het vaakst klopt, maar het
  verschil moet significant zijn"): een duurder model wint alleen als het
  minstens 5 per 100 berichten vaker alles goed heeft én de tekentoets p < 0,05
  geeft. Anders het goedkopere.
- In de test staat de terugval naar een ander model bij een weigering bewust
  uit: dan meten we het model zelf. Een weigering telt als fout.
