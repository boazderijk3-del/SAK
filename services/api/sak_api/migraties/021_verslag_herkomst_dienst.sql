-- Wensen van Boaz, 09-12-2026.

-- "Onderweg" op het meldformulier botste met de opdrachtstatus Onderweg.
update sak.melding set locatie = 'Op straat: ' || substr(locatie, 11) where locatie like 'Onderweg: %';

-- Verslag van een medewerker bij een opdracht: wat er gebeurde, wie
-- slachtoffer of dader was, of er nog iets moet gebeuren, en foto's (zoals
-- verwondingen). Ook "niets aan de hand, vervolg" is een verslag. De API kan
-- een verslag niet wijzigen; alleen het anonimiseren schoont het later.
create table sak.verslag (
  id            uuid primary key,              -- gemaakt door het toestel: opnieuw versturen is hetzelfde verslag
  opdracht_id   uuid not null references sak.opdracht(id),
  melding_id    uuid not null references sak.melding(id),
  project_id    uuid not null references ssot.project(id),
  tijd          timestamptz not null default now(),
  door          uuid not null references auth.gebruiker(id),
  niets         boolean not null default false,
  tekst         text not null default '' check (length(tekst) <= 4000),
  personen      jsonb not null default '[]',   -- [{rol, naam, omschrijving}]
  vervolg       boolean not null default false,
  vervolg_tekst text not null default '' check (length(vervolg_tekst) <= 1000),
  foto_ids      uuid[] not null default '{}'
);
create index verslag_melding on sak.verslag (melding_id, tijd);

-- Herkomst (chain of custody): elke foto krijgt een vingerafdruk, zodat later
-- vast te stellen is dat hij niet veranderd is.
alter table sak.media add column sha256 text;
update sak.media set sha256 = encode(sha256(data), 'hex') where sha256 is null;

-- Diensten: op een vaste locatie (een opdracht/project) een dienst openen en
-- sluiten. Bij sluiten wordt het rapport van die dienst vastgelegd, zoals het
-- toen was.
create table sak.dienst (
  id          uuid primary key,
  project_id  uuid not null references ssot.project(id),
  naam        text not null default '' check (length(naam) <= 100),
  geopend     timestamptz not null default now(),
  geopend_door uuid not null references auth.gebruiker(id),
  gesloten    timestamptz,
  gesloten_door uuid references auth.gebruiker(id),
  rapport     jsonb
);
create unique index dienst_een_open on sak.dienst (project_id) where gesloten is null;
create index dienst_project on sak.dienst (project_id, geopend desc);
