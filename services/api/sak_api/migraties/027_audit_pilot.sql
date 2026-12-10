-- Auditpunten voor de generale repetitie (Boaz, 10-12-2026).

-- 1. Tiktijd: wanneer de medewerker op Versturen tikte, als dat merkbaar eerder
-- was dan de ontvangst (wachtrij bij slecht bereik). Null = direct binnen.
alter table sak.bericht add column getikt timestamptz;

-- 4. Kanaal: langs welke weg een melding binnenkwam, naast de soort (categorie).
-- website, whatsapp, app (knop op de telefoon), portofoon, telefoon, mondeling,
-- camerabeelden, eigen waarneming, anders. Null = niet vastgelegd (oud).
alter table sak.melding add column kanaal text;
update sak.melding set kanaal = case
  when bron = 'publiek' then 'website'
  when bron = 'whatsapp' then 'whatsapp'
  when soort like 'hulp-%' or type = 'Taak' then 'app' end;

-- 3. Samenvoegen: een melding die over hetzelfde gaat als een andere, hoort
-- daarbij. Hij blijft bestaan (id's, geen kopieën), maar telt niet meer mee.
alter table sak.melding add column hoort_bij uuid references sak.melding(id);
alter table sak.melding drop constraint melding_status_check;
alter table sak.melding add constraint melding_status_check
  check (status in ('Nieuw', 'In behandeling', 'Opgelost', 'Afgewezen', 'Samengevoegd'));
alter table sak.melding add constraint melding_samengevoegd_check
  check ((status = 'Samengevoegd') = (hoort_bij is not null) and hoort_bij is distinct from id);
create index melding_hoort_bij on sak.melding (hoort_bij) where hoort_bij is not null;

-- Audit 12: het origineel van een foto bewaren, met zijn eigen vingerafdruk en de
-- opnametijd. De verkleinde kopie (voor het scherm) wijst naar het origineel.
alter table sak.media add column origineel boolean not null default false;
alter table sak.media add column origineel_id uuid references sak.media(id);
alter table sak.media add column opname timestamptz;
alter table sak.media add column opname_bron text check (opname_bron in ('exif', 'bestand'));
