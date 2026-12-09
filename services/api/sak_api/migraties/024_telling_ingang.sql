-- Tellingen per ingang (Boaz, 09-12-2026): het deurteam geeft de telling door
-- vanaf de telefoon. Bij meer ingangen telt elke ingang zijn eigen klikker;
-- binnen = de som van de laatste stand van elke ingang. '' = de algemene telling
-- (zoals de meldkamer die tot nu toe invoerde).
alter table sak.telling add column ingang text not null default '' check (length(ingang) <= 100);
create index telling_project_ingang on sak.telling (project_id, ingang, tijd desc);
