-- AI-voorstel bij binnengekomen WhatsApp-gesprekken (Boaz, 17-12-2026: "ik wil dat de
-- ai nu al meldingen voorstelt", eerst in de Sine Regno-oefenomgeving).
--
-- Per evenement aan of uit (standaard uit). Het voorstel is goud in Gesprekken: een
-- mens kiest. De AI maakt niets aan en verstuurt niets. Elk voorstel draagt de id's
-- van de berichten die het las (herkomst), niet een kopie van de tekst.

create table sak.ai_project (
  project_id   uuid primary key references ssot.project(id),
  voorstellen  boolean not null default false,
  gewijzigd    timestamptz not null default now(),
  door         uuid references auth.gebruiker(id)
);

create table sak.ai_voorstel (
  id             uuid primary key,
  gesprek_id     uuid not null references sak.gesprek(id),
  project_id     uuid not null references ssot.project(id),
  gemaakt        timestamptz not null default now(),
  bericht_ids    uuid[] not null,                 -- de binnengekomen berichten die het model las
  tot            timestamptz not null,            -- tijd van het laatste gelezen bericht
  stand          text not null check (stand in ('bezig', 'klaar', 'geen', 'fout', 'limiet', 'uit')),
  voorstel       jsonb,                           -- taalmodel.Voorstel, alleen bij 'klaar'
  model          text not null default '',
  seconden       real,
  invoer_tokens  integer not null default 0,
  uitvoer_tokens integer not null default 0,
  kosten         numeric(10, 6),                  -- dollar; null = prijs van dit model onbekend
  fout           text not null default '',
  gebruikt       timestamptz,                     -- de centralist nam het over (melding of koppeling)
  gebruikt_door  uuid references auth.gebruiker(id),
  afwijking      jsonb                            -- wat de centralist anders koos dan het voorstel
);
create index ai_voorstel_gesprek on sak.ai_voorstel (gesprek_id, gemaakt desc);
create index ai_voorstel_maand on sak.ai_voorstel (gemaakt);
-- Eén voorstel per stand van het gesprek: zo pakt maar één proces hem op.
create unique index ai_voorstel_eenmaal on sak.ai_voorstel (gesprek_id, tot);
