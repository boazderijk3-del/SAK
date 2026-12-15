-- De AI inleren (Boaz, 15-12-2026: "instructie + leren van correcties").
--
-- 1. Een werkinstructie per project: gewone taal van de beheerder (wat de soorten
--    hier betekenen, bijnamen van plekken, wat altijd P1 is). Gaat mee met elke vraag.
-- 2. Voorbeelden: wat de meldkamer zelf indeelde. Die staan al in sak.gesprek en
--    sak.melding (ids, geen kopie); hier staat alleen welke de beheerder NIET wil
--    laten gebruiken, bijvoorbeeld een verkeerd ingedeeld bericht.

create table sak.ai_instructie (
  project_id       uuid primary key references ssot.project(id),
  tekst            text not null check (length(tekst) <= 4000),
  bijgewerkt       timestamptz not null default now(),
  bijgewerkt_door  uuid references auth.gebruiker(id)
);

create table sak.ai_voorbeeld_uit (
  bron        text not null check (bron in ('gesprek', 'melding')),
  bron_id     uuid not null,
  project_id  uuid not null references ssot.project(id),
  door        uuid references auth.gebruiker(id),
  tijd        timestamptz not null default now(),
  primary key (bron, bron_id)
);
