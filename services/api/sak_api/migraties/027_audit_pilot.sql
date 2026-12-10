-- Auditpunten voor de generale repetitie (Boaz, 10-12-2026).

-- 1. Tiktijd: wanneer de medewerker op Versturen tikte, als dat merkbaar eerder
-- was dan de ontvangst (wachtrij bij slecht bereik). Null = direct binnen.
alter table sak.bericht add column getikt timestamptz;
