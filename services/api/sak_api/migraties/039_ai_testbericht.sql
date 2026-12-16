-- Testberichten die de beheerder zelf toevoegt aan de testset van de stille test
-- (Boaz, 16-12-2026: "evt eentje waar ik ook veel dingen invul of meedenk").
-- Verzonnen berichten met het goede antwoord erbij. Ze tellen naast ai/testset.json.
create table sak.ai_testbericht (
  id          uuid primary key,
  nummer      serial,
  berichten   text[] not null check (cardinality(berichten) between 1 and 6),
  kanaal      text not null check (kanaal in ('whatsapp', 'meldpagina', 'portolog', 'eigen waarneming')),
  indeling    text not null check (indeling in ('melding', 'bericht', 'routine')),
  soort       text not null,
  plek        text not null,
  prioriteit  text check (prioriteit in ('P1', 'P2', 'P3')),
  stijl       text not null check (length(stijl) between 1 and 60),
  deel        text not null check (deel in ('oefen', 'toets')),
  opmerking   text not null default '' check (length(opmerking) <= 300),
  gemaakt     timestamptz not null default now(),
  door        uuid references auth.gebruiker(id),
  check ((indeling = 'melding') = (prioriteit is not null))
);
