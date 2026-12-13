-- Pilotwensen (Boaz, 13-12-2026): standaardtaken, herhalende taken, hoofd
-- beveiliging, teamleider als meldkamer bij kleine teams, en wat de telefoon
-- zegt over zijn meldingen en locatie (het puntje in Beheer).
--
-- Alleen nieuwe tabellen en kolommen, plus de rolcontrole opnieuw. Geen
-- bestaande rij wordt aangeraakt.

-- Hoofd beveiliging (Boaz 13-12-2026): teamleider over alle groepen, altijd de
-- mobiele meldkamer van zijn evenement, en personeel indelen in Beheer.
-- Service medewerker (Boaz 13-12-2026): personeel in- en uitchecken en spullen
-- uitgeven. Bouwt op 031 (werkplekken): dezelfde lijst plus deze twee rollen.
alter table sak.personeel drop constraint personeel_rol_check;
alter table sak.personeel add constraint personeel_rol_check check (rol in (
  'Hoofd beveiliging', 'Service medewerker',
  'Teamleider', 'Beveiliger', 'Evenementen Beveiliger', 'Horeca Portier', 'Support', 'EHBO',
  'Hondengeleider Surveillance Hond', 'Hondengeleider Speurhond',
  'Schoonmaak', 'Site crew', 'Licht en geluid', 'Stroom', 'Kassa',
  'Politie', 'Handhaving', 'Straatcoach'));

-- Een standaardtaak: klaargezet werk dat de meldkamer met één tik in de lijst
-- zet ("Rondje sanitair", "Nooduitgangen vrij?"). Met `elke_min` komt hij
-- vanzelf terug als nieuwe melding, maar alleen zolang `herhalen` aan staat,
-- binnen `van`-`tot` (Nederlandse tijd), en niet zolang de vorige nog open staat.
create table sak.standaardtaak (
  id           uuid primary key,
  project_id   uuid not null references ssot.project(id),
  titel        text not null check (length(titel) between 1 and 200),
  locatie      text not null default '' check (length(locatie) <= 200),
  tekst        text not null default '' check (length(tekst) <= 2000),
  prioriteit   text not null default 'P3' check (prioriteit in ('P1', 'P2', 'P3')),
  elke_min     integer check (elke_min between 5 and 1440),
  van          time,
  tot          time,
  herhalen     boolean not null default false,
  -- Wanneer de server hem weer in de lijst zet. Null: niet herhalen.
  volgende     timestamptz,
  actief       boolean not null default true,     -- false = weggehaald (blijft voor de herkomst)
  gemaakt_door uuid not null references auth.gebruiker(id),
  gemaakt      timestamptz not null default now(),
  check ((van is null) = (tot is null)),
  check (not herhalen or elke_min is not null)
);
create index standaardtaak_project on sak.standaardtaak (project_id) where actief;
create index standaardtaak_volgende on sak.standaardtaak (volgende) where actief and herhalen;

-- Herkomst (regel 3): een melding die uit een standaardtaak komt, draagt zijn id.
alter table sak.melding add column standaardtaak_id uuid references sak.standaardtaak(id);
create index melding_standaardtaak on sak.melding (standaardtaak_id) where standaardtaak_id is not null;

-- Per evenement: mogen teamleiders de (mobiele) meldkamer zijn? Bij een kleine
-- ploeg zonder centralist (Boaz 13-12-2026). Uit tot beheer hem aanzet.
create table sak.veldmeldkamer (
  project_id  uuid primary key references ssot.project(id),
  teamleiders boolean not null default false,
  door        uuid references auth.gebruiker(id),
  gewijzigd   timestamptz not null default now()
);

-- Wat de telefoon zelf meldt over zijn toestemmingen (het puntje in Beheer).
-- Pushmeldingen weet de server al (sak.push_abonnement); locatie niet: dat
-- vertelt de telefoon bij het openen en als het verandert.
create table sak.toestel_stand (
  gebruiker_id uuid primary key references auth.gebruiker(id),
  locatie      text not null check (locatie in ('aan', 'uit', 'geweigerd', 'onbekend')),
  meldingen    text not null check (meldingen in ('aan', 'uit', 'geweigerd', 'onbekend')),
  bijgewerkt   timestamptz not null default now()
);
