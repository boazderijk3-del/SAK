-- Rapport onveilige situaties en de overdracht ervan (Boaz, 09-12-2026).
-- Elke uitdraai voor de organisatie ligt vast: wat erin stond, wat ermee
-- gebeurt, aan wie (ondernemer, organisator, bestuur) en wanneer. Zo is later
-- altijd terug te zien wie van de risico's op de hoogte is gebracht.
create sequence sak.overdracht_nummer;

create table sak.overdracht (
  id            uuid primary key,              -- gemaakt door de browser: opnieuw versturen is dezelfde uitdraai
  nummer        integer not null default nextval('sak.overdracht_nummer'),
  project_id    uuid not null references ssot.project(id),
  tijd          timestamptz not null default now(),
  door          uuid not null references auth.gebruiker(id),
  doel          text not null check (length(doel) between 1 and 100),
  toelichting   text not null default '' check (length(toelichting) <= 1000),
  aan_naam      text not null check (length(aan_naam) between 2 and 100),
  aan_functie   text not null default '' check (length(aan_functie) <= 100),
  aan_soort     text not null check (length(aan_soort) between 1 and 50),
  organisatie   text not null default '' check (length(organisatie) <= 200),
  hoe           text not null check (length(hoe) between 1 and 50),
  melding_ids   uuid[] not null,
  inhoud        jsonb not null,                -- het rapport zoals het is overgedragen
  ontvangen     timestamptz,
  ontvangen_door uuid references auth.gebruiker(id),
  ontvangen_notitie text not null default '' check (length(ontvangen_notitie) <= 500)
);
create index overdracht_project on sak.overdracht (project_id, tijd desc);
