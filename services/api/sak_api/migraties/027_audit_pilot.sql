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

-- Audit 22: hashketen over de logboeken van meldingen en incidenten.
-- Elke regel draagt de hash van de vorige regel van dezelfde melding (of
-- hetzelfde incident). Wie achteraf een regel verandert of eruit haalt, breekt
-- de keten, en `hashketen.controleer` ziet dat. Per melding een eigen keten:
-- geen globale vergrendeling, dus geen wachtrij in de meldkamer.
create function sak.log_hash(vorig bytea, id bigint, ding uuid, tijd timestamptz, door uuid, actie text, details jsonb)
returns bytea language sql immutable as $$
  select sha256(coalesce(vorig, ''::bytea) || convert_to(
    id::text || '|' || ding::text || '|' || to_char(tijd at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '|'
    || coalesce(door::text, '') || '|' || actie || '|' || details::text, 'UTF8'))
$$;

alter table sak.melding_log add column volgnr int, add column vorig bytea, add column hash bytea;
alter table sak.incident_log add column volgnr int, add column vorig bytea, add column hash bytea;

create function sak.melding_log_keten() returns trigger language plpgsql as $$
declare v record;
begin
  perform pg_advisory_xact_lock(hashtext('sak.melding_log'), hashtext(new.melding_id::text));
  select volgnr, hash into v from sak.melding_log where melding_id = new.melding_id and volgnr is not null
    order by volgnr desc limit 1;
  new.volgnr := coalesce(v.volgnr, 0) + 1;
  new.vorig := v.hash;
  new.hash := sak.log_hash(v.hash, new.id, new.melding_id, new.tijd, new.door, new.actie, new.details);
  return new;
end $$;

create function sak.incident_log_keten() returns trigger language plpgsql as $$
declare v record;
begin
  perform pg_advisory_xact_lock(hashtext('sak.incident_log'), hashtext(new.incident_id::text));
  select volgnr, hash into v from sak.incident_log where incident_id = new.incident_id and volgnr is not null
    order by volgnr desc limit 1;
  new.volgnr := coalesce(v.volgnr, 0) + 1;
  new.vorig := v.hash;
  new.hash := sak.log_hash(v.hash, new.id, new.incident_id, new.tijd, new.door, new.actie, new.details);
  return new;
end $$;

-- Bestaande regels: de keten achteraf opbouwen, in volgorde van id. De
-- logboeken zijn al alleen-toevoegen (audit.weiger_wijziging); alleen voor
-- deze ene vulling gaat die bescherming even uit, in dezelfde transactie.
alter table sak.melding_log disable trigger melding_log_append_only;
alter table sak.incident_log disable trigger incident_log_append_only;
do $$
declare r record; v bytea; n int; vorige uuid;
begin
  vorige := null;
  for r in select * from sak.melding_log order by melding_id, id loop
    if r.melding_id is distinct from vorige then v := null; n := 0; vorige := r.melding_id; end if;
    n := n + 1;
    update sak.melding_log set volgnr = n, vorig = v,
      hash = sak.log_hash(v, r.id, r.melding_id, r.tijd, r.door, r.actie, r.details) where id = r.id
      returning hash into v;
  end loop;
  vorige := null;
  for r in select * from sak.incident_log order by incident_id, id loop
    if r.incident_id is distinct from vorige then v := null; n := 0; vorige := r.incident_id; end if;
    n := n + 1;
    update sak.incident_log set volgnr = n, vorig = v,
      hash = sak.log_hash(v, r.id, r.incident_id, r.tijd, r.door, r.actie, r.details) where id = r.id
      returning hash into v;
  end loop;
end $$;

create trigger keten before insert on sak.melding_log for each row execute function sak.melding_log_keten();
create trigger keten before insert on sak.incident_log for each row execute function sak.incident_log_keten();
alter table sak.melding_log enable trigger melding_log_append_only;
alter table sak.incident_log enable trigger incident_log_append_only;
create unique index melding_log_keten on sak.melding_log (melding_id, volgnr);
create unique index incident_log_keten on sak.incident_log (incident_id, volgnr);
