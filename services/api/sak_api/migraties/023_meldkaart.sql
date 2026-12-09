-- Openbare meldkaart met drie niveaus (Boaz 09-12-2026):
--   1 rauw          binnengekomen zoals gemeld, door ons ingedeeld in een soort
--   2 verifieerbaar de melder liet naam en 06 achter, dus het is na te gaan
--   3 bevestigd     iemand van ons heeft het gecheckt en het klopt
-- "Verifieerbaar" wordt bij binnenkomst vastgelegd: na de bewaartermijn haalt
-- het anonimiseren het contact eraf, en dan mag het niveau niet terugvallen.
alter table sak.melding add column verifieerbaar boolean not null default false;
alter table sak.melding add column bevestigd jsonb;  -- {id, naam, tijd}
update sak.melding set verifieerbaar = true where contact->>'anon' = 'false';
create index melding_kaart on sak.melding (tijd) where bron = 'publiek' and geo_lat is not null;

-- Contactformulier van de publieke website: belangstellenden en lanceerpartners.
-- Geen meldingen: die gaan via de meldpagina.
create table sak.contactbericht (
  id           uuid primary key default gen_random_uuid(),
  tijd         timestamptz not null default now(),
  naam         text not null check (length(naam) between 1 and 100),
  organisatie  text not null default '' check (length(organisatie) <= 100),
  rol          text not null default '' check (length(rol) <= 40),
  email        text not null check (length(email) between 3 and 200),
  telefoon     text not null default '' check (length(telefoon) <= 30),
  bericht      text not null check (length(bericht) between 1 and 2000),
  gelezen      jsonb  -- {id, naam, tijd}
);
create index contactbericht_tijd on sak.contactbericht (tijd desc);
