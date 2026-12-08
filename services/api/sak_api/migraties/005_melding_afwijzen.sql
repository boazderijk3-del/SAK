-- "Afwijzen" voor publieke meldingen (specs/SAK Meldkamer.md, knop Afwijzen;
-- het prototype zet dan status 'Afgewezen'). Boaz verwacht bij de start veel
-- valse meldingen: die moeten weg uit de open lijst zonder "opgelost" te heten.
alter table sak.melding drop constraint melding_status_check;
alter table sak.melding add constraint melding_status_check
  check (status in ('Nieuw', 'In behandeling', 'Opgelost', 'Afgewezen'));
alter table sak.melding add column afgewezen jsonb;
