-- Incidenten, personen, verhalen, uitvraag, gevonden voorwerpen
-- (03-datamodel.md + Boaz, 08-12-2026).
--
-- Escalatie: een melding kan een incident worden; wie bij meer incidenten
-- betrokken is, heeft een dossier (afgeleid, geen eigen tabel). Een
-- gemarkeerd dossier houdt zijn gegevens na de bewaartermijn; de rest wordt
-- geanonimiseerd (11-bewaren-en-anonimiseren.md).
--
-- Herkomst (architectuur, regel 3): een incident verwijst naar meldingen,
-- het kopieert ze niet. Een verhaal wordt niet aangepast: een correctie is
-- een aanvulling met een eigen tijd.

create table sak.incident (
  id               uuid primary key,          -- gemaakt door het scherm: twee keer klikken is één incident
  jaar             int not null,
  nummer           int not null,              -- INC-jjjj-nnnn, per jaar
  opdrachtgever_id uuid not null references ssot.opdrachtgever(id),
  project_id       uuid not null references ssot.project(id),
  tijd             timestamptz not null default now(),
  titel            text not null check (length(titel) between 1 and 200),
  hoofd            text not null default '',  -- hoofdcategorie uit sak_api/ontologie.json
  sub              text not null default '',
  reden            text not null default '',
  status           text not null default 'Lopend' check (status in ('Lopend', 'Afgesloten')),
  toedracht        text not null default '',
  medisch          boolean not null default false,
  rapport          jsonb not null default '{}'::jsonb,
  foto_ids         uuid[] not null default '{}',
  gemaakt_door     uuid references auth.gebruiker(id),
  geanonimiseerd   timestamptz,
  unique (jaar, nummer)
);
create index incident_project_tijd on sak.incident (project_id, tijd desc);

-- Een melding hoort bij hoogstens één incident.
create table sak.incident_melding (
  incident_id  uuid not null references sak.incident(id),
  melding_id   uuid not null unique references sak.melding(id),
  tijd         timestamptz not null default now(),
  door         uuid references auth.gebruiker(id),
  primary key (incident_id, melding_id)
);

-- Het register. Niets is verplicht: je kunt het niet altijd achterhalen.
create table sak.persoon (
  id               uuid primary key,
  opdrachtgever_id uuid not null references ssot.opdrachtgever(id),
  voornaam         text not null default '',
  achternaam       text not null default '',
  geboortedatum    date,
  vereniging       text not null default '',  -- vereniging of club
  lidnummer        text not null default '',
  signalement      text not null default '',
  foto_id          uuid references sak.media(id),
  foto_meta        jsonb,                     -- wie, wanneer, waar, sha256: bewijs dat hij er was
  gemarkeerd       jsonb,                     -- {door, tijd, reden}: dossier houdt zijn gegevens
  gemaakt          timestamptz not null default now(),
  gemaakt_door     uuid references auth.gebruiker(id),
  geanonimiseerd   timestamptz
);
create index persoon_opdrachtgever on sak.persoon (opdrachtgever_id);

create table sak.incident_persoon (
  incident_id  uuid not null references sak.incident(id),
  persoon_id   uuid not null references sak.persoon(id),
  rollen       text[] not null check (cardinality(rollen) >= 1 and rollen <@ array[
                 'dader', 'slachtoffer', 'getuige', 'zorgvrager', 'melder', 'betrokkene']),
  tijd         timestamptz not null default now(),
  door         uuid references auth.gebruiker(id),
  primary key (incident_id, persoon_id)
);

-- Verhaal per persoon en rol (of over het incident zelf: persoon_id leeg).
-- Append-only, op één uitzondering na: anonimiseren mag de tekst en foto's
-- leegmaken, één keer.
create table sak.verhaal (
  id             uuid primary key,
  incident_id    uuid not null references sak.incident(id),
  persoon_id     uuid references sak.persoon(id),
  rol            text check (rol in ('dader', 'slachtoffer', 'getuige', 'zorgvrager', 'melder', 'betrokkene')),
  tekst          text not null check (length(tekst) between 1 and 8000),
  foto_ids       uuid[] not null default '{}',
  aanvulling_op  uuid references sak.verhaal(id),
  tijd           timestamptz not null default now(),
  door           uuid references auth.gebruiker(id),
  geanonimiseerd timestamptz,
  check ((persoon_id is null) = (rol is null))
);
create index verhaal_incident on sak.verhaal (incident_id, tijd);

