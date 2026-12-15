-- WhatsApp-antwoorden en sjablonen voor op het feest (Boaz, 15-12-2026).
--
-- "als iemand naar het nummer whatsappt is die gene op het feest, we bemannen
-- het nummer alleen als wij ook echt aanwezig zijn. daarom moet het stukje bel
-- 112 eruit." De ontvangstbevestiging verliest "bel 112". Wie de oude
-- standaardtekst nog had, krijgt de nieuwe; een eigen tekst blijft staan.
update sak.whatsapp
   set bevestiging_tekst = 'Dank je voor je bericht aan de beveiliging. We lezen mee en reageren zo snel mogelijk. Is het dringend? Zet erbij waar je bent, dan komen we naar je toe.'
 where bevestiging_tekst = 'Dank je voor je bericht aan de beveiliging. We lezen mee en reageren zo snel mogelijk. Bij direct levensgevaar: bel 112.';
alter table sak.whatsapp alter column bevestiging_tekst
  set default 'Dank je voor je bericht aan de beveiliging. We lezen mee en reageren zo snel mogelijk. Is het dringend? Zet erbij waar je bent, dan komen we naar je toe.';

-- Niet bemand: staat het nummer aan geen evenement gekoppeld, dan is er niemand.
-- Wie dan schrijft is niet op een feest van ons, dus daar hoort 112 wél bij.
alter table sak.whatsapp add column onbemand boolean not null default true;
alter table sak.whatsapp add column onbemand_tekst text not null
  default 'Dit nummer is alleen bemand tijdens evenementen waar wij de beveiliging doen. Nu leest er niemand mee. Bij direct gevaar: bel 112. Geen spoed? Bel de politie op 0900-8844.'
  check (length(onbemand_tekst) between 1 and 1000);

-- Eigen teksten voor de statusupdates aan melders (melder.py), per stap. Leeg = de standaard.
alter table sak.whatsapp add column status_teksten jsonb not null default '{}'::jsonb;

-- Hooguit één "niet bemand"-antwoord per nummer per 12 uur (geen pingpong met
-- een ander automatisch antwoord). Alleen een hash: het bericht zelf bewaren we niet.
create table sak.whatsapp_onbemand (
  telefoon_hash text primary key,
  tijd          timestamptz not null default now()
);
