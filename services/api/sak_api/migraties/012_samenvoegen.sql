-- Groepen samenvoegen voor één opdracht en weer splitsen (Boaz, 08-12-2026):
-- zolang ze samen werken gaat een bericht naar alle groepen tegelijk; na het
-- splitsen weer per groep, "om het schoon te houden". Een groep zit in hooguit
-- één open samenvoeging.
create table sak.samenvoeging (
  id            uuid primary key,
  project_id    uuid not null references ssot.project(id),
  naam          text not null default '',
  groep_ids     uuid[] not null check (cardinality(groep_ids) >= 2),
  gemaakt       timestamptz not null default now(),
  gemaakt_door  uuid not null references auth.gebruiker(id),
  gesplitst     timestamptz,
  gesplitst_door uuid references auth.gebruiker(id)
);
create index samenvoeging_open on sak.samenvoeging (project_id) where gesplitst is null;

alter table sak.bericht drop constraint bericht_aan_check;
alter table sak.bericht add constraint bericht_aan_check check (aan in ('iedereen', 'groep', 'persoon', 'meldkamer', 'samen'));
alter table sak.bericht drop constraint bericht_check;
alter table sak.bericht add constraint bericht_check check ((aan in ('groep', 'persoon', 'samen')) = (aan_id is not null));
