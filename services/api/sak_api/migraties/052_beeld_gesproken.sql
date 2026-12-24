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

-- Zoeken op een kenteken (een deel ervan): de beelden op volle breedte (1280), want op 768 is een
-- kenteken op afstand niet te lezen. Duurder per beeld; de schatting rekent het mee.
alter table sak.beeld_zoek add column breedte integer not null default 768 check (breedte in (768, 1280));

-- Rustige kopie (achteraf stabiliseren, vidstab op de beeldserver met lage voorrang). Het origineel
-- blijft ongewijzigd; de kopie is een knipsel zoals de rest, met een eigen soort.
alter table sak.beeld_export drop constraint beeld_export_soort_check;
alter table sak.beeld_export add constraint beeld_export_soort_check check (soort in ('video', 'foto', 'rustig'));
