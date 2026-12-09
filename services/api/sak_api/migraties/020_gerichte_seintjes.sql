-- Gerichte seintjes (belastingtest 09-12-2026). Elke telefoon kreeg elk
-- seintje van elk project en haalde dan vijf lijsten opnieuw op: met 80
-- telefoons werd één druk op een hulpknop 400 verzoeken. Nu staat in elk
-- seintje voor wie het is, en filtert de stroom per telefoon (omroep.py).
-- Alleen ids, geen inhoud: de stroom lekt niets.

create or replace function sak.opdracht_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('melding', json_build_object('id', new.melding_id, 'opdracht', new.id)::text);
  perform pg_notify('opdracht', json_build_object('id', new.id, 'melding', new.melding_id, 'project', new.project_id,
                    'toegewezen', new.toegewezen, 'doorgezet_naar', new.doorgezet_naar,
                    -- wie hem kwijtraakt (herverdelen) moet het ook horen
                    'was', case when tg_op = 'UPDATE' then old.toegewezen end)::text);
  return new;
end $$;

create or replace function sak.hulp_gewijzigd() returns trigger language plpgsql as $$
begin
  perform pg_notify('opdracht', json_build_object('hulp', new.id, 'project', new.project_id, 'door', new.door)::text);
  return new;
end $$;

create or replace function sak.bericht_nieuw() returns trigger language plpgsql as $$
begin
  perform pg_notify('bericht', json_build_object('id', new.id, 'project', new.project_id,
                    'van', new.van, 'aan', new.aan, 'aan_id', new.aan_id)::text);
  return new;
end $$;
