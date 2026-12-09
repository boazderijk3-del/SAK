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

-- Veilige havens (Boaz 09-12-2026): aangesloten zaken waar je altijd kunt
-- aankloppen. Er is in elk geval een portier, en meestal iemand met EHBO.
-- Op de openbare kaart alleen zolang ze open zijn.
create table sak.veilige_haven (
  id              uuid primary key default gen_random_uuid(),
  naam            text not null check (length(naam) between 2 and 100),
  adres           text not null check (length(adres) between 2 and 200),
  lat             double precision not null check (lat between -90 and 90),
  lng             double precision not null check (lng between -180 and 180),
  ehbo            boolean not null default false,  -- portier is altijd: dat is de voorwaarde
  openingstijden  jsonb not null default '{}',     -- {"vr": {"open": "22:00", "dicht": "04:00"}, ...}
  actief          boolean not null default true,
  gemaakt         timestamptz not null default now(),
  gewijzigd       timestamptz not null default now()
);
