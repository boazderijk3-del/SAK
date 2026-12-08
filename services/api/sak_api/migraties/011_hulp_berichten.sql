-- Hulpknoppen en berichten (Boaz, 08-12-2026; geen ontwerp in het pakket).
--
-- De hulpknoppen (rood, oranje, groen, sanitair, EHBO) zijn meldingen van een
-- medewerker: soort 'hulp-<knop>'. Daarvoor is geen nieuwe tabel nodig; wel
-- moet het toestel van de melder horen dat de meldkamer hem heeft opgepakt.
create function sak.hulp_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('opdracht', json_build_object('hulp', new.id, 'project', new.project_id)::text);
  return new;
end $$;
create trigger melding_hulp_notify after insert or update on sak.melding
  for each row when (new.soort like 'hulp-%') execute function sak.hulp_gewijzigd();

-- Berichten tussen meldkamer en personeel, ingericht als een P2000-lijst:
-- tijd, aan wie, tekst, eventueel een prioriteit. De meldkamer stuurt aan
-- iedereen, een groep of één persoon; personeel schrijft alleen terug naar de
-- meldkamer. Append-only: een bericht is verstuurd, ook als het fout was.
create table sak.bericht (
  id           uuid primary key,              -- gemaakt door het toestel: opnieuw versturen is hetzelfde bericht
  project_id   uuid not null references ssot.project(id),
  tijd         timestamptz not null default now(),
  van          uuid not null references auth.gebruiker(id),
  van_meldkamer boolean not null,
  aan          text not null check (aan in ('iedereen', 'groep', 'persoon', 'meldkamer')),
  aan_id       uuid,                          -- groep of persoon
  tekst        text not null check (length(tekst) between 1 and 1000),
  prioriteit   text check (prioriteit in ('P1', 'P2', 'P3')),
  check ((aan in ('groep', 'persoon')) = (aan_id is not null)),
  check (van_meldkamer or aan = 'meldkamer')
);
create index bericht_project_tijd on sak.bericht (project_id, tijd desc);
create trigger bericht_append_only before update or delete on sak.bericht
  for each row execute function audit.weiger_wijziging();

create function sak.bericht_nieuw() returns trigger language plpgsql as $$
begin
  perform pg_notify('bericht', json_build_object('id', new.id, 'project', new.project_id)::text);
  return new;
end $$;
create trigger bericht_notify after insert on sak.bericht
  for each row execute function sak.bericht_nieuw();
