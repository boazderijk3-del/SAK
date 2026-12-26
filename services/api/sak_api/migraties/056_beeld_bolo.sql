-- BOLO op live beeld (Boaz 26-12-2026: "verstoppende agressoren opsporen binnen het evenement").
-- Een signalement staat een tijd uit; de beeldserver leest dan elke `interval_s` seconden één beeld
-- per live camera, en AI kijkt of het past. Geen gezichtsherkenning, geen huidskleur: het
-- model vergelijkt kleding en kenmerken. Een mens beoordeelt elke treffer (goud tot Klopt / Klopt niet).
create table sak.beeld_bolo (
  id            uuid primary key,
  project_id    uuid not null references ssot.project(id),
  vraag         text not null,
  -- Aanvullen tijdens het zoeken (Boaz 26-12): [{tijd, door, naam, tekst}], het signalement zelf blijft staan.
  aanvullingen  jsonb not null default '[]',
  reden         text not null check (reden in ('agressor', 'vermissing', 'incident')),
  bron_ids      uuid[],                            -- null: elke camera die meedoet met AI
  interval_s    integer not null default 5 check (interval_s between 2 and 60),
  tot           timestamptz not null,
  stand         text not null default 'loopt' check (stand in ('loopt', 'gestopt', 'verlopen', 'limiet')),
  fout          text not null default '',          -- waarom de AI nu niet meekijkt (storing), leeg = goed
  fout_op       timestamptz,
  laatst_bekeken timestamptz,
  -- Volgen (Boaz 26-12): na een mogelijke treffer kijkt de AI een tijd vaker, op alle camera's van
  -- de BOLO, zodat de meldkamer ziet waar hij heen loopt en collega's het kunnen nagaan.
  volgen_tot    timestamptz,
  model         text not null default '',
  kosten        numeric(10, 4) not null default 0,
  schatting     numeric(10, 4) not null default 0,
  melding_id    uuid references sak.melding(id),   -- de melding waar de treffers bij horen
  soort         text,                              -- of: de soort van de melding die de eerste "Klopt" maakt
  gemaakt_door  uuid not null references auth.gebruiker(id),
  gemaakt       timestamptz not null default now(),
  klaar_op      timestamptz,
  gestopt_door  uuid references auth.gebruiker(id)
);
create index beeld_bolo_loopt on sak.beeld_bolo (project_id) where stand = 'loopt';

-- Eén live beeld. `sleutel` = het kleine plaatje in de objectopslag; weg zodra het bekeken is,
-- behalve bij een treffer.
create table sak.beeld_bolo_beeld (
  id         uuid primary key,
  bolo_id    uuid not null references sak.beeld_bolo(id),
  bron_id    uuid not null references sak.beeld_bron(id),
  tijd       timestamptz not null default now(),
  sleutel    text not null,
  stand      text not null default 'gevraagd' check (stand in ('gevraagd', 'binnen', 'bekeken', 'mislukt', 'weg')),
  fout       text not null default ''
);
create index beeld_bolo_beeld_open on sak.beeld_bolo_beeld (bolo_id, bron_id, tijd desc);
create index beeld_bolo_beeld_binnen on sak.beeld_bolo_beeld (stand) where stand in ('gevraagd', 'binnen');

create table sak.beeld_bolo_treffer (
  id           uuid primary key,
  bolo_id      uuid not null references sak.beeld_bolo(id),
  beeld_id     uuid not null unique references sak.beeld_bolo_beeld(id),
  bron_id      uuid not null references sak.beeld_bron(id),
  tijd         timestamptz not null,
  gezien_tot   timestamptz,                        -- volgen: nog steeds gezien op deze camera, tot hier
  mate         text not null check (mate in ('sterk', 'mogelijk')),
  waarom       text not null default '',
  oordeel      text check (oordeel in ('klopt', 'klopt niet')),
  oordeel_door uuid references auth.gebruiker(id),
  oordeel_op   timestamptz,
  melding_id   uuid references sak.melding(id)
);
create index beeld_bolo_treffer_bolo on sak.beeld_bolo_treffer (bolo_id, tijd desc);
