-- Klant-meekijkers (Boaz, 08-12-2026): de opdrachtgever kijkt mee, alleen lezen.
-- Een account met rollen->sak = 'klant' ziet de opdrachten van de
-- opdrachtgevers waar het hier toegang toe heeft, en verder niets.
create table sak.klant_toegang (
  gebruiker_id     uuid not null references auth.gebruiker(id),
  opdrachtgever_id uuid not null references ssot.opdrachtgever(id),
  gegeven          jsonb not null,          -- {id, naam, tijd}
  ingetrokken      jsonb,                   -- {id, naam, tijd}
  primary key (gebruiker_id, opdrachtgever_id)
);
