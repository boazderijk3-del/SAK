-- Bediening per camera (Boaz 25-12-2026: "de aan uit toggle moet vanaf een soort controle paneel").
-- gepauzeerd: de camera staat uit; de mediadienst weigert zenden en live kijken, een lopende
--   uitzending gaat eraf (ronde). Opgeslagen beeld blijft gewoon te bekijken.
-- ai_mee: doet deze camera mee als AI in beeld voor het evenement aan staat (dat staat standaard uit,
--   alleen de beheerder zet het aan). Met nee zoekt AI nooit in het beeld van deze camera.
alter table sak.beeld_bron
  add column gepauzeerd boolean not null default false,
  add column ai_mee boolean not null default true;