create function sak.verhaal_alleen_anonimiseren() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.geanonimiseerd is null and new.geanonimiseerd is not null
     and new.id = old.id and new.incident_id = old.incident_id and new.tijd = old.tijd
     and new.door is not distinct from old.door then
    return new;
  end if;
  raise exception 'sak.verhaal is append-only';
end $$;
create trigger verhaal_append_only before update or delete on sak.verhaal
  for each row execute function sak.verhaal_alleen_anonimiseren();

create table sak.incident_log (
  id           bigserial primary key,
  incident_id  uuid not null references sak.incident(id),
  tijd         timestamptz not null default now(),
  door         uuid references auth.gebruiker(id),
  actie        text not null,
  details      jsonb not null default '{}'::jsonb
);
create index incident_log_incident on sak.incident_log (incident_id, tijd);
create trigger incident_log_append_only before update or delete on sak.incident_log
  for each row execute function audit.weiger_wijziging();

-- Uitvraag: centralist of teamleider vraagt een medewerker om een verslag.
create table sak.uitvraag (
  id           uuid primary key,
  project_id   uuid not null references ssot.project(id),
  incident_id  uuid references sak.incident(id),
  melding_id   uuid references sak.melding(id),
  aan          uuid not null references auth.gebruiker(id),
  vraag        text not null default '' check (length(vraag) <= 1000),
  tijd         timestamptz not null default now(),
  door         uuid not null references auth.gebruiker(id),
  check (incident_id is not null or melding_id is not null)
);
create index uitvraag_aan on sak.uitvraag (aan, tijd desc);
create trigger uitvraag_append_only before update or delete on sak.uitvraag
  for each row execute function audit.weiger_wijziging();

create table sak.uitvraag_antwoord (
  uitvraag_id  uuid primary key references sak.uitvraag(id),
  gezien       text not null default '' check (length(gezien) <= 4000),
  gedaan       text not null default '' check (length(gedaan) <= 4000),
  afhandeling  text not null default '' check (length(afhandeling) <= 4000),
  foto_ids     uuid[] not null default '{}',
  tijd         timestamptz not null default now()
);

create function sak.uitvraag_notify() returns trigger language plpgsql as $$
declare
  u sak.uitvraag;
begin
  if tg_table_name = 'uitvraag' then
    u := new;
  else
    select * into u from sak.uitvraag where id = new.uitvraag_id;
  end if;
  perform pg_notify('opdracht', json_build_object('uitvraag', u.id, 'project', u.project_id)::text);
  perform pg_notify('melding', json_build_object('uitvraag', u.id, 'incident', u.incident_id)::text);
  return new;
end $$;
create trigger uitvraag_nieuw after insert on sak.uitvraag
  for each row execute function sak.uitvraag_notify();
create trigger uitvraag_beantwoord after insert on sak.uitvraag_antwoord
  for each row execute function sak.uitvraag_notify();

-- Gevonden voorwerpen (lost & found).
create table sak.gevonden (
  id               uuid primary key,
  nummer           serial,
  opdrachtgever_id uuid not null references ssot.opdrachtgever(id),
  project_id       uuid not null references ssot.project(id),
  tijd             timestamptz not null default now(),
  soort            text not null,
  omschrijving     text not null default '' check (length(omschrijving) <= 1000),
  vindplaats       text not null default '' check (length(vindplaats) <= 200),
  foto_ids         uuid[] not null default '{}',
  gevonden_door    uuid references auth.gebruiker(id),
  opgehaald        jsonb,                     -- {tijd, door, naam, notitie}
  geanonimiseerd   timestamptz
);
create index gevonden_project on sak.gevonden (project_id, tijd desc);

-- Wanneer een melding is geanonimiseerd (11-…): contact, herleidbare tekst en
-- foto's eraf. Type, plek, tijd en afhandeling blijven voor de statistiek.
alter table sak.melding add column geanonimiseerd timestamptz;
