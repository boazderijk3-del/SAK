-- Aanmelden met een groepscode via WhatsApp (Boaz, 17-12-2026): "als ik een
-- extra team stuur via whatsapp dat als zij het gesprek openen met een
-- groepscode dat sak het telefoonnummer en de persoon dan in de juiste groep
-- zet. [...] zodat de aansturing weer centraal gaat en dat die ook de
-- responses goed verwerkt".
--
-- Een groep in Beheer (sak.groep, per evenement) krijgt een WhatsApp-code en
-- een werkplek. Wie het WhatsApp-nummer van SAK een bericht stuurt dat met die
-- code begint, wordt contact in dat evenement, in die groep, met die werkplek.
-- De code zelf sturen is de toestemming (hoe: 'code').
--
-- Alleen nieuwe kolommen. Geen bestaande rij verandert.

alter table sak.groep add column whatsapp_code text check (whatsapp_code ~ '^[0-9A-Z]{4,12}$');
alter table sak.groep add column werkplek text check (length(werkplek) between 1 and 40);
-- Eén WhatsApp-nummer voor de hele installatie: een code wijst precies één groep aan.
create unique index groep_whatsapp_code on sak.groep (whatsapp_code) where actief and whatsapp_code is not null;

-- In welke groep uit Beheer een WhatsApp-contact zit (naast de werkplek in `groep`).
alter table sak.whatsapp_contact add column groep_id uuid references sak.groep(id);
create index whatsapp_contact_groep on sak.whatsapp_contact (groep_id) where groep_id is not null and afgemeld is null;
