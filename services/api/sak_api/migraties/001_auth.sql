-- Eén Postgres, schema per domein (docs/handoff/suite/02-repo-en-infra.md).
-- Dit is het eerste: wie mag erin.

create schema if not exists auth;
create schema if not exists audit;

create table auth.gebruiker (
  id               uuid primary key,
  naam             text not null,
  email            text not null,
  wachtwoord_hash  text not null,
  -- null = tweestaps nog niet ingesteld. Het pakket wil TOTP voor iedereen,
  -- maar het eerste account moet het kunnen inrichten.
  totp_geheim      text,
  -- Rollen PER PROGRAMMA: een programma zonder rol verschijnt niet op de
  -- keuze (suite/00-suite-start.md). {"sak": "meldkamer", "phylax": "onderzoeker"}
  rollen           jsonb not null default '{}'::jsonb,
  mislukt          integer not null default 0,
  geblokkeerd_tot  timestamptz,
  aangemaakt       timestamptz not null default now()
);
create unique index gebruiker_email_uniek on auth.gebruiker (lower(email));

-- Sessies staan in de database, niet in een getekend koekje: alleen zo kan
-- "Afmelden" op het accountscherm een ander toestel echt uitloggen.
create table auth.sessie (
  token_hash    text primary key,          -- sha256 van het koekje; het koekje zelf bewaren we niet
  gebruiker_id  uuid not null references auth.gebruiker(id) on delete cascade,
  stap          text not null check (stap in ('twofa', 'klaar')),
  aangemaakt    timestamptz not null default now(),
  laatst_actief timestamptz not null default now(),
  verloopt      timestamptz not null,
  apparaat      text not null default '',
  ip            text not null default ''
);
create index sessie_gebruiker on auth.sessie (gebruiker_id);

-- Append-only. Geen update, geen delete: dat wordt hieronder afgedwongen,
-- niet alleen afgesproken.
create table audit.log (
  id            bigserial primary key,
  tijd          timestamptz not null default now(),
  gebruiker_id  uuid,
  actie         text not null,
  details       jsonb not null default '{}'::jsonb,
  ip            text not null default ''
);
create function audit.weiger_wijziging() returns trigger language plpgsql as $$
begin
  raise exception 'audit.log is append-only';
end $$;
create trigger log_append_only before update or delete on audit.log
  for each row execute function audit.weiger_wijziging();
