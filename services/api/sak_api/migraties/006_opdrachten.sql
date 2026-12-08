-- Personeel en opdrachten (08-personeel-en-communicatie.md).
-- De portofoon blijft het hoofdkanaal; dit is het schriftelijke bewijs:
-- wie kreeg wat, wanneer, en wanneer bevestigd.

-- Wie in een project werkt. Het account (auth.gebruiker) is de persoon; dit is
-- zijn plek in een project. Eén persoon kan in meer projecten staan.
create table sak.personeel (
  gebruiker_id uuid not null references auth.gebruiker(id),
  project_id   uuid not null references ssot.project(id),
  rol          text not null check (rol in ('Beveiliger', 'Portier', 'EHBO''er', 'Interventie', 'Teamleider')),
  post         text not null default '',
  actief       boolean not null default true,
  primary key (gebruiker_id, project_id)
);

create table sak.opdracht (
  id            uuid primary key,
  melding_id    uuid not null references sak.melding(id),
  project_id    uuid not null references ssot.project(id),
  titel         text not null check (length(titel) between 1 and 200),
  toegewezen    uuid[] not null check (cardinality(toegewezen) > 0),
  status        text not null default 'Uitgezet'
                check (status in ('Uitgezet', 'Ontvangen', 'Onderweg', 'Ter plaatse', 'Afgerond')),
  tijden        jsonb not null default '{}'::jsonb,      -- {status: iso-tijd}
  ontvangen     jsonb,                                   -- {id, naam, tijd, via}
  uitgezet_door uuid not null references auth.gebruiker(id),
  uitgezet_op   timestamptz not null default now(),
  -- De SERVER bepaalt de termijn, niet het toestel (08-…). Per opdracht
  -- vastgelegd, zodat een latere instelling in Beheer lopende opdrachten niet verandert.
  termijn_s     integer not null default 180 check (termijn_s between 30 and 900),
  doorgezet_op  timestamptz,
  doorgezet_naar uuid references auth.gebruiker(id)
);
create index opdracht_melding on sak.opdracht (melding_id);
create index opdracht_open on sak.opdracht (uitgezet_op) where status = 'Uitgezet' and doorgezet_op is null;
create index opdracht_toegewezen on sak.opdracht using gin (toegewezen);

-- Een wijziging aan een opdracht is ook een wijziging aan de melding: de
-- meldkamer ververst dan via dezelfde stroom. Het toestel luistert op 'opdracht'.
create function sak.opdracht_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('melding', json_build_object('id', new.melding_id, 'opdracht', new.id)::text);
  perform pg_notify('opdracht', json_build_object('id', new.id, 'melding', new.melding_id,
                    'toegewezen', new.toegewezen, 'doorgezet_naar', new.doorgezet_naar)::text);
  return new;
end $$;
create trigger opdracht_notify after insert or update on sak.opdracht
  for each row execute function sak.opdracht_gewijzigd();
