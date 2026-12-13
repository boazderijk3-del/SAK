-- Werkplekken (Boaz, 13-12-2026): naast beveiliging en EHBO ook schoonmaak,
-- site crew, licht en geluid, stroom, kassa, en extern (politie, handhaving,
-- straatcoach). Een werkplek is een bundel rollen; welke rol bij welke
-- werkplek hoort en wat die werkplek mag, staat op één plek: werkplekken.py.

alter table sak.personeel drop constraint personeel_rol_check;
alter table sak.personeel add constraint personeel_rol_check check (rol in (
  'Teamleider', 'Beveiliger', 'Evenementen Beveiliger', 'Horeca Portier', 'Support', 'EHBO',
  'Hondengeleider Surveillance Hond', 'Hondengeleider Speurhond',
  'Schoonmaak', 'Site crew', 'Licht en geluid', 'Stroom', 'Kassa',
  'Politie', 'Handhaving', 'Straatcoach'));

-- Een bericht aan een hele werkplek ("alle schoonmaak"). De werkplek is een
-- sleutel uit werkplekken.py, geen uuid, dus een eigen kolom.
alter table sak.bericht add column aan_werkplek text;
alter table sak.bericht drop constraint bericht_aan_check;
alter table sak.bericht add constraint bericht_aan_check
  check (aan in ('iedereen', 'groep', 'persoon', 'meldkamer', 'samen', 'werkplek'));
alter table sak.bericht add constraint bericht_werkplek_check
  check ((aan = 'werkplek') = (aan_werkplek is not null));
