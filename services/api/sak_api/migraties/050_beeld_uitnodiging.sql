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

-- Knippen en foto's (Boaz 24-12-2026: "de hele video kunnen downloaden. een stukje film kunnen
-- selecteren om te downloaden en ik moet er foto's uit kunnen halen"). De beeldserver doet het
-- werk (knippen.sh: kopiëren zonder hercoderen, één beeld voor een foto); SAK houdt de klus bij.
-- Een uitsnede is een kopie van bewijs: hij blijft zo lang als het langst bewaarde stuk erin.
create table sak.beeld_export (
  id            uuid primary key,
  bron_id       uuid not null references sak.beeld_bron(id),
  project_id    uuid not null references ssot.project(id),
  soort         text not null check (soort in ('video', 'foto')),
  van           timestamptz not null,
  tot           timestamptz not null,
  stand         text not null default 'wacht' check (stand in ('wacht', 'bezig', 'klaar', 'mislukt', 'verwijderd')),
  fout          text,
  sleutel       text not null unique,
  bytes         bigint not null default 0,
  gevraagd_door uuid references auth.gebruiker(id),
  gemaakt       timestamptz not null default now(),
  begonnen      timestamptz,
  klaar_op      timestamptz,
  bewaren_tot   timestamptz not null,
  verwijderd_op timestamptz,
  check (tot >= van)
);
create index beeld_export_bron on sak.beeld_export (bron_id, gemaakt desc);
create index beeld_export_wacht on sak.beeld_export (gemaakt) where stand in ('wacht', 'bezig');

-- De beeldserver meldt bij elk stuk hoeveel schijf er vrij is: loopt het uploaden vast, dan
-- vult de schijf zich (20 camera's ~18 GB per uur) en dat moet de meldkamer zien vóór het misgaat.
alter table sak.beeld_dienst add column vrij_mb integer, add column vrij_op timestamptz;
