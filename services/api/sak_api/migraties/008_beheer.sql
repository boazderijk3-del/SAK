-- Beheer: rollen, projectaccounts, inchecken, posities en overrule
-- (voorstel beheer, besloten met Boaz op 2026-12-08).

-- ------------------------------------------------------------ rollen in een project
-- Boaz' lijst. Beheerder, Centralist en Klant zijn rollen op het ACCOUNT
-- (auth.gebruiker.rollen->sak), want zij werken niet op een post.
alter table sak.personeel drop constraint personeel_rol_check;
update sak.personeel set rol = case rol
  when 'Portier' then 'Horeca Portier' when 'EHBO''er' then 'EHBO' when 'Interventie' then 'Beveiliger'
  else rol end;
-- null = aangemeld via de dienstcode, wacht op een rol van beheer of centralist.
alter table sak.personeel alter column rol drop not null;
alter table sak.personeel add constraint personeel_rol_check check (rol in (
  'Teamleider', 'Beveiliger', 'Evenementen Beveiliger', 'Horeca Portier', 'Support', 'EHBO',
  'Hondengeleider Surveillance Hond', 'Hondengeleider Speurhond'));
alter table sak.personeel add column aangemeld timestamptz not null default now();

-- ------------------------------------------------------------ posities
-- Vaste posten en ruimtes per evenement. Personeel wijst ernaar met een id,
-- niet met een kopie van de naam (architectuur.md, regel 3).
create table sak.positie (
  id         uuid primary key,
  project_id uuid not null references ssot.project(id),
  naam       text not null check (length(naam) between 1 and 80),
  soort      text not null check (soort in ('Post', 'Ruimte')),
  actief     boolean not null default true,
  aangemaakt timestamptz not null default now()
);
create unique index positie_naam_uniek on sak.positie (project_id, lower(naam)) where actief;
alter table sak.personeel add column positie_id uuid references sak.positie(id);

-- ------------------------------------------------------------ accounts
-- Een projectaccount hoort bij één project, heeft geen e-mail en geen
-- tweestaps: naam + pincode, aangemaakt door zelf de dienstcode te scannen.
alter table auth.gebruiker alter column email drop not null;
alter table auth.gebruiker add column soort text not null default 'vast' check (soort in ('vast', 'project'));
alter table auth.gebruiker add column project_id uuid references ssot.project(id);
alter table auth.gebruiker add constraint projectaccount_heeft_project
  check ((soort = 'project') = (project_id is not null));
alter table auth.gebruiker add constraint vast_account_heeft_email
  check (soort = 'project' or email is not null);
create unique index projectaccount_naam_uniek on auth.gebruiker (project_id, lower(naam)) where soort = 'project';
-- Ingetrokken: {id, naam, tijd, reden}. Null = mag erin.
alter table auth.gebruiker add column ingetrokken jsonb;

-- Vóór beheer gaf elke SAK-rol behalve "personeel" volledige toegang tot de
-- meldkamer, en die rollen deelde alleen Boaz uit (met beheer.py, meestal
-- "meldkamer"). Wat ze konden, kan nu de beheerder: zo raakt niemand toegang kwijt.
update auth.gebruiker set rollen = jsonb_set(rollen, '{sak}', '"beheerder"')
 where rollen ? 'sak' and lower(rollen->>'sak') not in ('personeel', 'klant', 'centralist', 'beheerder');

-- ------------------------------------------------------------ inchecken
create table sak.toegang (
  project_id uuid primary key references ssot.project(id),
  code       text not null unique,
  open       boolean not null default true,
  gewijzigd  timestamptz not null default now()
);

-- Wie wanneer scande. Append-only, net als audit.log: dit is het bewijs wie
-- er die dienst was.
create table sak.incheck (
  id           bigserial primary key,
  tijd         timestamptz not null default now(),
  project_id   uuid not null references ssot.project(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  soort        text not null check (soort in ('aangemeld', 'ingecheckt')),
  apparaat     text not null default ''
);
create index incheck_project on sak.incheck (project_id, tijd desc);
create trigger incheck_append_only before update or delete on sak.incheck
  for each row execute function audit.weiger_wijziging();

-- ------------------------------------------------------------ overrule
-- De centralist kan een opdracht intrekken; een teamleider kan vragen om terug
-- te zetten. verzoek = {id, naam, tijd, status, reden}.
alter table sak.opdracht drop constraint opdracht_status_check;
alter table sak.opdracht add constraint opdracht_status_check
  check (status in ('Uitgezet', 'Ontvangen', 'Onderweg', 'Ter plaatse', 'Afgerond', 'Ingetrokken'));
alter table sak.opdracht add column verzoek jsonb;
