-- Cameralink via WhatsApp (Boaz 24-12-2026: "dat ik de camera link direct uit de meldkamer
-- kan verzenden naar degene die ik nodig heb met whatsapp"). Per ontvanger een eigen
-- telefoonbron met een eigen sleutel, die na `geldig_tot` niets meer toelaat. Opnieuw
-- sturen naar hetzelfde nummer geeft een nieuwe sleutel: de oude link is dan dood.
alter table sak.beeld_bron
  add column geldig_tot  timestamptz,             -- leeg: geen einde (bodycams, vaste camera's)
  add column uitgenodigd text,                    -- het WhatsApp-nummer waar de link heen ging
  add column gesprek_id  uuid references sak.gesprek(id);

create index beeld_bron_uitgenodigd on sak.beeld_bron (project_id, uitgenodigd) where uitgenodigd is not null;

-- QR-code voor een evenement (Boaz 24-12-2026: "een qr ... die gaan dan naar dezelfde link en
-- vullen hun naam in en kunnen direct zenden"). Eén code voor meerdere mensen: wie scant, krijgt
-- een EIGEN bron met een eigen sleutel. De code zelf staat er alleen als hash, verloopt, is in
-- te trekken, en laat hooguit `max_zenders` bronnen tegelijk toe (de beeldserver is klein).
create table sak.beeld_qr (
  id           uuid primary key,
  project_id   uuid not null references ssot.project(id),
  naam         text not null,                       -- waar hij hangt of voor wie, bijv. "Ingang"
  sleutel_hash text not null unique,
  max_zenders  integer not null default 5 check (max_zenders between 1 and 20),
  gemaakt      timestamptz not null default now(),
  gemaakt_door uuid references auth.gebruiker(id),
  geldig_tot   timestamptz not null,
  ingetrokken  timestamptz
);
create index beeld_qr_project on sak.beeld_qr (project_id);

alter table sak.beeld_bron add column qr_id uuid references sak.beeld_qr(id);
