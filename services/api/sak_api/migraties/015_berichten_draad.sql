-- Berichten als draad, met foto's en filmpjes (Boaz, 08-12-2026): "alles wat
-- bij een bericht hoort blijft bij elkaar staan". Een reactie verwijst naar
-- het eerste bericht van de draad; bijlagen staan in sak.media.
alter table sak.bericht add column antwoord_op uuid references sak.bericht(id);
alter table sak.bericht add column media_ids uuid[] not null default '{}';
alter table sak.bericht drop constraint bericht_tekst_check;
alter table sak.bericht add constraint bericht_tekst_check
  check (length(tekst) <= 1000 and (length(tekst) >= 1 or cardinality(media_ids) >= 1));
create index bericht_draad on sak.bericht (antwoord_op) where antwoord_op is not null;

-- Wie een bestand uploadde: alleen die mag het aan een bericht hangen.
alter table sak.media add column door uuid references auth.gebruiker(id);
