-- Evenementendashboard (wens van Boaz, 08-12-2026; geen ontwerp in het pakket).

-- Algemene informatie per evenement: datum, open/dicht, adres, bijzonderheden.
alter table ssot.project add column info jsonb not null default '{}'::jsonb;

-- Instellingen per opdrachtgever die niet bij de publieke pagina horen.
-- Nu alleen de categorieën waarop personeel en meldkamer registreren.
create table sak.instelling (
  opdrachtgever_id uuid primary key references ssot.opdrachtgever(id),
  categorieen      jsonb not null default '[]'::jsonb
);

-- De categorie waaronder personeel of meldkamer een melding registreerde
-- (sleutel uit sak.instelling.categorieen). Publieke meldingen hebben er geen:
-- die tellen als "via de website" op grond van bron.
alter table sak.melding add column categorie text;
create index melding_project_categorie on sak.melding (project_id, categorie, tijd);

-- De teller aan de deur geeft om de zoveel minuten de TOTALEN door, zoals
-- de handklikker ze laat zien. Binnen = in - uit van de laatste regel.
-- Append-only: een verkeerde invoer verbeter je met een nieuwe regel.
create table sak.telling (
  id          bigserial primary key,
  project_id  uuid not null references ssot.project(id),
  tijd        timestamptz not null default now(),
  totaal_in   integer not null check (totaal_in between 0 and 100000),
  totaal_uit  integer not null check (totaal_uit between 0 and 100000),
  door        uuid references auth.gebruiker(id),
  bron        text not null default 'handmatig'      -- later: kaartverkoop
);
create index telling_project_tijd on sak.telling (project_id, tijd desc);
create trigger telling_append_only before update or delete on sak.telling
  for each row execute function audit.weiger_wijziging();

create function sak.telling_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('melding', json_build_object('telling', new.project_id)::text);
  return new;
end $$;
create trigger telling_notify after insert on sak.telling
  for each row execute function sak.telling_gewijzigd();
