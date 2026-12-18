-- AI-voorstellen uit meer bronnen (Boaz, 18-12-2026): "dat er voorstelmeldingen worden
-- gedaan vanuit whatsapp", ook bij meldingen van de meldpagina's, en later de live portolog.
--
-- Een voorstel hoort nu bij een WhatsApp-gesprek, bij een melding van een meldpagina, of
-- (later) bij een stuk portolog. Het blijft een voorstel: een mens neemt het over of niet.

alter table sak.ai_voorstel
  alter column gesprek_id drop not null,
  add column bron       text not null default 'whatsapp' check (bron in ('whatsapp', 'meldpagina', 'porto')),
  add column melding_id uuid references sak.melding(id),
  add column genegeerd  timestamptz,                       -- de centralist klikte "Niet nodig"
  add column genegeerd_door uuid references auth.gebruiker(id),
  -- Waarom niet: geen melding, of een valse melding / grap (Boaz 18-12-2026: "grappenmakers
  -- die het nummer zien"). Een valse telt mee als waarschuwing bij dat nummer en als voorbeeld.
  add column genegeerd_reden text check (genegeerd_reden in ('niet_nodig', 'vals')),
  add constraint ai_voorstel_waarbij check (
    (bron = 'whatsapp' and gesprek_id is not null) or (bron = 'meldpagina' and melding_id is not null) or bron = 'porto');

-- Eén voorstel per melding van een meldpagina.
create unique index ai_voorstel_melding on sak.ai_voorstel (melding_id) where melding_id is not null;
create index ai_voorstel_open on sak.ai_voorstel (project_id, gemaakt desc) where stand = 'klaar' and gebruikt is null and genegeerd is null;

-- Wanneer het gesprek werd ingedeeld: berichten daarna kunnen weer een voorstel krijgen.
alter table sak.gesprek add column ingedeeld timestamptz;
update sak.gesprek set ingedeeld = coalesce(heropend, gemaakt) where soort is not null;

-- Een melding afwijzen als valse melding: de reden staat in sak.melding.afgewezen (jsonb, 'reden').
create index melding_vals on sak.melding ((afgewezen->>'reden')) where afgewezen->>'reden' = 'vals';
