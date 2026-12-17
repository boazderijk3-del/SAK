-- Klaargezette projectaccounts (Boaz, 17-12-2026): Beheer leest een Excel- of
-- CSV-lijst in en zet voor iedereen een projectaccount klaar, met rol, groep,
-- positie en roepnaam. De medewerker scant de QR, vult dezelfde naam in en
-- kiest zijn pincode: dan pas is het account van hem.
--
-- klaargezet = wanneer de lijst hem klaarzette; null zodra hij zich aanmeldde
-- (of voor een account dat zichzelf aanmaakte). Zolang hij klaarstaat heeft hij
-- geen pincode en staat zijn plek op non-actief: geen opdrachten, geen
-- berichten, niet in de meldkamer. Zo krijgt niemand werk die er nog niet is.
alter table auth.gebruiker add column klaargezet timestamptz;
alter table auth.gebruiker alter column wachtwoord_hash drop not null;
alter table auth.gebruiker add constraint wachtwoord_of_klaargezet
  check (wachtwoord_hash is not null or (klaargezet is not null and soort = 'project'));
