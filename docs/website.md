# De publieke website

`apps/website`: Home, Meldkaart, Werkwijzen, Veilig uit, Wat we bouwen,
Contact, Privacy. Voorstel en teksten: het document "Publieke website Veilig
Uit, Veilig Thuis: voorstel" (09-12-2026).

## Waarom een losse statische site

Boaz vroeg of de site SAK trager maakt. Daarom draait hij NIET in de container
van de meldkamer. Hij raakt SAK op twee plekken:

- `GET /api/kaart` (`sak_api/kaart.py`): de server rekent per filter één keer
  per vijf minuten uit; elke bezoeker krijgt dat antwoord. Zonder koekje, met
  `Access-Control-Allow-Origin: *`.
- `POST /api/contact` (`sak_api/contact.py`): met dezelfde rem per adres als
  de meldpagina. De beheerder leest de berichten via `GET /api/sak/contact`.

## De kaart en de drie niveaus

Blokken van ongeveer 150 × 150 m, zonder drempel: elke melding telt, direct (de kaart ververst om de vijf minuten) (`beslissingen.md` #15; wijkt af van de drempel van 3 in
`docs/handoff/sak/10-meldkaart.md`). Nooit een losse melding, tijd, naam of tekst.
Niet mee: afgewezen meldingen, "Iemand is onwel", oefenmeldingen.

Niveaus (Boaz 09-12-2026): 1 rauw, 2 verifieerbaar (melder liet naam en 06
achter; vastgelegd bij binnenkomst, zodat het anonimiseren het niet
terugzet), 3 bevestigd (`POST /api/sak/meldingen/{id}/bevestigen`).

Open: straatnamen bij blokken (geocoding, `beslissingen.md` #12), veilige havens.
