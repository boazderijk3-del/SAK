-- Vaste camera's via een kastje op locatie (Boaz 26-12-2026: "alle informatie en tokens invullen bij
-- camera toevoegen en geeft die dan ook alle informatie terug om alles in te kunnen stellen").
-- Een Reolink en de meeste IP-camera's bieden hun beeld alleen aan op het eigen netwerk (RTSP) en
-- zenden niet zelf. Het kastje (tools/camera-kastje) staat naast de router, haalt met één sleutel
-- bij SAK op welke camera's het moet lezen, en stuurt het beeld versleuteld (SRT) naar de mediadienst.
create table sak.beeld_kastje (
  id             uuid primary key,
  project_id     uuid not null references ssot.project(id),
  naam           text not null,
  sleutel_hash   text not null unique,            -- sha256 van de sleutel; de sleutel zelf staat één keer op het scherm
  actief         boolean not null default true,
  laatst_gezien  timestamptz,
  versie         text not null default '',
  aangemaakt     timestamptz not null default now(),
  aangemaakt_door uuid not null references auth.gebruiker(id)
);
create index beeld_kastje_project on sak.beeld_kastje (project_id);

alter table sak.beeld_bron
  add column kastje_id       uuid references sak.beeld_kastje(id),
  add column lan_merk        text check (lan_merk in ('reolink', 'hikvision', 'dahua', 'anders')),
  add column lan_adres       text,                -- IP-adres of naam op het netwerk ter plekke
  add column lan_poort       integer check (lan_poort between 1 and 65535),
  add column lan_pad         text,                -- bijv. h264Preview_01_main
  add column lan_gebruiker   text,
  -- Het wachtwoord van de camera, versleuteld met de hoofdsleutel van SAK (zoals Systeem): het kastje
  -- heeft het nodig om de camera te lezen, dus geen hash. Nooit in een antwoord aan de meldkamer.
  add column lan_nonce       bytea,
  add column lan_geheim      bytea,
  add column lan_hoofdsleutel text,
  add column kastje_stand    jsonb,               -- wat het kastje laatst meldde: zendt, fout (met de regel), wacht
  add column kastje_stand_op timestamptz,
  add column test_gevraagd   timestamptz,         -- "Test verbinding": het kastje probeert de camera te lezen
  add column test_uitslag    jsonb,
  add column test_op         timestamptz;
