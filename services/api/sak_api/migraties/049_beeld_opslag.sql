-- Opslaan (Boaz 24-12-2026: "die beelden moeten allemaal worden opgeslagen ... in
-- die tijd kan je het downloaden en daarna wordt het verwijderd"). De mediadienst
-- knipt het beeld in stukken van een minuut en zet elk stuk RECHTSTREEKS in de
-- objectopslag (een ondertekende link van SAK); SAK houdt alleen de lijst bij.
alter table sak.beeld_project
  add column opslaan      boolean not null default true,
  add column bewaar_dagen integer not null default 90 check (bewaar_dagen between 1 and 365),
  add column melding_dagen integer not null default 90 check (melding_dagen between 1 and 365);

create table sak.beeld_opname (
  id           uuid primary key,
  bron_id      uuid not null references sak.beeld_bron(id),
  project_id   uuid not null references ssot.project(id),
  begin_op     timestamptz not null,
  duur_ms      integer not null check (duur_ms between 0 and 86400000),
  bytes        bigint not null default 0,
  sleutel      text not null unique,        -- waar het stuk in de objectopslag staat
  stand        text not null default 'upload' check (stand in ('upload', 'klaar', 'verwijderd')),
  gemaakt      timestamptz not null default now(),
  bewaren_tot  timestamptz not null,
  melding_id   uuid references sak.melding(id),   -- langer bewaard voor deze melding (id, geen kopie)
  langer_door  uuid references auth.gebruiker(id),
  verwijderd_op timestamptz
);
create index beeld_opname_bron on sak.beeld_opname (bron_id, begin_op desc);
create index beeld_opname_weg on sak.beeld_opname (bewaren_tot) where stand <> 'verwijderd';

-- Geluid (Boaz 24-12-2026: "ik kijk en luister natuurlijk alleen mee met mensen die
-- expliciet de camera en microfoon met mij delen"). Per bron toegestaan of niet;
-- op de telefoon kiest wie zendt daarnaast zelf of de microfoon mee gaat.
alter table sak.beeld_bron add column geluid boolean not null default false;
