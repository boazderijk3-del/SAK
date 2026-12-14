# Systeem: sleutels van externe diensten

Beheer → **Systeem** (`/sak/systeem`), alleen voor de beheerder. Hier vul je de
sleutels en geheimen in waarmee SAK met andere diensten praat. Nu: WhatsApp
(aanbieder, sjabloon), Meta (WhatsApp Cloud API) en Twilio. Code:
`services/api/sak_api/sleutels.py`.

## Wat het doet

- **Hier ingevuld gaat vóór de serveromgeving.** Staat er hier niets, dan
  leest SAK dezelfde omgevingsvariabelen als voorheen. Niets ingevuld = niets
  veranderd; de live opzet breekt niet door deze pagina.
- **Geen herstart nodig.** Een nieuwe waarde is binnen 15 seconden in gebruik.
- **Versleuteld** met AES-256-GCM. De hoofdsleutel (`SAK_SLEUTEL`) staat alleen
  in de omgeving van de server, nooit in de database. Wie de database of een
  back-up heeft, heeft de geheimen niet. De naam van de sleutel zit in de
  versleuteling: een waarde naar een ander veld kopiëren levert niets op.
- **Erin, nooit meer eruit.** Een geheim toont hooguit de laatste vier tekens.
  Er is geen route die het teruggeeft.
- **Wijzigen vraagt de code uit je authenticator-app**, daarna tien minuten
  open. Vijf foute codes blokkeren het account een kwartier, net als bij
  inloggen.
- **Logboek**: elke wijziging, wissing, test en foute code staat in
  `audit.log`, zonder de waarde.
- **Test de verbinding** vraagt Meta of Twilio of de sleutels kloppen.
  Verstuurt niets.

## Hoofdsleutel

`render.yaml` laat Render `SAK_SLEUTEL` één keer zelf aanmaken (bij een
Blueprint-sync). Zonder Blueprint: Render → dienst `sak` → Environment →
`SAK_SLEUTEL` → Generate (minstens 32 tekens). Dat herstart de server: doe het
op een onderhoudsmoment.

Zonder hoofdsleutel toont de pagina een gouden balk en kan niets opslaan;
alles blijft uit de omgeving komen.

**Bewaar een kopie van de hoofdsleutel veilig** (wachtwoordkluis). Raakt hij
kwijt of verandert hij, dan zijn de hier ingevulde sleutels niet meer te lezen:
de pagina zegt dan per sleutel in rood "Niet te lezen", SAK valt terug op de
serverwaarde, en je vult ze opnieuw in.

## Kan de database even niet

Dan houdt SAK de laatst gelezen waarden en vult de rest aan uit de omgeving.
Nooit een storing door deze pagina.

## Een dienst toevoegen

Eén blok in `DIENSTEN` in `sleutels.py` (naam van de omgevingsvariabele,
label, geheim ja/nee, eventueel een patroon), en in de code die hem gebruikt
`sleutels.waarde("NAAM")` in plaats van `os.environ.get("NAAM")`.
