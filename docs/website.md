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

Volgens `docs/handoff/sak/10-meldkaart.md`: blokken van ongeveer 150 × 150 m,
pas vanaf 3 meldingen, nooit een losse melding, geen tijden, namen of tekst.
Niet mee: afgewezen meldingen, "Iemand is onwel", oefenmeldingen.

Niveaus (Boaz 09-12-2026): 1 rauw, 2 verifieerbaar (melder liet naam en 06
achter; vastgelegd bij binnenkomst, zodat het anonimiseren het niet
terugzet), 3 bevestigd (`POST /api/sak/meldingen/{id}/bevestigen`).

Open: of bevestigde meldingen ooit als losse punt mogen (beslissing bij Boaz),
straatnamen bij blokken (geocoding, `beslissingen.md` #12), veilige havens.
