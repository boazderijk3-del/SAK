-- Sancties en de zwarte lijst voor de deur (03-datamodel.md "Sanctie";
-- 01-functionele-specificatie.md "Sanctieregister"; Boaz, 08-12-2026).
--
-- De vereniging heeft eigen rechtspraak: boete, ontzegging, ontzegging met
-- boete, of royement (het zwaarst, geldt tot intrekking). Een sanctie is actief
-- als van <= vandaag <= tot (royement zonder einde) en niet ingetrokken.
-- Wij innen een boete niet: we leggen vast aan wie hij is doorgegeven.
create table sak.sanctie (
  id               uuid primary key,
  opdrachtgever_id uuid not null references ssot.opdrachtgever(id),
  project_id       uuid references ssot.project(id),  -- gezet: geldt alleen voor dit evenement
  persoon_id       uuid not null references sak.persoon(id),
  incident_id      uuid references sak.incident(id),
  soort            text not null check (soort in ('Boete', 'Ontzegging', 'Ontzegging en boete', 'Royement')),
  van              date not null,
  tot              date,                               -- t/m; leeg bij royement
  bedrag           numeric(8, 2) check (bedrag is null or bedrag > 0),
  doorgegeven_aan  text not null default '' check (length(doorgegeven_aan) <= 200),
  reden            text not null check (length(reden) between 1 and 2000),
  tijd             timestamptz not null default now(),
  door             uuid not null references auth.gebruiker(id),
  betaald          jsonb,                              -- {tijd, door}
  ingetrokken      jsonb,                              -- {tijd, door, reden}
  check ((soort in ('Boete', 'Ontzegging en boete')) = (bedrag is not null)),
  check (soort = 'Boete' or soort = 'Royement' or tot is not null),
  check (tot is null or tot >= van)
);
create index sanctie_persoon on sak.sanctie (persoon_id);
create index sanctie_opdrachtgever on sak.sanctie (opdrachtgever_id, van);
