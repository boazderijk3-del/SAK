-- Verdieping bij de hulpknop (Boaz, 10-12-2026; docs/verdieping.md).
-- De Android-app leest de luchtdruk; een referentietelefoon op een vaste plek
-- haalt het weer eruit; een ijkmoment haalt de afwijking van elke telefoon eruit.
-- Telefoons van personeel sturen ALLEEN bij een ijkmoment en bij een hulpknop
-- een meting: geen spoor van waar iemand de hele avond was.

-- Per project (één pand). Uit tot beheer hem aanzet: de schakelaar.
create table sak.verdieping_instelling (
  project_id uuid primary key references ssot.project(id),
  aan boolean not null default false,
  laagste int not null default 0,
  hoogste int not null default 4,
  hoogte_m numeric(4,2) not null default 3.50 check (hoogte_m between 2 and 8),
  -- De referentietelefoon: een personeelsaccount dat beheer aanwijst, en waar hij ligt.
  referentie_gebruiker uuid references auth.gebruiker(id),
  referentie_verdieping int not null default 0,
  -- Inchecken in de app geldt als ijkmoment op deze verdieping (de ingang).
  ingang_verdieping int not null default 0,
  gewijzigd timestamptz not null default now(),
  check (laagste <= hoogste)
);

-- Metingen van de referentietelefoon. Geen persoonsgegeven: hij ligt stil.
-- Met wie hij was: een andere referentietelefoon heeft een andere afwijking,
-- dus ijken en hulpknop moeten dezelfde gebruiken.
create table sak.luchtdruk_referentie (
  id bigserial primary key,
  project_id uuid not null references ssot.project(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  tijd timestamptz not null default now(),
  hpa double precision not null check (hpa between 800 and 1100)
);
create index on sak.luchtdruk_referentie (project_id, gebruiker_id, tijd);

-- Ijkmomenten per telefoon: de telefoon en de referentie tegelijk gemeten,
-- terwijl bekend is op welke verdieping de telefoon lag.
create table sak.luchtdruk_ijk (
  id bigserial primary key,
  project_id uuid not null references ssot.project(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  tijd timestamptz not null default now(),
  verdieping int not null,
  hpa double precision not null check (hpa between 800 and 1100),
  ref_hpa double precision check (ref_hpa between 800 and 1100),
  ref_gebruiker uuid references auth.gebruiker(id),
  ref_verdieping int,
  bron text not null check (bron in ('inchecken', 'beheer')),
  door uuid references auth.gebruiker(id)
);
create index on sak.luchtdruk_ijk (gebruiker_id, project_id, tijd desc);

-- "Iedereen staat nu op verdieping N": een kort venster waarin telefoons zich ijken.
create table sak.ijkvenster (
  project_id uuid primary key references ssot.project(id),
  verdieping int not null,
  open_tot timestamptz not null,
  door uuid not null references auth.gebruiker(id)
);

-- Wat bij een hulpmelding bepaald is, met de meting en waar het op rust.
create table sak.hulp_positie (
  melding_id uuid primary key references sak.melding(id),
  gemeten timestamptz not null,
  hpa double precision check (hpa between 800 and 1100),
  verdieping int,
  of_verdieping int,          -- tussen twee verdiepingen: de andere kandidaat
  uitleg text not null,       -- waarom (niet) zeker, leesbaar voor de centralist
  herkomst jsonb not null default '{}'::jsonb,
  ontvangen timestamptz not null default now()
);
