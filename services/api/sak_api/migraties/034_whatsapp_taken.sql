-- WhatsApp vanuit de meldkamer (Boaz, 14-12-2026): "in gesprekken een gesprek
-- kunnen starten met een whatsapp nummer", "de meldkamer moet ook automatische
-- berichten sturen", en "taken kunnen toewijzen via whatsapp aan personeel,
-- organisatie, schoonmaak of dat soort groepen en medewerkers".
--
-- Alleen nieuwe tabellen en kolommen, en twee verruimde checks. Geen bestaande
-- rij verandert.

-- Wie taken via WhatsApp mag krijgen, per evenement. Personeelsgegevens staan
-- verder in een ander programma; hier alleen naam, nummer en groep, en dat de
-- persoon ermee instemde (regel van WhatsApp: niemand ongevraagd appen).
create table sak.whatsapp_contact (
  id            uuid primary key,
  project_id    uuid not null references ssot.project(id),
  naam          text not null check (length(naam) between 1 and 100),
  telefoon      text not null check (telefoon ~ '^[0-9]{8,15}$'),     -- landcode, geen + (zoals WhatsApp)
  groep         text not null check (length(groep) between 1 and 40), -- werkplek-id, 'organisatie' of 'overig'
  gebruiker_id  uuid references auth.gebruiker(id),                    -- als hij ook een SAK-account heeft
  toestemming   jsonb not null,                                        -- {tijd, door, hoe: 'app' | 'beheer'}
  afgemeld      timestamptz,                                           -- STOP gestuurd of uitgezet: niets meer sturen
  gemaakt       timestamptz not null default now(),
  door          uuid references auth.gebruiker(id),
  unique (project_id, telefoon)
);
create index whatsapp_contact_telefoon on sak.whatsapp_contact (telefoon) where afgemeld is null;

-- Een gesprek met iemand van het eigen team (contact) hoeft niet ingedeeld.
alter table sak.gesprek add column contact_id uuid references sak.whatsapp_contact(id);
alter table sak.gesprek drop constraint gesprek_soort_check;
alter table sak.gesprek add constraint gesprek_soort_check
  check (soort in ('melding', 'informatie', 'bericht', 'personeel'));

-- Een taak via WhatsApp: één rij per persoon, zodat ieder zijn eigen stand heeft.
-- Hoort altijd bij een melding (regel 3: herkomst), en bij een opdracht als de
-- persoon ook een SAK-account in dit evenement heeft: dan loopt de stand mee.
create table sak.whatsapp_taak (
  id           uuid primary key,
  project_id   uuid not null references ssot.project(id),
  melding_id   uuid not null references sak.melding(id),
  opdracht_id  uuid references sak.opdracht(id),
  contact_id   uuid not null references sak.whatsapp_contact(id),
  gesprek_id   uuid not null references sak.gesprek(id),
  bericht_id   uuid references sak.gesprek_bericht(id),
  titel        text not null check (length(titel) between 1 and 200),
  locatie      text not null default '' check (length(locatie) <= 200),
  status       text not null default 'Verstuurd'
               check (status in ('Verstuurd', 'Opgepakt', 'Afgerond', 'Lukt niet', 'Ingetrokken')),
  tijden       jsonb not null default '{}'::jsonb,                     -- {status: iso-tijd}
  door         uuid references auth.gebruiker(id),                     -- wie uitzette
  gemaakt      timestamptz not null default now()
);
create index whatsapp_taak_open on sak.whatsapp_taak (gesprek_id, gemaakt desc)
  where status in ('Verstuurd', 'Opgepakt');
create index whatsapp_taak_melding on sak.whatsapp_taak (melding_id);
create index whatsapp_taak_project on sak.whatsapp_taak (project_id, gemaakt desc);

create function sak.whatsapp_taak_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('melding', json_build_object('id', new.melding_id)::text);
  return new;
end $$;
create trigger whatsapp_taak_notify after insert or update on sak.whatsapp_taak
  for each row execute function sak.whatsapp_taak_gewijzigd();

-- De sjablonen die SAK bij Meta aanvraagt, met de stand zoals Meta die gaf.
create table sak.whatsapp_sjabloon (
  naam          text primary key,
  taal          text not null default 'nl',
  status        text not null,           -- APPROVED, PENDING, REJECTED, PAUSED, DISABLED of ONBEKEND
  reden         text,
  gecontroleerd timestamptz not null default now()
);

-- Automatische ontvangstbevestiging bij een nieuw gesprek van buiten.
alter table sak.whatsapp add column bevestiging boolean not null default true;
alter table sak.whatsapp add column bevestiging_tekst text not null
  default 'Dank je voor je bericht aan de beveiliging. We lezen mee en reageren zo snel mogelijk. Bij direct levensgevaar: bel 112.'
  check (length(bevestiging_tekst) between 1 and 1000);
