-- Boaz, 10-12-2026: werkt de meldkamer een melding bij die via WhatsApp (of de
-- meldpagina) binnenkwam, dan hoort de melder dat vanzelf. En het logboek zegt
-- altijd langs welke weg de melding binnenkwam.

-- 1. Kanaal in de logregel 'binnengekomen'. Een trigger, zodat geen enkele weg
-- (meldpagina, WhatsApp, hulpknop, registreren, oefening) het kan vergeten.
-- De naam begint met 'h' zodat hij vóór 'keten' draait: de hash dekt het kanaal.
create function sak.melding_log_herkomst() returns trigger language plpgsql as $$
declare k text;
begin
  if new.actie = 'binnengekomen' and not (new.details ? 'kanaal') then
    select kanaal into k from sak.melding where id = new.melding_id;
    if k is not null then
      new.details := new.details || jsonb_build_object('kanaal', k);
    end if;
  end if;
  return new;
end $$;
create trigger herkomst before insert on sak.melding_log for each row execute function sak.melding_log_herkomst();

-- 2. Automatische berichten aan de melder. 'automatisch' zegt welke gebeurtenis
-- (opgepakt, onderweg, afgehandeld, ...); 'payload' is wat naar Meta gaat, voor
-- de postbode die na de commit verstuurt. Een automatisch bericht kan van het
-- systeem komen (door leeg), bv. bij doorzetten.
alter table sak.gesprek_bericht add column automatisch text, add column payload jsonb;
alter table sak.gesprek_bericht drop constraint gesprek_bericht_check;
alter table sak.gesprek_bericht add constraint gesprek_bericht_check
  check (richting = 'in' or door is not null or automatisch is not null);
alter table sak.gesprek_bericht drop constraint gesprek_bericht_status_check;
alter table sak.gesprek_bericht add constraint gesprek_bericht_status_check
  check (status in ('ontvangen', 'wacht', 'bezig', 'verstuurd', 'afgeleverd', 'gelezen', 'mislukt'));
create index gesprek_bericht_wacht on sak.gesprek_bericht (tijd) where status = 'wacht' and payload is not null;

-- Welke logregel al bij welk gesprek is langsgeweest: zo gaat elke update één
-- keer, ook als twee processen tegelijk kijken.
create table sak.melder_bijgewerkt (
  log_id      bigint not null references sak.melding_log(id),
  gesprek_id  uuid not null references sak.gesprek(id),
  tijd        timestamptz not null default now(),
  primary key (log_id, gesprek_id)
);
