-- Portoverkeer opnemen en uitschrijven (Boaz, 18-12-2026; stappenplan in de draad
-- "Callsigns en portoverkeer vastleggen"). Een kastje in de meldkamer (laptop of
-- Raspberry Pi aan een luisterporto of het basisstation) knipt elke uitzending los
-- en stuurt hem hierheen. SAK bewaart de audio, laat hem uitschrijven en toont
-- hem in de live log. De tekst is een voorstel (goud) tot een mens hem nalas.

-- Per evenement aan of uit; standaard uit (zoals elke nieuwe module).
create table sak.porto_project (
  project_id uuid primary key references ssot.project(id),
  aan        boolean not null default false,
  gewijzigd  timestamptz not null default now()
);

-- Een kastje logt in met een eigen sleutel (alleen de hash staat hier). Intrekken
-- = actief uit; daarna weigert SAK zijn uitzendingen.
create table sak.porto_kastje (
  id            uuid primary key,
  project_id    uuid not null references ssot.project(id),
  naam          text not null check (length(naam) between 1 and 60),
  sleutel_hash  text not null unique,
  actief        boolean not null default true,
  aangemaakt    timestamptz not null default now(),
  aangemaakt_door uuid references auth.gebruiker(id),
  laatst_gezien timestamptz,
  stand         jsonb not null default '{}'   -- wat het kastje zelf zegt: wachtrij, geluid, versie
);

-- Eén uitzending = één keer de zendknop. Het id maakt het kastje zelf (uuid), zodat
-- opnieuw versturen na een storing geen dubbele regel geeft.
create table sak.porto_uitzending (
  id           uuid primary key,
  project_id   uuid not null references ssot.project(id),
  kastje_id    uuid not null references sak.porto_kastje(id),
  kanaal       text not null default '' check (length(kanaal) <= 40),
  begin_op     timestamptz not null,           -- volgens het kastje, op de seconde
  duur_ms      integer not null check (duur_ms between 1 and 600000),
  ontvangen_op timestamptz not null default now(),
  mime         text not null,
  audio        bytea,                          -- null na het verstrijken van de bewaartermijn
  tekst        text,                           -- zoals de spraakherkenner hem gaf
  tekst_stand  text not null default 'wacht' check (tekst_stand in ('wacht', 'klaar', 'mislukt', 'uit')),
  tekst_fout   text,
  tekst_door   text,                           -- welke herkenner (aanbieder/model)
  pogingen     integer not null default 0,
  roepnamen    jsonb not null default '[]',    -- [{roepnaam, gebruikerId}] herkend in de tekst
  nagelezen    text,                           -- de tekst zoals een mens hem verbeterde
  nagelezen_door uuid references auth.gebruiker(id),
  nagelezen_op timestamptz
);
create index porto_uitzending_project on sak.porto_uitzending (project_id, begin_op desc);
create index porto_uitzending_wacht on sak.porto_uitzending (ontvangen_op) where tekst_stand = 'wacht';
