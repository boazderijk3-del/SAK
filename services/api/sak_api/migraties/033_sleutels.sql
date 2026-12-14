-- Systeem: sleutels en geheimen van externe diensten (Boaz, 13-12-2026: "een
-- systeem pagina waar ik alle sleutels en geheimen kan invullen om te kunnen
-- koppelen met derden diensten zoals twilio").
--
-- Alleen een nieuwe tabel. Geen bestaande rij wordt aangeraakt: zolang hier
-- niets staat, leest de server dezelfde omgevingsvariabelen als voorheen.
--
-- De waarde staat er nooit leesbaar in: AES-256-GCM met een hoofdsleutel die
-- alleen in de omgeving van de server staat (SAK_SLEUTEL), met de naam van de
-- sleutel als aanvullende gegevens, zodat een waarde niet naar een ander veld
-- te verplaatsen is. Wie de database (of een back-up) heeft, heeft de geheimen
-- dus niet. `laatste` zijn de laatste vier tekens, om te herkennen welke het is.
create table sak.sleutel (
  naam          text primary key check (naam ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  nonce         bytea not null check (length(nonce) = 12),
  versleuteld   bytea not null,
  hoofdsleutel  text not null,          -- vingerafdruk (8 hex) van de hoofdsleutel die versleutelde
  laatste       text not null default '',
  lengte        int not null,
  door          uuid references auth.gebruiker(id),
  gewijzigd     timestamptz not null default now()
);
