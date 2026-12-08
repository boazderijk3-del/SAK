-- Materiaal: portofoons, oortjes, hesjes (pilotscope, Boaz 2026-12-07/08).
-- Van het beveiligingsbedrijf, niet van één evenement: een portofoon gaat mee
-- naar het volgende feest. Een uitgifte hoort wel bij een evenement en een persoon.
create table sak.materiaal (
  id         uuid primary key,
  soort      text not null check (soort in ('Portofoon', 'Oortje', 'Hesje', 'Overig')),
  code       text not null check (length(code) between 1 and 40),   -- het nummer op het ding
  omschrijving text not null default '',
  -- Defect: niet uitgeven tot iemand het gerepareerd of vervangen afmeldt.
  -- Weg: kwijt of afgeschreven; blijft voor de geschiedenis.
  staat      text not null default 'Werkend' check (staat in ('Werkend', 'Defect', 'Weg')),
  aangemaakt timestamptz not null default now()
);
create unique index materiaal_code_uniek on sak.materiaal (soort, lower(code));

create table sak.uitgifte (
  id             uuid primary key,
  materiaal_id   uuid not null references sak.materiaal(id),
  project_id     uuid not null references ssot.project(id),
  gebruiker_id   uuid not null references auth.gebruiker(id),
  uitgegeven_op  timestamptz not null default now(),
  uitgegeven_door uuid not null references auth.gebruiker(id),
  ingenomen_op   timestamptz,
  ingenomen_door uuid references auth.gebruiker(id),
  staat_bij_inname text check (staat_bij_inname in ('Werkend', 'Defect'))
);
-- Eén ding is op één moment bij één persoon.
create unique index uitgifte_open on sak.uitgifte (materiaal_id) where ingenomen_op is null;
create index uitgifte_persoon on sak.uitgifte (gebruiker_id) where ingenomen_op is null;

-- Kapot gemeld. Los, of bij een melding en/of opdracht (id's, geen kopieën).
create table sak.defect (
  id           uuid primary key,
  materiaal_id uuid not null references sak.materiaal(id),
  tijd         timestamptz not null default now(),
  gemeld_door  uuid not null references auth.gebruiker(id),
  omschrijving text not null check (length(omschrijving) between 1 and 1000),
  melding_id   uuid references sak.melding(id),
  opdracht_id  uuid references sak.opdracht(id),
  afgehandeld_op   timestamptz,
  afgehandeld_door uuid references auth.gebruiker(id),
  afhandeling  text check (afhandeling in ('Gerepareerd', 'Vervangen', 'Afgeschreven'))
);
create index defect_open on sak.defect (materiaal_id) where afgehandeld_op is null;
