-- Roepnamen (callsigns) voor de portofoon (Boaz, 15-12-2026): de beveiliger
-- ziet zijn eigen roepnaam, Beheer wijst hem toe. Eén roepnaam per persoon per
-- evenement, en binnen een evenement nooit twee keer dezelfde (anders weet op
-- het kanaal niemand wie er bedoeld wordt). Wie hem wanneer droeg staat in
-- audit.log (beheer.roepnaam): de kolom is de huidige stand, geen bewijs.
alter table sak.personeel add column roepnaam text check (length(roepnaam) between 1 and 24);
create unique index personeel_roepnaam_uniek on sak.personeel (project_id, lower(roepnaam)) where roepnaam is not null;
