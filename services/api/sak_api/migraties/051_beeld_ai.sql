-- Zoeken met AI in opgeslagen camerabeeld (Boaz 24-12-2026: "ik moet de pitch en presentaties
-- wel doen met opslag en ai zoeken"). Standaard uit per evenement. Geen gezichtsherkenning:
-- het model krijgt losse, verkleinde beelden en een omschrijving van kleding en kenmerken, en
-- een mens beoordeelt elke treffer. Voorstel: https://claude.ai/artifact/SMjdpwF1dQCHUy3V3uJd2b
alter table sak.beeld_project add column ai_aan boolean not null default false;

create table sak.beeld_zoek (
  id            uuid primary key,
  project_id    uuid not null references ssot.project(id),
  soort         text not null check (soort in ('zoek', 'beschrijf')),
  vraag         text not null default '',          -- het signalement of wat er gezocht wordt
  reden         text not null check (reden in ('vermissing', 'incident')),
  van           timestamptz not null,
  tot           timestamptz not null,
  interval_s    integer not null check (interval_s between 1 and 60),
  stand         text not null default 'beelden'
                check (stand in ('beelden', 'kijkt', 'klaar', 'mislukt', 'limiet', 'gestopt')),
  fout          text not null default '',
  model         text not null default '',
  kosten        numeric(10, 4) not null default 0,
  schatting     numeric(10, 4) not null default 0,
  beschrijving  jsonb,                             -- bij 'beschrijf': [{tijd, tekst}], concept
  twijfel       text not null default '',
  gevraagd_door uuid not null references auth.gebruiker(id),
  gemaakt       timestamptz not null default now(),
  klaar_op      timestamptz
);
create index beeld_zoek_project on sak.beeld_zoek (project_id, gemaakt desc);

-- Wat de beeldserver per camera moet uitlezen (één taak per bron per zoekopdracht).
create table sak.beeld_zoek_taak (
  id         uuid primary key,
  zoek_id    uuid not null references sak.beeld_zoek(id),
  bron_id    uuid not null references sak.beeld_bron(id),
  stand      text not null default 'wacht' check (stand in ('wacht', 'bezig', 'klaar', 'mislukt')),
  fout       text not null default '',
  begonnen   timestamptz
);
create index beeld_zoek_taak_wacht on sak.beeld_zoek_taak (stand) where stand in ('wacht', 'bezig');

-- Eén los beeld. `sleutel` = waar het kleine plaatje in de objectopslag staat; weg zodra het
-- bekeken is, behalve bij een treffer (dan blijft het tot de opname zelf weg is).
create table sak.beeld_zoek_beeld (
  zoek_id    uuid not null references sak.beeld_zoek(id),
  nr         integer not null,
  taak_id    uuid not null references sak.beeld_zoek_taak(id),
  bron_id    uuid not null references sak.beeld_bron(id),
  opname_id  uuid not null references sak.beeld_opname(id),
  seconde    numeric(8, 3) not null,              -- waar in die opname
  tijd       timestamptz not null,
  sleutel    text not null,
  stand      text not null default 'gepland' check (stand in ('gepland', 'bekeken', 'mislukt', 'weg')),
  primary key (zoek_id, nr)
);
create index beeld_zoek_beeld_open on sak.beeld_zoek_beeld (zoek_id) where stand = 'gepland';

create table sak.beeld_treffer (
  id           uuid primary key,
  zoek_id      uuid not null references sak.beeld_zoek(id),
  nr           integer not null,
  bron_id      uuid not null references sak.beeld_bron(id),
  opname_id    uuid not null references sak.beeld_opname(id),
  tijd         timestamptz not null,
  mate         text not null check (mate in ('sterk', 'mogelijk')),
  waarom       text not null default '',
  oordeel      text check (oordeel in ('klopt', 'klopt niet')),
  oordeel_door uuid references auth.gebruiker(id),
  oordeel_op   timestamptz,
  unique (zoek_id, nr)
);
