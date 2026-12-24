-- Camerabeeld en bodycams in de meldkamer, fase 1 (Boaz, 24-12-2026; voorstel
-- "Camera's en bodycams in de meldkamer"). Het beeld zelf loopt NOOIT door deze
-- server: een losse mediadienst (MediaMTX, tools/mediadienst) neemt de streams
-- aan en geeft ze aan de browser. SAK houdt alleen bij welke bronnen er zijn,
-- wie mocht kijken, en wanneer een bron live ging.

-- Per evenement aan of uit; standaard uit (zoals elke nieuwe module). Uit = de
-- mediadienst weigert zenden en kijken voor de bronnen van dit evenement.
create table sak.beeld_project (
  project_id uuid primary key references ssot.project(id),
  aan        boolean not null default false,
  gewijzigd  timestamptz not null default now()
);

-- Een bron = één camera, bodycam, drone of telefoon. `pad` is de naam bij de
-- mediadienst; de zendsleutel staat alleen als hash.
create table sak.beeld_bron (
  id             uuid primary key,
  project_id     uuid not null references ssot.project(id),
  naam           text not null check (length(naam) between 1 and 60),
  soort          text not null check (soort in ('vast', 'bodycam', 'drone', 'telefoon')),
  positie        text not null default '' check (length(positie) <= 80),
  drager_id      uuid references auth.gebruiker(id),     -- wie de bodycam draagt (id, geen kopie van de naam)
  pad            text not null unique check (pad ~ '^[a-z0-9-]{4,40}$'),
  sleutel_hash   text not null unique,
  actief         boolean not null default true,
  aangemaakt     timestamptz not null default now(),
  aangemaakt_door uuid references auth.gebruiker(id),
  live           boolean not null default false,
  live_sinds     timestamptz,
  gestopt_op     timestamptz,
  gezien_door    uuid references auth.gebruiker(id),     -- een mens keek naar deze uitzending: niet meer goud
  gezien_op      timestamptz
);
create index beeld_bron_project on sak.beeld_bron (project_id);

-- Een kijksleutel geldt 5 minuten om een verbinding te beginnen. De mediadienst
-- vraagt bij elke kijker of de sleutel klopt; zo staat wie keek in het logboek.
create table sak.beeld_kijk (
  id           uuid primary key,
  bron_id      uuid not null references sak.beeld_bron(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  sleutel_hash text not null unique,
  gemaakt      timestamptz not null default now(),
  tot          timestamptz not null,
  gebruikt     integer not null default 0
);
create index beeld_kijk_bron on sak.beeld_kijk (bron_id, gemaakt desc);

-- Wat de mediadienst het laatst zei (één rij): bereikbaar of niet. Een dode
-- mediadienst mag er nooit uitzien als "niemand zendt".
create table sak.beeld_dienst (
  id          boolean primary key default true check (id),
  bereikbaar  boolean not null default false,
  gecontroleerd timestamptz,
  fout        text
);
