-- Rustig beeld bij het bekijken (Boaz 25-12-2026: "kan het beeld daar al gestabiliseerd worden").
-- Opent iemand een opname, dan maakt de beeldserver vanzelf een rustige kopie van die minuut
-- (knippen.sh, vidstab, laagste voorrang). Eén per opname: wie hem daarna opent, krijgt dezelfde.
-- Het origineel blijft ongewijzigd en altijd te kiezen.
alter table sak.beeld_export add column opname_id uuid references sak.beeld_opname (id);
create unique index beeld_export_rustig_per_opname on sak.beeld_export (opname_id)
  where soort = 'rustig' and stand in ('wacht', 'bezig', 'klaar');
