-- Zoeken op wat er gezegd wordt in opnames (Boaz 24-12-2026: "zoeken op beeld geluid signalement").
-- Alleen bronnen waar geluid mag. De beeldserver haalt per opname het geluid eruit (zoekbeelden.sh),
-- SAK laat het uitschrijven door de spraakherkenner van Systeem (spraak.py) en zoekt in de tekst.
-- Het uitgeschreven geluid hoort bij de opname: het gaat weg als de opname weggaat (opruimen).
alter table sak.beeld_zoek drop constraint beeld_zoek_soort_check;
alter table sak.beeld_zoek add constraint beeld_zoek_soort_check check (soort in ('zoek', 'beschrijf', 'gesproken'));

create table sak.beeld_transcript (
  opname_id  uuid primary key references sak.beeld_opname (id),
  tekst      text not null default '',
  door       text not null default '',            -- herkenner/model
  gemaakt    timestamptz not null default now()
);
