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

## Eigen domein: securityassistancekit.nl

Besloten 14-12-2026. De naam op de site moet overeenkomen met de
WhatsApp-weergavenaam "SAK Security Assistance Kit": Meta controleert dat bij
de bedrijfsverificatie. Daarom staan "SAK" en "Security Assistance Kit" in de
kop, de paginatitel en bovenaan de voorpagina.

`render.yaml` zet `securityassistancekit.nl` bij de statische site
`veilig-uit-website`. Render voegt `www.` zelf toe en stuurt dat door naar het
hoofddomein. Is de site niet via de blauwdruk aangemaakt, voeg het domein dan
met de hand toe: Render → de statische site → Settings → Custom Domains →
Add Custom Domain. Dit raakt de SAK-server (`sak`) niet.

DNS bij de registrar (bron: render.com/docs/configure-other-dns):

| type | naam | waarde |
|---|---|---|
| A | `@` (hoofddomein) | `216.24.57.1` |
| CNAME | `www` | `<naam>.onrender.com` (de onrender-link van de statische site) |

- Ondersteunt de registrar ALIAS/ANAME op `@`, gebruik dat (naar de
  onrender-link) in plaats van het A-record.
- Haal alle AAAA-records en de parkeerpagina of doorstuurfunctie van de
  registrar weg; die zitten Render in de weg.
- Daarna in Render op **Verify**. Het certificaat (https) volgt vanzelf.

Kosten: custom domains tellen mee in de bundel van het Render-plan (Hobby: 2
inbegrepen, daarna $0,25 per maand per domein).
