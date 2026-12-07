-- Het accountscherm toont "Laatst gewijzigd <datum>". Dat moet een echte
-- datum zijn, geen voorbeeldtekst.
alter table auth.gebruiker add column wachtwoord_gewijzigd timestamptz not null default now();
