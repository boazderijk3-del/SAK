-- Wensen van Boaz, 09-12-2026: einde-shift knop en melding afronden.

-- ------------------------------------------------------------ shifts
-- Begin en einde per medewerker per opdracht. Voor het beveiligersrapport;
-- deze tijden gaan NOOIT naar de klant (Boaz: "De tijden moeten niet naar de
-- klant"). Het klantrapport en het klantdashboard lezen deze tabel niet.
--
-- Begint vanzelf bij inchecken, of met "Begin shift" op de telefoon. Eindigt
-- met "Einde shift" op de telefoon, of door de centralist. Wie vergat af te
-- sluiten en de volgende dag weer incheckt: de oude shift krijgt GEEN verzonnen
-- eindtijd (CLAUDE.md, regel 5) maar staat op "vergeten", tot de centralist
-- hem verbetert. Elke verbetering staat in correcties (en in audit.log).
create table sak.shift (
  id           uuid primary key,              -- gemaakt door het toestel (of de server bij inchecken)
  project_id   uuid not null references ssot.project(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  begin        timestamptz not null default now(),
  begin_via    text not null check (begin_via in ('inchecken', 'app', 'meldkamer')),
  einde        timestamptz,
  einde_via    text check (einde_via in ('app', 'meldkamer')),
  einde_door   uuid references auth.gebruiker(id),
  vergeten     boolean not null default false,
  correcties   jsonb not null default '[]',   -- [{tijd, door, naam, veld, oud, nieuw, reden}]
  check (einde is null or einde >= begin),
  check ((einde is null) = (einde_via is null))
);
create unique index shift_een_open on sak.shift (project_id, gebruiker_id) where einde is null and not vergeten;
create index shift_project on sak.shift (project_id, begin);

-- ------------------------------------------------------------ afloop van een melding
-- Hoe het afliep, als vaste keuze (sak_api/afloop.py), zodat het te tellen is:
-- bv. "gasten verwijderd, geen schade of verdere gevolgen". De vrije tekst
-- staat in het verslag of in opgelost.notitie.
alter table sak.melding add column afloop text;
-- Wat de medewerker koos bij zijn verslag; de melding krijgt hem pas bij afsluiten.
alter table sak.verslag add column afloop text;
