-- Ruimtes en de superadmin (Boaz, 17-12-2026: "ik moet een super admin account
-- hebben om ook andere ruimtes voor andere beheerders in te richten. en ik moet
-- er in noodgevallen bij kunnen").
--
-- Een ruimte is één beveiligingsbedrijf: eigen opdrachtgevers (dus evenementen,
-- meldingen, personenregister ...), eigen materiaal, eigen beheerders en
-- centralisten. Een beheerder blijft de hoogste rol BINNEN zijn ruimte.
--
-- De hoofdruimte is de ruimte die er al was: alles van vóór deze migratie hoort
-- erbij, en een opdrachtgever zonder expliciete ruimte (klanten uit bestand,
-- tests, belastingtest) ook. Alleen de hoofdruimte en de superadmin zien wat
-- voor de hele installatie geldt (Systeem, WhatsApp-nummer, website).

create table sak.ruimte (
  id         uuid primary key,
  naam       text not null check (length(naam) between 2 and 80),
  hoofd      boolean not null default false,
  aangemaakt timestamptz not null default now(),
  door       uuid references auth.gebruiker(id)
);
create unique index ruimte_naam_uniek on sak.ruimte (lower(naam));
create unique index ruimte_een_hoofd on sak.ruimte (hoofd) where hoofd;

insert into sak.ruimte (id, naam, hoofd) values (gen_random_uuid(), 'Hoofdruimte', true);

create function sak.hoofdruimte() returns uuid language sql stable as
  $$ select id from sak.ruimte where hoofd $$;

alter table ssot.opdrachtgever add column ruimte_id uuid not null default sak.hoofdruimte() references sak.ruimte(id);
create index opdrachtgever_ruimte on ssot.opdrachtgever (ruimte_id);

-- Materiaal is van het bedrijf, niet van een evenement (010): dus van de ruimte.
alter table sak.materiaal add column ruimte_id uuid not null default sak.hoofdruimte() references sak.ruimte(id);
drop index sak.materiaal_code_uniek;
create unique index materiaal_code_uniek on sak.materiaal (ruimte_id, soort, lower(code));

-- Een centralist of beheerder hoort bij één ruimte. Leeg = de hoofdruimte
-- (accounts van vóór de ruimtes, en `beheer nieuw-account` zonder --ruimte).
-- Personeel hoort nergens vast bij: dat loopt via sak.personeel per evenement.
alter table auth.gebruiker add column ruimte_id uuid references sak.ruimte(id);
-- De superadmin: alleen te zetten met `python -m sak_api.beheer superadmin`,
-- nooit vanuit een scherm. Hooguit één.
alter table auth.gebruiker add column superadmin boolean not null default false;
create unique index gebruiker_een_superadmin on auth.gebruiker (superadmin) where superadmin;

-- Noodtoegang: de superadmin stapt met een reden en zijn tweestapscode in een
-- andere ruimte, voor hooguit vier uur. Alleen toevoegen; stoppen zet `gestopt`.
-- De beheerders van die ruimte zien elke toegang (ruimte.py).
create table sak.ruimte_toegang (
  id           uuid primary key,
  ruimte_id    uuid not null references sak.ruimte(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  reden        text not null check (length(reden) between 3 and 300),
  van          timestamptz not null default now(),
  tot          timestamptz not null,
  gestopt      timestamptz
);
create index ruimte_toegang_open on sak.ruimte_toegang (gebruiker_id, tot) where gestopt is null;
create index ruimte_toegang_ruimte on sak.ruimte_toegang (ruimte_id, van desc);
