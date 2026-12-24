-- Telefoonlijn tijdens evenementen (Boaz, 13-12-2026: "een telefoon lijn ... en die
-- moet uiteraard ook het systeem in"; 24-12-2026: "live transcriberen telefoon").
--
-- Een beller belt het 085-nummer. Twilio (eigen nummer, of een doorschakeling via
-- SIP vanuit CheapConnect) vraagt SAK wat er moet gebeuren: begroeting, doorschakelen
-- naar de meldkamer, anders voicemail. Het geluid gaat tegelijk live naar SAK
-- (Twilio Media Streams). SAK knipt het in stukjes per spreker, laat ze uitschrijven
-- (spraak.py, dezelfde herkenner als het portoverkeer) en zet de tekst in het gesprek.
--
-- Eén gesprek per beller, net als WhatsApp: de meldkamer deelt het in als melding,
-- informatie of bericht. De tekst is een voorstel van een machine (goud).

alter table sak.gesprek drop constraint gesprek_kanaal_check;
alter table sak.gesprek add constraint gesprek_kanaal_check check (kanaal in ('web', 'whatsapp', 'telefoon'));
-- Een beller met afgeschermd nummer heeft geen nummer: dat mag, bij telefoon.

alter table sak.melding drop constraint melding_bron_check;
alter table sak.melding add constraint melding_bron_check check (bron in ('publiek', 'medewerker', 'whatsapp', 'telefoon'));

-- Een lijn = één nummer, gekoppeld aan één evenement. Standaard uit: dan hoort de
-- beller dat er nu niemand is (met 112), en bewaart SAK niets.
create table sak.telefoon_lijn (
  id            uuid primary key,
  nummer        text not null unique check (nummer ~ '^[0-9]{8,15}$'),   -- landcode erbij, geen +: 31853698368
  naam          text not null default '' check (length(naam) <= 60),
  project_id    uuid references ssot.project(id),
  aan           boolean not null default false,
  begroeting    text not null default '' check (length(begroeting) <= 400),   -- leeg = de vaste tekst
  doorschakelen jsonb not null default '[]',      -- [{naam, nummer}] gaan tegelijk over; leeg = meteen voicemail
  belduur       integer not null default 20 check (belduur between 5 and 60),
  voicemail     boolean not null default true,
  gewijzigd     timestamptz not null default now(),
  gewijzigd_door uuid references auth.gebruiker(id)
);

-- Eén oproep = één keer bellen. Het call-id van Twilio maakt hem uniek, zodat een
-- herhaald verzoek van Twilio geen tweede regel geeft.
create table sak.telefoon_oproep (
  id            uuid primary key,
  extern_id     text not null unique,                 -- CallSid
  lijn_id       uuid not null references sak.telefoon_lijn(id),
  project_id    uuid not null references ssot.project(id),
  gesprek_id    uuid not null references sak.gesprek(id),
  van           text,                                  -- nummer van de beller, null = afgeschermd
  begin_op      timestamptz not null default now(),
  opgenomen_op  timestamptz,
  opgenomen_door text check (length(opgenomen_door) <= 60),   -- de naam van het doorschakelnummer
  einde_op      timestamptz,
  uitkomst      text not null default 'gaat over'
                check (uitkomst in ('gaat over', 'in gesprek', 'gemist', 'voicemail', 'opgenomen', 'opgehangen')),
  stroom_hash   text,                                  -- sha256 van de eenmalige sleutel voor de geluidsstroom
  stroom_begin  timestamptz,                           -- tijd van het eerste geluid (tijdstempels zijn daar relatief aan)
  stroom_eind   timestamptz
);
create index telefoon_oproep_gesprek on sak.telefoon_oproep (gesprek_id, begin_op);

-- Een stukje van het gesprek: één spreker, tot de eerste stilte. Zoals een porto-uitzending.
create table sak.telefoon_fragment (
  id           uuid primary key,
  oproep_id    uuid not null references sak.telefoon_oproep(id),
  project_id   uuid not null references ssot.project(id),
  spreker      text not null check (spreker in ('beller', 'meldkamer')),
  begin_op     timestamptz not null,
  duur_ms      integer not null check (duur_ms between 1 and 600000),
  mime         text not null default 'audio/wav',
  audio        bytea,                                 -- null na anonimiseren
  tekst        text,
  tekst_stand  text not null default 'wacht' check (tekst_stand in ('wacht', 'klaar', 'mislukt', 'uit')),
  tekst_fout   text,
  tekst_door   text,
  pogingen     integer not null default 0,
  bericht_id   uuid references sak.gesprek_bericht(id)   -- de regel in het gesprek, zodra er tekst (of een stand) is
);
create index telefoon_fragment_oproep on sak.telefoon_fragment (oproep_id, begin_op);
create index telefoon_fragment_wacht on sak.telefoon_fragment (begin_op) where tekst_stand = 'wacht';
