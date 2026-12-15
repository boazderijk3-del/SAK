-- Extern personeel aansturen via WhatsApp (Boaz, 15-12-2026): naast een gewone
-- taak ook een inzetverzoek (kun je komen?) en melden voor een dienst. Zelfde
-- stappen (Opgepakt, Afgerond, Lukt niet), andere knoppen en een eigen sjabloon.
alter table sak.whatsapp_taak add column soort text not null default 'taak'
  check (soort in ('taak', 'inzet', 'dienst'));
