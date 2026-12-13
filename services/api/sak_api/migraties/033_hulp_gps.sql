-- Boaz, 13-12-2026: bij elke hulpknop gaat de GPS-plek mee, ook als de verdieping
-- uit staat. Eén keer gemeten, op het moment van de tik (of de druk op de
-- Bluetooth-noodknop): geen spoor van waar iemand de avond was.
--
-- Alleen nieuwe kolommen; bestaande rijen krijgen verdieping_aan = true, want tot
-- nu toe bestond een rij alleen als de verdieping aan stond.
alter table sak.hulp_positie
  add column verdieping_aan boolean not null default true,
  add column lat double precision check (lat between -90 and 90),
  add column lng double precision check (lng between -180 and 180),
  add column gps_nauwkeurigheid_m double precision check (gps_nauwkeurigheid_m >= 0),
  add column gps_gemeten timestamptz,
  add column gps_uitleg text,          -- waarom er geen plek is (geen toestemming, geen fix)
  add column bron text not null default 'app' check (bron in ('app', 'browser', 'noodknop')),
  add constraint hulp_positie_gps_heel check ((lat is null) = (lng is null));
