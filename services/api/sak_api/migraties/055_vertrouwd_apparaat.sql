-- "Onthoud mij op dit apparaat" (Boaz, 25-12-2026): na één volledige login
-- (wachtwoord + code) is op dit apparaat alleen nog de code uit de
-- authenticator nodig. Alleen voor vaste accounts met tweestaps.
--
-- Het wachtwoord wordt NERGENS bewaard. Het apparaat krijgt een eigen token
-- (HttpOnly-koekje); hier staat alleen de sha256 ervan, net als bij auth.sessie.
-- Een rij weghalen = het apparaat vergeten: dan is het wachtwoord weer nodig.
create table auth.vertrouwd_apparaat (
  token_hash     text primary key,
  gebruiker_id   uuid not null references auth.gebruiker(id) on delete cascade,
  aangemaakt     timestamptz not null default now(),
  -- Vast, niet verschuivend: na 30 dagen altijd weer het wachtwoord.
  verloopt       timestamptz not null,
  laatst_gebruikt timestamptz,
  apparaat       text not null default '',
  ip             text not null default ''
);
create index vertrouwd_apparaat_gebruiker on auth.vertrouwd_apparaat (gebruiker_id);

-- Welk onthouden apparaat een sessie opende (of erbij kreeg). Afmelden van een
-- ander toestel op het accountscherm vergeet dan ook dat apparaat.
alter table auth.sessie add column vertrouwd text;
