-- Gesprekken met mensen van buiten: de melder via de meldpagina (web), en
-- later WhatsApp (Boaz, 09-12-2026). Eén model voor beide kanalen, zodat de
-- meldkamer één lijst en één scherm heeft, en een ander kanaal er later bij
-- kan zonder dat de meldkamer verandert.
--
-- Een gesprek hoort bij een melding (melding_id), of is nog niet ingedeeld
-- (WhatsApp die binnenkomt): dan deelt de meldkamer hem in als melding,
-- informatie bij een melding, of een los bericht.

-- Een melding die via WhatsApp binnenkwam.
alter table sak.melding drop constraint melding_bron_check;
alter table sak.melding add constraint melding_bron_check check (bron in ('publiek', 'medewerker', 'whatsapp'));

create table sak.gesprek (
  id              uuid primary key,
  project_id      uuid not null references ssot.project(id),
  kanaal          text not null check (kanaal in ('web', 'whatsapp')),
  melding_id      uuid references sak.melding(id),
  soort           text check (soort in ('melding', 'informatie', 'bericht')),   -- null = nog niet ingedeeld
  token_hash      text unique,            -- web: sha256 van de geheime sleutel van de melder (alleen op zijn telefoon)
  telefoon        text,                   -- whatsapp: nummer zoals WhatsApp het geeft (landcode, geen +)
  naam            text not null default '' check (length(naam) <= 100),
  gemaakt         timestamptz not null default now(),
  laatst_in       timestamptz,            -- laatste bericht van buiten; WhatsApp: 24-uursvenster
  gelezen_tot     timestamptz,            -- tot hier gelezen door de meldkamer
  gesloten        timestamptz,
  gesloten_door   uuid references auth.gebruiker(id),
  geanonimiseerd  timestamptz,
  check ((kanaal = 'web') = (token_hash is not null) or geanonimiseerd is not null),
  check (kanaal <> 'whatsapp' or telefoon is not null or geanonimiseerd is not null)
);
create index gesprek_melding on sak.gesprek (melding_id) where melding_id is not null;
create index gesprek_open on sak.gesprek (project_id, gemaakt desc) where gesloten is null;
create index gesprek_telefoon on sak.gesprek (telefoon, gemaakt desc) where telefoon is not null;

create table sak.gesprek_bericht (
  id          uuid primary key,
  gesprek_id  uuid not null references sak.gesprek(id),
  tijd        timestamptz not null default now(),
  richting    text not null check (richting in ('in', 'uit')),
  door        uuid references auth.gebruiker(id),          -- uit: wie van de meldkamer
  tekst       text not null check (length(tekst) between 1 and 2000),
  snelknop    text,                                        -- welke vaste tekst (gesprek.SNEL), of null
  status      text not null default 'verstuurd'
              check (status in ('ontvangen', 'wacht', 'verstuurd', 'afgeleverd', 'gelezen', 'mislukt')),
  extern_id   text unique,                                 -- WhatsApp: het id van het bericht (wamid)
  fout        text,
  check ((richting = 'uit') = (door is not null) or richting = 'in')
);
create index gesprek_bericht_gesprek on sak.gesprek_bericht (gesprek_id, tijd);

-- Niets weghalen; wie, wanneer, welke kant en welk gesprek liggen vast. Alleen
-- de status (afgeleverd, gelezen, mislukt) verandert, en het anonimiseren schoont de tekst.
create function sak.gesprek_bericht_vast() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'gesprek_bericht is append-only'; end if;
  if new.gesprek_id <> old.gesprek_id or new.tijd <> old.tijd or new.richting <> old.richting
     or new.door is distinct from old.door then
    raise exception 'gesprek_bericht: alleen status en tekst (anonimiseren) mogen veranderen';
  end if;
  return new;
end $$;
create trigger gesprek_bericht_vast before update or delete on sak.gesprek_bericht
  for each row execute function sak.gesprek_bericht_vast();

-- Welke opdracht het WhatsApp-nummer nu bedient: een nieuw gesprek komt daar
-- binnen. Eén rij; leeg = WhatsApp-berichten worden niet aangenomen.
create table sak.whatsapp (
  id          int primary key default 1 check (id = 1),
  project_id  uuid references ssot.project(id),
  gewijzigd   timestamptz not null default now(),
  door        uuid references auth.gebruiker(id)
);
