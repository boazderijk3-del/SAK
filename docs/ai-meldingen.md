# AI-voorstel voor meldingen

Plan: https://claude.ai/artifact/95CaZ8ygMVjcbttTmuVfqF (14-12-2026). Kort: een
binnenkomend bericht krijgt een ingevuld voorstel voor een melding; de
centralist controleert en zet uit. De AI maakt niets aan en verstuurt niets.

## Waar we staan: fase 1 en 2 (stille test)

Nog niets live. Er is alleen:

| bestand | wat |
|---|---|
| `services/api/sak_api/taalmodel.py` | de laag: berichten erin, vast formulier eruit; pseudonimiseren en `nazorg` (niets verzinnen, prioriteit nooit onder de soort) |
| `services/api/sak_api/ai_proef.py` | de stille test: drie modellen op de testset, uitslag als tabel |
| `services/api/ai/testset.json` | 101 berichten: generale repetitie, verzonnen WhatsApp, portolog, eigen waarneming, lastige gevallen |
| `services/api/requirements-ai.txt` | het pakket `anthropic`, alleen voor de test; de live server installeert het niet |

Het voorstel kiest de **soort uit de soortenlijst van het project** (`soorten.lijst`,
met de standaardprioriteit van de opdrachtgever), dezelfde lijst waaruit de
meldkamer nu kiest. De incidentontologie (`ontologie.json`) komt pas bij incidenten.

## De test draaien

```bash
cd services/api
pip install -r requirements-ai.txt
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
