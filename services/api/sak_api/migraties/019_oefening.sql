-- Generale repetitie (pilot, 08-12-2026): een oefenscenario stuurt over een
-- gekozen tijd realistische meldingen naar de meldkamer, alsof ze via de
-- meldpagina binnenkomen. De tekst begint altijd met "OEFENING".
create table sak.oefening (
  id          uuid primary key,
  project_id  uuid not null references ssot.project(id),
  gestart     timestamptz not null default now(),
  door        uuid not null references auth.gebruiker(id),
  duur_min    int not null check (duur_min between 5 and 180),
  gestopt     jsonb
);
create table sak.oefen_stap (
  id          uuid primary key,          -- wordt ook het id van de melding: dubbel versturen kan niet
  oefening_id uuid not null references sak.oefening(id),
  tijd        timestamptz not null,
  sub         text not null,
  locatie     text not null,
  tekst       text not null,
  verstuurd   timestamptz
);
create index oefen_stap_open on sak.oefen_stap (tijd) where verstuurd is null;
