-- Opdrachtgevers, projecten en meldingen (docs/handoff/sak/03-datamodel.md).
-- ssot = gedeeld door alle programma's; sak = alleen SAK.

create schema if not exists ssot;
create schema if not exists sak;

create table ssot.opdrachtgever (
  id          uuid primary key,
  -- Het eerste deel van de publieke URL: /{slug}/{project}.
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  naam        text not null,
  soort       text not null default '',
  aangemaakt  timestamptz not null default now()
);

create table ssot.project (
  id                uuid primary key,
  opdrachtgever_id  uuid not null references ssot.opdrachtgever(id),
  slug              text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  naam              text not null,
  type              text not null default '',
  status            text not null default 'Actief',
  aangemaakt        timestamptz not null default now(),
  unique (opdrachtgever_id, slug)
);

-- Operationele media (architectuur.md §3, soort 3): foto bij een melding,
-- logo, sfeerfoto. NIET de bewijskluis. Voor de pilot in Postgres, achter
-- de interface in sak_api/opslag.py; een objectopslag is één adapter verder.
create table sak.media (
  id          uuid primary key,
  mime        text not null,
  data        bytea not null,
  -- true = mag zonder login worden opgehaald (logo, sfeerfoto). Foto's bij
  -- een melding zijn NOOIT publiek.
  publiek     boolean not null default false,
  aangemaakt  timestamptz not null default now()
);

-- Thema van de publieke meldpagina, per opdrachtgever (09-publieke-meldpagina.md).
-- De sleutels staan als jsonb: de structuur is per klant gelijk, alleen de
-- waarden verschillen, en Beheer gaat ze straks bewerken.
create table sak.thema (
  opdrachtgever_id  uuid primary key references ssot.opdrachtgever(id),
  waarden           jsonb not null,
  logo_id           uuid references sak.media(id),
  sfeerfoto_id      uuid references sak.media(id)
);

create sequence sak.melding_nummer;

create table sak.melding (
  -- Het id maakt het TOESTEL (architectuur.md §4): opnieuw versturen na slecht
  -- bereik is dezelfde rij, geen tweede melding.
  id                uuid primary key,
  nummer            integer not null unique default nextval('sak.melding_nummer'),
  opdrachtgever_id  uuid not null references ssot.opdrachtgever(id),
  project_id        uuid not null references ssot.project(id),
  tijd              timestamptz not null default now(),
  voorval_tijd      timestamptz not null,
  bron              text not null check (bron in ('publiek', 'medewerker')),
  soort             text not null default '',          -- `sub`: de knop op de publieke pagina
  plaats            text check (plaats in ('club', 'onderweg')),
  geo_lat           double precision,
  geo_lng           double precision,
  door              uuid references auth.gebruiker(id), -- null bij publiek
  type              text not null,
  prioriteit        text not null check (prioriteit in ('P1', 'P2', 'P3')),
  locatie           text not null default '',
  tekst             text not null default '',
  foto_ids          uuid[] not null default '{}',
  status            text not null default 'Nieuw' check (status in ('Nieuw', 'In behandeling', 'Opgelost')),
  in_behandeling    jsonb,
  opgelost          jsonb,
  -- {"anon": true} of {"anon": false, "naam": .., "telefoon": ..}
  contact           jsonb not null default '{"anon": true}'::jsonb,
  incident_id       uuid,
  check ((geo_lat is null) = (geo_lng is null))
);
create index melding_project_tijd on sak.melding (project_id, tijd desc);
create index melding_open on sak.melding (opdrachtgever_id, status) where status <> 'Opgelost';

-- Logboek per melding, append-only: de stand in sak.melding is een afleiding,
-- dit is wat er werkelijk gebeurde en wie het deed (architectuur.md §2).
create table sak.melding_log (
  id          bigserial primary key,
  melding_id  uuid not null references sak.melding(id),
  tijd        timestamptz not null default now(),
  door        uuid references auth.gebruiker(id),
  actie       text not null,
  details     jsonb not null default '{}'::jsonb
);
create index melding_log_melding on sak.melding_log (melding_id, tijd);
create trigger melding_log_append_only before update or delete on sak.melding_log
  for each row execute function audit.weiger_wijziging();

-- Elke nieuwe of gewijzigde melding meldt zich op kanaal 'melding', zodat de
-- meldkamer hem binnen 2 s ziet (acceptatietest M2), ook als de melding bij
-- een ander API-proces binnenkwam (architectuur.md §4: LISTEN/NOTIFY).
create function sak.melding_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('melding', json_build_object('id', new.id, 'opdrachtgever', new.opdrachtgever_id)::text);
  return new;
end $$;
create trigger melding_notify after insert or update on sak.melding
  for each row execute function sak.melding_gewijzigd();
