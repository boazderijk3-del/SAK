-- Groepen per evenement (Boaz, 2026-12-08): de indeling verschilt per
-- evenement. Een teamleider zet uit binnen zijn eigen groep; de centralist
-- overal. Een groep is huidige indeling, geen bewijs: wie waar stond, staat in
-- het logboek van de opdracht.
create table sak.groep (
  id         uuid primary key,
  project_id uuid not null references ssot.project(id),
  naam       text not null check (length(naam) between 1 and 60),
  actief     boolean not null default true,
  aangemaakt timestamptz not null default now()
);
create unique index groep_naam_uniek on sak.groep (project_id, lower(naam)) where actief;
alter table sak.personeel add column groep_id uuid references sak.groep(id);
